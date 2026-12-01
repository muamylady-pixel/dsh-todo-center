/**
 * dsh-todo-center — 前端半边（手写 CJS + window.__ModuleLoader__，零构建，不能出现 ESM export）。
 *
 * 两处挂载（宿主槽位契约）：
 *   sidebar.panellist  list  注册 { id, order, label }，组件收 { size, active }
 *   main               keyed 注册 { key }，组件是面板本体
 * 数据走宿主 HTTP：/api/todo-center/view、/api/todo-center/action。
 * 点按钮时带 remember:true —— 这是「本人点的」唯一凭据，模型没法伪造。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-todo-center/client',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const PANEL_KEY = 'todo-center'
    const VIEW_URL = '/api/todo-center/view'
    const ACTION_URL = '/api/todo-center/action'

    const SEV_COLOR = { P0: '#d9534f', P1: '#e0913c', P2: '#7f9bbf', P3: '#8a8a8a' }
    const STATE_LABEL = {
      pending: '待批', approved: '已批准', running: '执行中', done: '已完成', rejected: '已否决', failed: '失败', waiting: '待条件',
    }

    function getView() {
      return fetch(VIEW_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    }

    function act(body) {
      return fetch(ACTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ remember: true }, body)),
      }).then((r) => r.json().catch(() => ({ ok: false, error: 'rc' })))
    }

    function useTodoView(pollMs) {
      const [data, setData] = React.useState(null)
      const [err, setErr] = React.useState('')
      React.useEffect(() => {
        let alive = true
        const tick = () => {
          getView().then((d) => {
            if (!alive) return
            if (d && d.ok) { setData(d); setErr('') } else if (!d) setErr('连不上接口')
          })
        }
        tick()
        const timer = setInterval(tick, pollMs || 8000)
        return () => { alive = false; clearInterval(timer) }
      }, [])
      return [data, err]
    }

    const btn = (label, color, onClick, disabled) => h('button', {
      type: 'button',
      disabled: !!disabled,
      onClick,
      style: {
        border: '1px solid ' + (disabled ? 'rgba(127,127,127,0.2)' : color),
        background: disabled ? 'transparent' : 'rgba(127,127,127,0.06)',
        color: disabled ? 'rgba(127,127,127,0.5)' : 'inherit',
        borderRadius: '8px', padding: '5px 10px', fontSize: '12px',
        cursor: disabled ? 'default' : 'pointer', lineHeight: '16px',
      },
    }, label)

    function Row(props) {
      const it = props.item
      const [optSel, setOptSel] = React.useState(0)
      const [ignoring, setIgnoring] = React.useState(false)
      const [reason, setReason] = React.useState('')
      const [extra, setExtra] = React.useState(it.extra || '')
      const opts = Array.isArray(it.options) ? it.options : []
      const pending = it.state === 'pending'
      const failed = it.state === 'failed'
      const waiting = it.state === 'waiting'
      const badge = h('span', {
        title: it.severity,
        style: { width: '8px', height: '8px', borderRadius: '50%', background: SEV_COLOR[it.severity] || '#888', flex: '0 0 auto', marginTop: '6px' },
      })
      const fmt = (t) => { const d = new Date(Number(t) || 0); if (!d.getTime()) return '—'; return (d.getMonth() + 1) + '-' + d.getDate() }
      const checkLine = it.checkedAt
        ? '最后核对 ' + fmt(it.checkedAt) + '（' + (it.ageDays || 0) + ' 天前）'
        : '入清单 ' + fmt(it.createdAt) + '，还没核对过'
      const meta = [
        it.severity, it.group,
        it.state === 'pending' ? '' : STATE_LABEL[it.state] || it.state,
        it.source ? '来源：' + it.source : '',
        it.note && !failed ? '备注：' + it.note : '',
      ].filter(Boolean).join(' · ')
      return h('div', {
        style: {
          display: 'flex', gap: '10px', padding: '10px 12px', borderRadius: '10px',
          border: it.stale ? '1px dashed rgba(127,127,127,0.45)' : '1px solid rgba(127,127,127,0.18)',
          background: it.state === 'done' ? 'rgba(127,127,127,0.04)' : (failed ? 'rgba(217,83,79,0.05)' : 'transparent'),
          borderColor: failed ? 'rgba(217,83,79,0.35)' : (it.stale ? 'rgba(127,127,127,0.45)' : 'rgba(127,127,127,0.18)'),
          opacity: it.stale ? 0.48 : (it.state === 'done' || it.state === 'rejected' ? 0.62 : 1),
        },
      },
        h('input', {
          type: 'checkbox',
          checked: !!props.selected,
          disabled: !pending || props.busy,
          onChange: () => props.onToggle(it.id),
          style: { width: '14px', height: '14px', marginTop: '5px', flex: '0 0 auto', cursor: pending && !props.busy ? 'pointer' : 'default' },
        }),
        badge,
        h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, lineHeight: '18px', wordBreak: 'break-word' } },
            it.id + '  ' + it.title,
            failed ? h('span', { style: { fontSize: '11px', fontWeight: 600, marginLeft: '8px', padding: '1px 6px', borderRadius: '6px', color: '#d9534f', background: 'rgba(217,83,79,0.14)', border: '1px solid rgba(217,83,79,0.45)' } }, '失败 · 可重试') : null,
            it.stale ? h('span', { style: { fontSize: '11px', fontWeight: 500, marginLeft: '8px', padding: '1px 6px', borderRadius: '6px', background: 'rgba(127,127,127,0.22)' } }, '⚠ ' + (it.ageDays || 0) + ' 天未核对') : null),
          it.state === 'running' ? h('div', { style: { fontSize: '12.5px', fontWeight: 600, color: '#e7704a', marginTop: '3px' } }, '▶ 执行中 — 先别重启 DSH，重启会中断它；等它跑完（或超时）再重启。') : null,
          h('div', { style: { fontSize: '12px', opacity: 0.75, marginTop: '2px', lineHeight: '17px' } }, it.plain || ''),
          opts.length ? h('div', { style: { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('div', { style: { fontSize: '11px', opacity: 0.6 } }, '解决方向（点选一个，执行只按它做）：'),
            opts.map((o, i) => h('button', {
              key: i, type: 'button', disabled: props.busy, onClick: () => setOptSel(i),
              style: {
                textAlign: 'left', lineHeight: '16px', fontSize: '12px', cursor: props.busy ? 'default' : 'pointer',
                border: '1px solid ' + (optSel === i ? 'rgba(123,191,143,0.85)' : 'rgba(127,127,127,0.25)'),
                background: optSel === i ? 'rgba(123,191,143,0.13)' : 'transparent',
                borderRadius: '7px', padding: '4px 8px',
              },
            },
              h('span', { style: { fontWeight: 600 } }, (o.label || String.fromCharCode(65 + i)) + ' '),
              o.text,
              o.effect ? h('span', { style: { opacity: 0.62 } }, ' — ' + o.effect) : null,
            )),
          ) : null,
          pending ? h('div', { style: { marginTop: '6px' } },
            h('input', {
              value: extra, onChange: (e) => setExtra(e.target.value),
              placeholder: '补充一句（如「查关键词目录录进技能，后续规避」，会原样带进执行说明）',
              style: { width: '100%', boxSizing: 'border-box', fontSize: '12px', padding: '5px 8px', border: '1px solid rgba(127,127,127,0.3)', borderRadius: '7px', background: 'transparent', color: 'inherit' },
            }),
          ) : null,
          it.files && it.files.length ? h('div', { style: { fontSize: '11px', opacity: 0.62, marginTop: '2px', lineHeight: '15px', wordBreak: 'break-all' } }, '交接包：' + it.files.join(' ｜ ')) : null,
          it.verify ? h('div', { style: { fontSize: '11px', opacity: 0.62, marginTop: '2px', lineHeight: '15px', wordBreak: 'break-all' } }, '验收：' + it.verify) : null,
          failed ? h('div', { style: { fontSize: '11.5px', opacity: 0.6, marginTop: '2px' } }, '重试＝换一种办法再试，不会重走原路。') : null,
          waiting ? h('div', { style: { fontSize: '11.5px', opacity: 0.6, marginTop: '2px' } }, '等外部条件，到点由看板卡自动接着做；急的话点「立刻再试」。') : null,
          failed && it.note ? h('div', { style: { fontSize: '12.5px', lineHeight: '18px', color: '#8f2f2b', background: 'rgba(217,83,79,0.07)', borderLeft: '3px solid rgba(217,83,79,0.7)', borderRadius: '0 6px 6px 0', padding: '5px 9px', marginTop: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, '失败原因：' + it.note) : null,
          waiting && it.note ? h('div', { style: { fontSize: '12.5px', lineHeight: '18px', color: '#2f4f6f', background: 'rgba(127,155,191,0.10)', borderLeft: '3px solid rgba(127,155,191,0.85)', borderRadius: '0 6px 6px 0', padding: '5px 9px', marginTop: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, it.note) : null,
          h('div', { style: { fontSize: '11px', opacity: 0.55, marginTop: '4px', lineHeight: '15px' } }, meta),
          h('div', { style: { fontSize: '11px', opacity: it.stale ? 0.75 : 0.45, marginTop: '2px', color: it.stale ? 'rgba(180,120,60,0.95)' : 'inherit' } }, checkLine),
        ),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '0 0 auto' } },
          failed ? btn('重试', 'rgba(217,83,79,0.75)', () => props.onAct(it.id, 'now', 'new'), props.busy) : null,
          pending ? btn('立即处理', 'rgba(123,191,143,0.8)', () => props.onAct(it.id, 'now', 'same', optSel, extra), props.busy) : null,
          waiting ? btn('立刻再试', 'rgba(127,155,191,0.85)', () => props.onAct(it.id, 'now'), props.busy) : null,
          pending ? btn('闲时处理', 'rgba(127,155,191,0.8)', () => props.onAct(it.id, 'idle', 'same', optSel, extra), props.busy) : null,
          pending ? (ignoring
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                h('input', {
                  value: reason, onChange: (e) => setReason(e.target.value),
                  placeholder: '为什么忽略（会记下来给你归类）',
                  style: { width: '170px', fontSize: '12px', padding: '4px 7px', border: '1px solid rgba(127,127,127,0.3)', borderRadius: '6px', background: 'transparent', color: 'inherit' },
                }),
                h('div', { style: { display: 'flex', gap: '6px' } },
                  btn('确认忽略', 'rgba(217,83,79,0.55)', () => { const r = reason.trim(); if (!r) { setIgnoring(false); return } setIgnoring(false); props.onReject(it.id, r) }, props.busy),
                  btn('取消', 'rgba(127,127,127,0.5)', () => { setIgnoring(false); setReason('') }, props.busy),
                ))
            : btn('忽略', 'rgba(217,83,79,0.55)', () => setIgnoring(true), props.busy)) : null,
        ),
      )
    }

    function Panel() {
      const [data, err] = useTodoView(8000)
      const [busy, setBusy] = React.useState(false)
      const [flash, setFlash] = React.useState('')
      const [sel, setSel] = React.useState({})
      const [tab, setTab] = React.useState('pending')
      const [batchIgnoring, setBatchIgnoring] = React.useState(false)
      const [batchReason, setBatchReason] = React.useState('')
      const sid = (r) => (r && r.sessionId ? r.sessionId : r && r.sid) || ''
      const selectedIds = Object.keys(sel).filter((k) => sel[k])

      const toggle = (id) => setSel((p) => ({ ...p, [id]: !p[id] }))
      const clearSel = () => setSel({})

      const lastActRef = React.useRef(0)
      const tooFast = () => {
        const now = Date.now()
        if (now - lastActRef.current < 700) { setFlash('操作太快，已忽略这次点击'); return true }
        lastActRef.current = now
        return false
      }

      const onBatch = (mode, decision, note) => {
        if (tooFast()) return
        const ids = Object.keys(sel).filter((k) => sel[k])
        if (!ids.length) { setFlash('先勾选至少一条'); return }
        setBusy(true); setFlash('')
        act({ ids, decision: decision || 'approve', mode: mode || 'now', note: note || '' }).then((r) => {
          setBusy(false)
          if (!r || !r.ok) { setFlash((r && r.error) || '操作失败'); return }
          const ok = (r.results || []).filter((x) => x.ok).length
          const skip = (r.results || []).filter((x) => !x.ok).length
          const first = (r.results || []).find((x) => x.ok && x.sessionId)
          setFlash('批量：处理 ' + ok + ' 条' + (skip ? '，跳过 ' + skip + ' 条（已完成/执行中）' : '') + (first ? '；首个执行器 ' + String(first.sessionId).slice(0, 16) : ''))
          clearSel(); refresh()
        }).catch(() => { setBusy(false); setFlash('网络错') })
      }

      const refresh = () => getView().then((d) => { if (d) setData(d) })

      const onAct = (id, mode, retry, option, extra) => {
        if (tooFast()) return
        setBusy(true)
        setFlash('')
        act({ id, decision: 'approve', mode, retry: retry || 'same', option: Number.isInteger(option) ? option : undefined, extra: String(extra || '') }).then((r) => {
          setBusy(false)
          if (!r || !r.ok) { setFlash((r && r.error) || '操作失败'); return }
          setFlash(mode === 'now' ? (r.sessionId ? '已交给执行器：' + String(r.sessionId).slice(0, 22) : '已批准') : '已排队，凌晨 04:00 执行')
          refresh()
        }).catch(() => { setBusy(false); setFlash('网络错') })
      }

      const onReject = (id, reason) => {
        if (tooFast()) return
        setBusy(true)
        setFlash('')
        act({ id, decision: 'reject', note: reason || '' }).then((r) => {
          setBusy(false)
          if (!r || !r.ok) { setFlash((r && r.error) || '操作失败'); return }
          setFlash('已忽略')
          refresh()
        }).catch(() => { setBusy(false); setFlash('网络错') })
      }

      if (!data) {
        return h('div', { style: { padding: '24px', fontSize: '14px', opacity: 0.7 } }, err || '加载中…')
      }
      const c = data.counts || {}
      const items = (data.items || []).slice().sort((a, b) => {
        const order = { pending: 0, approved: 1, running: 2, waiting: 3, failed: 4, done: 5, rejected: 6 }
        const d = (order[a.state] || 0) - (order[b.state] || 0)
        return d !== 0 ? d : (a.severity || '').localeCompare(b.severity || '')
      })
      const TABS = [
        { key: 'pending', label: '待处理', match: (x) => x.state === 'pending' },
        { key: 'queue', label: '执行中', match: (x) => x.state === 'approved' || x.state === 'running' },
        { key: 'failed', label: '失败', match: (x) => x.state === 'failed' },
        { key: 'waiting', label: '待条件', match: (x) => x.state === 'waiting' },
        { key: 'done', label: '已完成', match: (x) => x.state === 'done' || x.state === 'rejected' },
      ]
      const tabCount = (k) => k === 'pending' ? (c.pending || 0) : k === 'queue' ? (c.approved || 0) + (c.running || 0) : k === 'failed' ? (c.failed || 0) : k === 'waiting' ? (c.waiting || 0) : (c.done || 0) + (c.rejected || 0)
      const tabDef = TABS.find((t) => t.key === tab) || TABS[0]
      const visible = items.filter(tabDef.match)
      return h('div', { style: { padding: '18px 20px 40px', maxWidth: '860px', height: '100%', overflowY: 'auto', boxSizing: 'border-box' } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '12px', marginBottom: '4px' } },
          h('div', { style: { fontSize: '18px', fontWeight: 700 } }, '待处理'),
          h('div', { style: { fontSize: '12px', opacity: 0.6 } },
            `待批 ${c.pending || 0} · 执行中 ${c.running || 0} · 失败 ${c.failed || 0} · 待条件 ${c.waiting || 0} · 完成 ${c.done || 0} · 否决 ${c.rejected || 0}`),
        ),
        h('div', { style: { fontSize: '12px', opacity: 0.55, marginBottom: '14px' } },
          '日常巡检发现的问题 + 近期目标都收在这里。每条可先点选「解决方向」，再点「立刻处理」（交给常驻执行器马上干，比每条开新会话省 token）或「闲时处理」（攒到凌晨 04:00）；点「忽略」要写一句原因，方便归类。'),
        flash ? h('div', { style: { fontSize: '12px', marginBottom: '10px', padding: '8px 10px', borderRadius: '8px', background: 'rgba(127,155,191,0.10)' } }, flash) : null,
        h('div', { style: { display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' } },
          TABS.map((t) => h('button', {
            key: t.key, type: 'button',
            onClick: () => { setTab(t.key); clearSel() },
            style: {
              border: '1px solid ' + (tab === t.key ? 'rgba(123,191,143,0.85)' : 'rgba(127,127,127,0.25)'),
              background: tab === t.key ? 'rgba(123,191,143,0.14)' : 'transparent',
              borderRadius: '999px', padding: '4px 12px', fontSize: '12.5px', cursor: 'pointer',
              fontWeight: tab === t.key ? 600 : 400,
            },
          }, t.label + ' ' + tabCount(t.key)))),
        (() => {
          if (tab !== 'pending') return null
          const pend = visible.filter((x) => x.state === 'pending')
          const allOn = pend.length > 0 && pend.every((x) => sel[x.id])
          const nSel = selectedIds.length
          return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px', padding: '8px 10px', borderRadius: '9px', background: 'rgba(127,127,127,0.05)', border: '1px solid rgba(127,127,127,0.12)' } },
            h('input', { type: 'checkbox', checked: allOn, disabled: !pend.length || busy,
              onChange: () => { if (allOn) clearSel(); else { const next = {}; for (const x of pend) next[x.id] = true; setSel(next) } },
              style: { width: '14px', height: '14px', cursor: 'pointer' } }),
            h('span', { style: { fontSize: '12px', opacity: 0.8 } }, allOn ? '取消全选' : '全选'),
            h('span', { style: { fontSize: '12px', opacity: 0.55 } }, '已选 ' + nSel + ' 条'),
            h('div', { style: { flex: '1 1 auto' } }),
            btn('批量立刻', 'rgba(123,191,143,0.8)', () => onBatch('now', 'approve'), busy || !nSel),
            btn('批量闲时', 'rgba(127,155,191,0.8)', () => onBatch('idle', 'approve'), busy || !nSel),
            btn('批量忽略', 'rgba(217,83,79,0.55)', () => setBatchIgnoring(!batchIgnoring), busy || !nSel),
            batchIgnoring ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexBasis: '100%', flexWrap: 'wrap' } },
              h('input', { value: batchReason, onChange: (e) => setBatchReason(e.target.value), placeholder: '忽略原因：为什么这些都不做（会记下来归类）', style: { flex: '1 1 220px', fontSize: '12px', padding: '4px 7px', border: '1px solid rgba(127,127,127,0.3)', borderRadius: '6px', background: 'transparent', color: 'inherit' } }),
              btn('确认忽略', 'rgba(217,83,79,0.55)', () => { const r = batchReason.trim(); if (!r) { setFlash('忽略要写一句原因，方便归类'); return } setBatchIgnoring(false); setBatchReason(''); onBatch('now', 'reject', r) }, busy || !nSel),
              btn('取消', 'rgba(127,127,127,0.5)', () => { setBatchIgnoring(false); setBatchReason('') }, busy),
            ) : null,
          )
        })(),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          visible.length ? visible.map((it) => h(Row, { key: it.id, item: it, busy, onAct, onReject, selected: !!sel[it.id], onToggle: toggle }))
            : h('div', { style: { padding: '24px', fontSize: '13px', opacity: 0.55, textAlign: 'center' } }, '这一页没有条目'),
        ),
      )
    }

    function SidebarEntry(props) {
      const [data] = useTodoView(15000)
      const c = (data && data.counts) || {}
      // 只数「待处理」页里要动手的：待批 + 失败（可重试）；待条件不在这一页，不计入
      const n = (c.pending || 0) + (c.failed || 0)
      const running = c.running || 0
      const size = props && props.size
      React.useEffect(() => {
        if (typeof document === 'undefined' || document.getElementById('tdc-pulse-style')) return
        const s = document.createElement('style')
        s.id = 'tdc-pulse-style'
        s.textContent = '@keyframes tdc-pulse{0%,100%{opacity:1}50%{opacity:.3}}'
        document.head.appendChild(s)
      }, [])
      const alert = running > 0
      const shown = alert ? (n > 0 ? n : running) : n
      return h('div', {
        title: alert ? `有 ${running} 条任务正在执行，重启 DSH 会中断它，请等它跑完` : '待处理',
        style: {
          display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px',
          fontSize: size === 'small' ? '12px' : '13px', borderRadius: '8px',
          background: alert ? 'rgba(231,120,74,0.10)' : 'transparent',
        },
      },
        h('span', { style: { fontSize: size === 'small' ? '13px' : '14px', opacity: 0.9 } }, '☰'),
        alert ? h('span', {
          style: {
            display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%',
            background: '#e7704a', marginLeft: '2px',
            animation: 'tdc-pulse 1.6s ease-in-out infinite',
          },
        }) : null,
        (shown > 0 || alert) ? h('span', {
          style: {
            marginLeft: 'auto', fontSize: '11px', fontWeight: 600, minWidth: '18px',
            textAlign: 'center', padding: '1px 6px', borderRadius: '999px',
            background: alert ? 'rgba(231,120,74,0.28)' : 'rgba(224,145,60,0.22)',
            border: alert ? '1px solid rgba(231,120,74,0.9)' : '1px solid rgba(224,145,60,0.45)',
            color: alert ? '#e7704a' : 'inherit',
          },
        }, (alert ? '⟳' : '') + String(shown)) : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_KEY,
        }, Panel)))
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_KEY, order: 80, label: '待处理',
        }, SidebarEntry)))
      },
    }
  },
})