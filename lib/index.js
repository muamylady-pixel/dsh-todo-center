/**
 * dsh-todo-center — Host 半边。
 *
 * 一个地方收「待处理」：日常巡检发现的问题 + 近期目标；
 * 每条两个按钮由面板（人）点：立刻处理 / 闲时处理（攒到 04:00 批次）。
 * 点「同意」后：立刻处理 = 马上开一个真会话照做；闲时处理 = 入 04:00 队列，
 * 由看板卡「待处理队列执行器」逐条执行。
 *
 * 铁律：
 *   1. 只有面板 POST（人点的）能改 decision；工具只能 list/add/update。
 *   2. 面板请求必须带 remember:true（显式布尔真）才算本人授权，模型参数不作数。
 *   3. 状态集：pending / approved / running / done / rejected / failed / waiting（waiting=等外部条件，不算失败）。
 *
 * 数据：~/.dsh/state/todo-center.json（items）+ ~/.dsh/state/todo-center-idle.json（04:00 队列）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

export const name = 'dsh-todo-center'

const HOME = os.homedir()
const LOG_DIR = path.join(HOME, '.dsh', 'logs')
// 开源版：所有本机路径都可配置，不写死个人目录
const STATE_DIR = process.env.DSH_TODO_CENTER_STATE_DIR || path.join(HOME, '.dsh', 'state')
const STATE_FILE = path.join(STATE_DIR, 'todo-center.json')
const IDLE_FILE = path.join(STATE_DIR, 'todo-center-idle.json')
const WORKSPACE = process.env.DSH_TODO_CENTER_WORKSPACE || process.cwd()
const SEED_FILE = process.env.DSH_TODO_CENTER_SEED || path.join(STATE_DIR, 'todo-center-seed.json')
// 执行器：一批小任务投给同一个常驻会话，省掉每个新会话都要重付的规则/记忆固定开销
const EXECUTOR_FILE = path.join(STATE_DIR, 'todo-center-executor.json')
const EXECUTOR_MAX_ITEMS = Math.max(1, Number(process.env.DSH_TODO_CENTER_EXECUTOR_MAX || 10))
const FIXED_EXECUTOR = String(process.env.DSH_TODO_CENTER_EXECUTOR_SESSION || '').trim()

/** 在任意 profile 的 node_modules 里找 superagent 的 host.js；找不到返回 null（降级为只入队列） */
function resolveSuperagentHost() {
  if (process.env.DSH_SUPERAGENT_HOST) return process.env.DSH_SUPERAGENT_HOST
  const profilesDir = path.join(HOME, '.dsh', 'profiles')
  try {
    for (const p of fs.readdirSync(profilesDir)) {
      const cand = path.join(profilesDir, p, 'node_modules', '@oxmumu3', 'dsh-superagent', 'lib', 'host.js')
      if (fs.existsSync(cand)) return cand
    }
  } catch { /* 没有 profiles 目录就返回 null */ }
  return null
}

// 默认不带任何私人待办；要预置就从 $DSH_TODO_CENTER_SEED 指向的 JSON 读
// 格式：[{id,group,severity,title,plain,source,files,verify,doneWhen}]
function loadSeed() {
  const fromFile = readJson(SEED_FILE, null)
  return Array.isArray(fromFile) ? fromFile : []
}

/** 执行器会话记录：一批任务走同一个会话，才能摊薄固定开销；做满上限就换新 */
function loadExecutor() { return readJson(EXECUTOR_FILE, null) }
function saveExecutor(e) { writeJson(EXECUTOR_FILE, e) }

/** 交接包：必读文件列表，兼容数组和换行/逗号分隔的字符串 */
function filesOf(item) {
  if (Array.isArray(item?.files)) return item.files.map((s) => String(s).trim()).filter(Boolean)
  if (typeof item?.files === 'string') return item.files.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
  return []
}

/** 解决方向：每条最多 4 个方案，每项 { label, text, effect }（effect=这么做的后果，给人选） */
function optionsOf(item) {
  if (!Array.isArray(item?.options)) return []
  return item.options
    .map((o, i) => ({
      label: String(o?.label || String.fromCharCode(65 + i)).slice(0, 8),
      text: String(o?.text || '').trim().slice(0, 200),
      effect: String(o?.effect || '').trim().slice(0, 200),
    }))
    .filter((o) => o.text)
    .slice(0, 4)
}

// ---------- 存储 ----------
function readJson(file, fallback) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return raw !== null && typeof raw === 'object' ? raw : fallback
  } catch {
    return fallback
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, file)
  try { fs.chmodSync(file, 0o600) } catch { /* 非 POSIX 文件系统忽略 */ }
}

