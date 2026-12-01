# dsh-todo-center

DSH（DeepSeek Harness）插件：把「待处理」收口到侧边栏面板。日常巡检发现的问题、长期目标，全进一个清单；每条点一下，交给常驻执行器接着干。

## 它解决什么

会话一多，问题就散：A 窗发现的事 B 窗不知道，周报里写的待办三天后就忘了。这个插件把「发现」和「执行」拆开——发现方只管往清单里塞一条，执行方（你）在面板上勾一下，插件就把条目连同**交接包**投给执行会话。

## 为什么比「一条开一个新会话」省

每个执行会话开工前都要付一遍固定开销（系统里 AGENTS.md 约 38KB + 记忆注入，本机实测首包约 3.8 万 token：2.2 万走缓存、1.5 万全价）。一条一开，每条都重付一遍。

两种做法对比（本机实测口径）：

- 每条开新会话：约 1.7 万等价 token / 条
- 常驻执行器逐条做：首个会话之后，每条只付新增（约 0.5 万以内）

另外，垂直会话动辄十万 token 历史，回去处理一条每轮要重读上下文，反而更贵。**真正省 token 的排序是：少开会话 → 会话短命 → 确定性任务走脚本**。

## 交接包（防止不带上下文做错）

不带源对话历史本身不是风险——执行会话缺的是「做到哪了、该读什么、怎么算做完」。所以每条待办支持三个字段，插件会把它们原样写进执行任务：

| 字段 | 作用 |
|---|---|
| `files` | 必读文件 2–3 个（规范 / 交接单 / 代码路径），执行会话先读再动手 |
| `verify` | 验收命令或验收步骤，做完必须跑，跑不通就标失败 |
| `doneWhen` | 一句话完成判据 |

不填也能跑，但任务书会退化回「按来源读现状」。填了这两三个字段，做错率明显下降。

## 状态语义（外部因素不算失败）

| 状态 | 含义 | 按钮 |
|---|---|---|
| 待处理 | 还没批 | 选解决方向 → 立刻处理 / 闲时处理 / 忽略（要填原因） |
| 执行中 | 已批，在排队或正在跑 | — |
| **待条件** | 卡在外部原因：Google 配额未重置、Pinterest 内容审核、等对方回信、等某张看板卡到点 | 立刻再试 |
| 失败 | 真做了但做错/做不动 | 重试（换一种办法，不重走原路） |
| 已完成 / 已否决 | 收尾 | — |

执行器内置规则：卡在外部条件必须标 `waiting`（note 写清「等什么 + 预计何时 + 由哪张卡接着做」），不许标 `failed`；条件到了重新核现状再动手。面板分页：待处理 / 执行中 / 待条件 / 失败 / 已完成。

**执行中防重启提醒**：执行中条目 >0 时，左侧栏「待处理」会出现橙色脉冲圆点和 `⟳` 数字（悬停提示「重启 DSH 会中断」），条目卡片头部也标「执行中 — 先别重启 DSH」。重启会杀掉执行器会话，条目停在执行中，恢复时点「重试」即换法重投。

## 解决方向（每次生成待办时就带上）

一个问题的办法往往不止「做/不做」。建条目时在 `options` 里给 2–4 个方案，每个方案两项：

- `text`：这个方案具体干什么
- `effect`：这么做的后果（快/慢、可能失败在哪），给人挑的时候看得见

面板上每条先出现一行「解决方向」，点选一个再点「立刻处理」或「闲时处理」，执行器只按选中的方案做，不许自行换。方案下面还有一个「补充一句」输入框：你可以在选定的方案上再加自己的要求（比如「查关键词目录录进技能，后续规避」），点执行时原样写进执行说明的【本次补充要求】，跑完这次还能把经验沉淀到技能里，避免下次再犯。点「忽略」会弹输入框，必须写一句原因（为什么不做），记进 `note` 供以后归类。

## 功能

- **侧边栏「待处理」标签**：未处理条数直接显示在入口上
- **四个动作**：选解决方向 → 立刻处理（投给常驻执行器）/ 闲时处理（攒到凌晨批次）/ 忽略（必填原因，供归类）
- **执行器复用**：优先用固定执行器会话（`DSH_TODO_CENTER_EXECUTOR_SESSION`），其次用上次登记的执行器，做满 10 条或执行器异常才换新
- **多选 + 全选 + 批量**：批量立刻 / 批量闲时 / 批量忽略（批量忽略也要填一次原因），冲突项自动跳过
- **防重复**：已在队列或执行中的条目，再点会被拒绝，不会开第二个会话
- **过期标灰**：7 天没有任何更新的条目变灰、虚线框，标题旁标「⚠ N 天未核对」
- **执行前自检**：每个执行会话开工先核现状，发现已被别的会话做完就自己标完成并停手
- **工具入口**：模型侧可调 `todo_center` 工具做 list / add / update