function loadState() {
  const s = readJson(STATE_FILE, null)
  if (s && Array.isArray(s.items)) return s
  const seeded = { version: 1, items: loadSeed().map((x) => ({ ...x, state: 'pending', createdAt: Date.now(), decidedAt: null, note: '', sessionId: null })) }
  writeJson(STATE_FILE, seeded)
  return seeded
}

function saveState(s) {
  writeJson(STATE_FILE, s)
}

function loadIdle() {
  const q = readJson(IDLE_FILE, null)
  return Array.isArray(q) ? q : []
}

function saveIdle(q) {
  writeJson(IDLE_FILE, q)
}

function counts(items) {
  const c = { pending: 0, approved: 0, running: 0, done: 0, rejected: 0, failed: 0, waiting: 0 }
  for (const it of items) c[it.state] = (c[it.state] || 0) + 1
  c.total = items.length
  c.open = c.pending + c.approved + c.running
  return c
}

function promptOf(item, mode, retry, optionIndex) {
  const when = mode === 'idle' ? '（闲时处理：这是攒到凌晨批次、现在到点执行的任务）' : '（立刻处理：用户刚在面板点过同意）'
  const files = filesOf(item)
  const lines = [
    '下面这一项已经由用户在「待处理」面板点过同意，不需要他再发话。',
    when,
    `【${item.id} · ${item.group} · ${item.severity}】${item.title}`,
    `大白话：${item.plain || '（没写）'}`,
    `来源：${item.source || '（没写）'}`,
  ]
  if (files.length) {
    lines.push('', '【交接包·必读】动手前先读这几份，别跳：')
    for (const f of files) lines.push('- ' + f)
  } else {
    lines.push('', '【交接包·必读】没列文件：先按「来源」里提到的文件和行号，把现状读一遍。')
  }
  const opts = optionsOf(item)
  if (opts.length) {
    const chosen = Number.isInteger(optionIndex) && optionsOf(item)[optionIndex] ? opts[optionIndex] : opts[0]
    lines.push('', '【本次采用方案】' + chosen.label + '：' + chosen.text + (chosen.effect ? '（这么做可能的结果：' + chosen.effect + '）' : ''))
    lines.push('只按这一个方案做，不许自行换方案；这个方案走不通就停手，把「为什么不通」写进 note 标 waiting/failed，别偷偷试别的。')
  }
  if (item.extra) lines.push('', '【本次补充要求】' + item.extra)
  if (item.verify) lines.push('', '【验收】做完必须跑：' + item.verify + '（跑不通就 state=failed，不许猜）')
  if (item.doneWhen) lines.push('【完成判据】' + item.doneWhen)
  if (retry === 'new') {
    lines.push('', '【换法重试】上次这条没做成，失败原因：' + (String(item.note || '').slice(0, 300) || '（没记原因）'))
    lines.push('这次必须换一种做法，不许重复上次那条路；先想清楚上次为什么不通，再动手。做完把「换成了什么方法、结果如何」写进 note；换法也走不通时，note 写清「试过哪几条路、各自为什么不行」再标 failed。')
  }
  lines.push('', '【外部条件≠失败】如果卡住是因为外部原因（Google 配额、Pinterest 内容审核、等对方回信、等缩短周期、等审批），不许标 failed：调 todo_center action=update（id=' + item.id + '，state=waiting，note 写清「等什么 + 预计何时 + 由哪张看板卡/哪个条件接着做」）。failed 只用于「真做了、但做错或做不动」。')
  lines.push('【接着做】条件到了（配额重置/审核通过/日期到了）就重新核现状再动手，做完标 done；如果已建看板卡接管，note 写明卡号。')
  lines.push('', '【做法】① 先核现状——这件事要是已经被别的会话做完了，直接调 todo_center action=update（id=' + item.id + '，state=done，note="已被其他会话处理：<证据>"）然后停手，不要重复做；② 只动本条涉及的范围，不许顺手改别的；③ 做完调 todo_center action=update（id=' + item.id + '，state=done，note 写一句结果）；工具不可用就在本轮回复里写明结果。')
  const netUp = path.join(HOME, '.dsh', 'bin', 'net-up.sh')
  if (fs.existsSync(netUp)) {
    lines.push('', '【网络】要访问 GitHub / Google / Pinterest 等境外站点：先跑 `bash ~/.dsh/bin/net-up.sh` 拿 socks5（socks5h://127.0.0.1:10860），curl 加 `--socks5-hostname 127.0.0.1:10860`、git 加 `-c http.proxy=`；直连会被重置，不是目标站的问题。用完 `net-up.sh stop`。')
  }
  return lines.join('\n')
}