## 安装

```bash
# 在 DSH profile 目录下
pnpm add link:/path/to/dsh-todo-center
```

然后把包名加进 `~/.dsh/profiles/<你的 profile>/package.json` 的 `dsh.profile.bundles` 数组：

```json
"dsh.profile.bundles": ["...", "dsh-todo-center"]
```

> 只加 `dependencies` 不加 `bundles` 会静默不加载。

重启 DSH 后，侧边栏出现「待处理」。

## 配置（环境变量，全部可选）

| 变量 | 默认 | 说明 |
|---|---|---|
| `DSH_TODO_CENTER_STATE_DIR` | `~/.dsh/state` | 清单数据存放目录（`todo-center.json`、`todo-center-idle.json`、`todo-center-executor.json`） |
| `DSH_TODO_CENTER_WORKSPACE` | 当前工作目录 | 执行会话用的工作目录 |
| `DSH_TODO_CENTER_SEED` | 无 | 首次生成清单时的种子 JSON，格式见下 |
| `DSH_TODO_CENTER_EXECUTOR_SESSION` | 无 | 固定执行器会话 id；设了就一律投给它 |
| `DSH_TODO_CENTER_EXECUTOR_MAX` | 10 | 一个执行器会话最多接几条；满了下次自动换新，防止历史越滚越长 |
| `DSH_SUPERAGENT_HOST` | 自动探测 | `@oxmumu3/dsh-superagent` 的 `lib/host.js` 路径；不装 superagent 时「立刻处理」不可用，但「闲时处理」照常 |

种子文件格式（数组）：

```json
[{ "id": "T-001", "group": "项目", "severity": "P1",
   "title": "一句话说清要做什么", "plain": "给不懂技术的人看的大白话",
   "source": "从哪发现的：文件:行号 或 巡检记录",
   "files": ["~/.dsh/AGENTS.md", "notes/xxx.md"],
   "verify": "怎么算做完了（能跑命令就写命令）",
   "doneWhen": "一句话完成判据" }]
```

## 「闲时处理」怎么跑

插件只负责把条目写进 `todo-center-idle.json` 队列；真正执行需要一张任务看板卡在凌晨按 cron 读队列。任务书里要带交接包，一个会话逐条做、做完即转历史，别让历史累积：

```
读 ~/.dsh/state/todo-center-idle.json，对 state=approved 的条目逐条执行：
每条先读它的 files，跑完 verify，调 todo_center action=update state=done，
并从 idle json 删掉该项。做完一条立即置 done，不要重开新会话。
```

## 依赖：superagent 的两处修复（本机 2026-12-01 实测）

「立刻处理」开新会话走 `@oxmumu3/dsh-superagent` 的 `lib/host.js`。DSH 0.2.2 上若不带下面两处修复，执行器会话一开就整轮报错，连模型请求都发不出去：

| 症状 | 原因 | 修复 |
|---|---|---|
| `agent "…" has no provider/model: set AgentOptions.provider and AgentOptions.model` | `createSession` 没传模型，会话的 `model.current()` 为空 | 开新会话前用 `adapter.resolveModel()` 取宿主默认模型，把 `provider/model/reasoningEffort` 传进 `createSession` |
| `Cannot read properties of undefined (reading 'kind')`（`turn/start` 后几百毫秒断，无模型请求） | `followup()` 把纯字符串塞给会话，消息缺 `source`，pre-step 上读 `message.source.kind` 的插件（如 `dsh-repeat-tool-reminder`）当场抛错 | 按 DSH 官方桥构造 `{id, role:'user', content:[{type:'text',text}], source:{kind:'user'}}` 再 `followup` |

- 两处改动都在 `lib/host.js`，重装/升级 superagent 会被覆盖，需重新打；官方若修了这两处，本节可删。
- 插件侧自带兜底：`host.js` 的 `setup` 里挂了 pre-step 守卫，链返回空时按内核默认语义放行，并把堆栈写到 `~/.dsh/logs/todo-executor-pre-step.log`。
- 定位这类问题的办法：看会话 `turn/end` 的 error 原文 + 上面那个日志；会话文件本身不存堆栈。

## 已知限制

- 数据是单文件 JSON，多个会话同时写会互相覆盖（面板操作已串行，工具侧未加锁）
- 「立刻处理」依赖 `@oxmumu3/dsh-superagent` 的内部 `lib/host.js`，属不稳定接口，升级 superagent 后可能要跟着改
- 执行器会话历史会随处理条数增长；做满上限（默认 10）自动换新，避免越长越贵

## 开发

```bash
node --check lib/index.js
node --check client.js
```

Host 侧是 cordis 插件（`webServer.register` 两个路由 + `todo_center` 工具）；前端走 `window.__ModuleLoader__` + `ctx.slots.register`，挂 `main` 与 `sidebar.panellist` 两个槽。

## License

MIT