// ---------- 开真会话 / 投给常驻执行器 ----------
async function adapterOf(ctx) {
  const hostFile = resolveSuperagentHost()
  if (!hostFile) throw new Error('未找到 @oxmumu3/dsh-superagent（执行需要它开会话；可改点「闲时处理」，或装 superagent 后重试）')
  const hostUrl = pathToFileURL(hostFile).href
  const mod = await import(hostUrl)
  if (typeof mod.createHostAdapter !== 'function') throw new Error('superagent host adapter 不可用')
  const agents = (() => { try { return ctx.get('agents', false) } catch { return null } })()
  if (!agents) throw new Error('宿主 agents 服务未就绪')
  return mod.createHostAdapter({ ctx, agents })
}

/**
 * 投给常驻执行器：优先用人工指定的固定会话，其次用上次登记的执行器（做满上限就换新），
 * 都不可用才开一个新会话。返回 { sessionId, reused }。
 */
async function launchToExecutor(ctx, prompt) {
  const adapter = await adapterOf(ctx)
  const ex = loadExecutor()
  const candidates = []
  if (FIXED_EXECUTOR) candidates.push(FIXED_EXECUTOR)
  if (ex && ex.sessionId && ex.sessionId !== FIXED_EXECUTOR && Number(ex.count || 0) < EXECUTOR_MAX_ITEMS) {
    candidates.push(ex.sessionId)
  }
  for (const sid of candidates) {
    try {
      await adapter.followup(sid, prompt)
      const count = Number(ex?.sessionId === sid ? ex?.count || 0 : 0) + 1
      saveExecutor({ sessionId: sid, count, createdAt: ex?.createdAt || Date.now(), updatedAt: Date.now() })
      console.info('[todo-center] 投给执行器:', sid, '累计', count)
      return { sessionId: sid, reused: true }
    } catch (error) {
      console.warn('[todo-center] 执行器不可用，改开新会话:', String(error?.message || error))
    }
  }
  const sessionId = 'session-' + randomUUID()
  const modelSel = typeof adapter.resolveModel === 'function' ? await adapter.resolveModel() : null
  if (!modelSel?.provider || !modelSel?.model) throw new Error('宿主没有默认模型选择（resolveModel 为空），执行器会话无法启动：请先在 DSH 里选一次模型再点「立刻处理」')
  console.info('[todo-center] 开新执行器会话:', sessionId, 'model=', modelSel.provider + '/' + modelSel.model, 'cwd=', WORKSPACE)
  await adapter.createSession({
    sessionId,
    cwd: WORKSPACE,
    provider: modelSel.provider,
    model: modelSel.model,
    ...(modelSel.reasoningEffort ? { reasoningEffort: modelSel.reasoningEffort } : {}),
  })
  await adapter.followup(sessionId, prompt)
  saveExecutor({ sessionId, count: 1, createdAt: Date.now(), updatedAt: Date.now() })
  return { sessionId, reused: false }
}

function jsonResponse(res, obj, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')) } catch { resolve({}) }
    })
    req.on('error', (e) => { console.warn('[todo-center] 请求读取失败:', e?.message || e); resolve({}) })
  })
}

export function apply(root) {
  // pre-step 断链兜底（2026-12-01）：外部新建的执行器会话实测在 pre-step 链上拿到
  // undefined，内核随后读 decision.kind 抛错、整轮失败。这里放在最外层（prepend），
  // 链返回空时按内核默认语义放行并留痕，避免整轮无因崩掉。
  root.inject(['tools', 'webServer'], async (ctx) => {
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision === undefined) {
        try {
          await fs.promises.appendFile(
            path.join(HOME, '.dsh', 'logs', 'todo-center-pre-step.log'),
            JSON.stringify({ time: new Date().toISOString(), session: payload?.agent?.session?.id, turn: payload?.turn, step: payload?.step }) + '\n'
          )
        } catch {}
        return { kind: 'enter', messages: payload?.messages ?? [] }
      }
      return decision
    }, { prepend: true, global: true })
    const tools = ctx.get('tools')
    const webServer = (() => { try { return ctx.get('webServer', false) } catch { return null } })()

    // ---------- 工具（只能看和记，不能替人拍板） ----------
    tools.register({
      name: 'todo_center',
      description:
        '「待处理清单」面板的数据入口（Host 半边）。action=list 看全部条目与计数；action=add 追加一条；' +
        'action=update 改条目（state 只允许 done/failed/waiting，批准/否决只能在面板点，模型不许代拍）。' +
        '面板在侧边栏「待处理」：每条可给 2-4 个「解决方向」选项（options 字段，每项 {label,text,effect}，effect 写这么做的后果），人点选后执行；' +
        '准入闸（2026-12-02 先生定）：只登记「要先生拍板」或「要一个会话去执行、且有可验收终点」的活；' +
        '「已经做完 / 已建卡 / 已挂定时」这类完成态通告不进面板，写进看板卡备注或记忆。' +
        'add 时尽量带 files/verify/doneWhen 三个交接包字段，执行会话照它干活才不容易做错。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add', 'update'] },
          id: { type: 'string' },
          group: { type: 'string' },
          title: { type: 'string' },
          plain: { type: 'string', description: '大白话，给不懂技术的人看，≤80 字' },
          severity: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
          source: { type: 'string', description: '证据：文件:行号 或 巡检记录' },
          files: { type: 'array', items: { type: 'string' }, description: '交接包：必读文件 2-3 个（含规范/交接单），执行会话先读再动手' },
          verify: { type: 'string', description: '交接包：验收命令或验收步骤，做完必须跑' },
          doneWhen: { type: 'string', description: '交接包：一句话完成判据' },
          options: {
            type: 'array',
            description: '解决方向：2-4 个方案，每项 {label,text,effect}。label 如 A/B/C；text 一句话说清这方案干什么；effect 写这么做的后果（慢/快/可能失败点），供人挑',
            items: {
              type: 'object',
              properties: { label: { type: 'string' }, text: { type: 'string' }, effect: { type: 'string' } },
              required: ['text'],
              additionalProperties: false,
            },
          },
          state: { type: 'string', enum: ['done', 'failed', 'waiting'] },
          note: { type: 'string' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            action: { type: 'string' },
            items: { type: 'array', items: { type: 'object' } },
            item: { type: 'object' },
            counts: { type: 'object' },
            error: { type: 'string' },
          },
        },
        render(_args, value) {
          if (value.items) {
            const c = value.counts || {}
            const head = `待处理 ${c.total} 条：待批 ${c.pending} / 已批 ${c.approved} / 执行中 ${c.running} / 待条件 ${c.waiting || 0} / 失败 ${c.failed} / 完成 ${c.done} / 否决 ${c.rejected}`
            const rows = value.items.map((it) => `${it.severity} ${it.id} [${it.state}] ${it.group}·${it.title}`)
            return [{ type: 'text', text: [head, ...rows].join('\n') }]
          }
          return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
        },
      },
      async execute(input) {
        const state = loadState()
        const action = input?.action || 'list'
        if (action === 'list') {
          return { ok: true, action, items: state.items, counts: counts(state.items) }
        }
        if (action === 'add') {
          const title = String(input?.title || '').trim()
          if (!title) return { ok: false, action, error: 'title 不能空' }
          const max = state.items.reduce((m, it) => Math.max(m, Number(String(it.id).replace(/^T-/, '')) || 0), 0)
          const item = {
            id: 'T-' + String(max + 1).padStart(3, '0'),
            group: String(input?.group || '未分组'),
            severity: ['P0', 'P1', 'P2', 'P3'].includes(input?.severity) ? input.severity : 'P2',
            title,
            plain: String(input?.plain || ''),
            source: String(input?.source || ''),
            files: filesOf({ files: input?.files }),
            verify: String(input?.verify || ''),
            doneWhen: String(input?.doneWhen || ''),
            options: optionsOf({ options: input?.options }),
            state: 'pending',
            createdAt: Date.now(),
            decidedAt: null,
            note: '',
            sessionId: null,
          }
          state.items.push(item)
          saveState(state)
          return { ok: true, action, item }
        }
        if (action === 'update') {
          const item = state.items.find((it) => it.id === input?.id)
          if (!item) return { ok: false, action, error: '没有这个 id：' + String(input?.id || '') }
          if (input?.state === 'done' || input?.state === 'failed' || input?.state === 'waiting') {
            item.state = input.state
            item.finishedAt = Date.now()
          }
          if (typeof input?.note === 'string') item.note = input.note
          if (Array.isArray(input?.options)) item.options = optionsOf({ options: input.options })
          if (typeof input?.plain === 'string' && input.plain) item.plain = input.plain
          item.checkedAt = Date.now()  // 任何一次更新＝最新核对时间
          saveState(state)
          return { ok: true, action, item }
        }
        return { ok: false, action, error: '不认识的 action: ' + action }
      },
    })

    // ---------- 面板接口 ----------
    if (!webServer) {
      console.warn('[todo-center] 没有 webServer，面板接口不可用（工具仍可用）')
      return
    }

    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/todo-center/view',
      handler(req, res) {
        if (req.method !== 'POST' && req.method !== 'GET') return jsonResponse(res, { ok: false, error: 'method not allowed' }, 405)
        const state = loadState()
        const idle = loadIdle()
        const now = Date.now()
        const DAY = 86400000
        const view = state.items.map((it) => {
          const anchor = it.checkedAt || it.createdAt || now
          const ageDays = Math.floor((now - anchor) / DAY)
          const stale = it.state === 'pending' && ageDays >= 7
          return { ...it, ageDays, stale, checkedAt: it.checkedAt || null }
        })
        return jsonResponse(res, {
          ok: true,
          items: view,
          counts: counts(state.items),
          idle: idle.map((x) => x.id),
          workspace: WORKSPACE,
        })
      },
    }))

    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/todo-center/action',
      handler: async (req, res) => {
        if (req.method !== 'POST') return jsonResponse(res, { ok: false, error: 'method not allowed' }, 405)
        const body = await readBody(req)
        // 每次点击留痕：以后「怎么又动了这条」能直接对账
        try {
          fs.appendFileSync(LOG_DIR + '/todo-center-actions.log', JSON.stringify({
            at: new Date().toISOString(), id: body.id || null, ids: body.ids || null,
            decision: body.decision || null, mode: body.mode || null,
            ua: String(req.headers['user-agent'] || '').slice(0, 120),
          }) + '\n')
        } catch (e) { /* 留痕失败不影响主流程 */ }
        // 只有面板显式点（remember 严格布尔真）才算用户本人批准；模型参数/旧轮一律不作数
        if (body.remember !== true) {
          return jsonResponse(res, { ok: false, error: '需要面板上本人点击（remember=true）' }, 403)
        }
        const state = loadState()
        const decision = body.decision === 'reject' ? 'reject' : 'approve'
        const mode = body.mode === 'idle' ? 'idle' : 'now'
        const retry = body.retry === 'new' ? 'new' : 'same'
        const optionIndex = Number.isInteger(body.option) ? body.option : -1
        const ids = (Array.isArray(body.ids) && body.ids.length ? body.ids : [body.id]).filter(Boolean).slice(0, 100)
        const results = []
        let launched = 0
        let queued = 0

        for (const id of ids) {
          const item = state.items.find((it) => it.id === id)
          if (!item) { results.push({ id, ok: false, error: '没有这个条目' }); continue }
          if (item.state === 'done') { results.push({ id, ok: false, error: '这条已经完成了' }); continue }
          // 防打架：已在执行或已排队的，不再接受第二次点击
          if (item.state === 'approved' || item.state === 'running') {
            results.push({ id, ok: false, error: '已在队列或执行中，跳过（防重复执行）', state: item.state })
            continue
          }

          if (decision === 'reject') {
            item.state = 'rejected'
            item.decidedAt = Date.now()
            item.note = String(body.note || '').slice(0, 200) || '用户点忽略'
            results.push({ id, ok: true, state: item.state })
            continue
          }

          const idle = loadIdle().filter((x) => x.id !== item.id)
          if (typeof body.extra === 'string' && body.extra.trim()) item.extra = body.extra.trim().slice(0, 500)
          item.decidedAt = Date.now()

          if (mode === 'idle') {
            idle.push({ id: item.id, at: Date.now(), title: item.title })
            saveIdle(idle)
            item.state = 'approved'
            item.note = '已排队：凌晨 04:00 批次执行（「待处理队列执行器」卡）'
            queued++
            results.push({ id, ok: true, state: item.state, queued: true })
            continue
          }

          item.state = 'approved'
          saveState(state)
          try {
            const { sessionId: sid, reused } = await launchToExecutor(ctx, promptOf(item, 'now', retry, optionIndex))
            item.state = 'running'
            item.sessionId = sid
            item.executedAt = Date.now()
            item.note = (reused ? '已投给执行器会话：' : '已开执行器会话：') + sid.slice(0, 18)
            launched++
            results.push({ id, ok: true, state: item.state, sessionId: sid })
          } catch (error) {
            idle.push({ id: item.id, at: Date.now(), title: item.title })
            saveIdle(idle)
            item.state = 'approved'
            item.note = '自动开会话失败（' + String(error?.message || error).slice(0, 80) + '）；已转入 04:00 队列'
            queued++
            results.push({ id, ok: true, state: item.state, queued: true, warning: item.note })
          }
        }

        saveState(state)
        const skipped = results.filter((r) => !r.ok).length
        return jsonResponse(res, { ok: true, results, launched, queued, skipped })
      },
    }))
  })
}