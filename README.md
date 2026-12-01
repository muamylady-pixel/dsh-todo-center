# dsh-todo-center

DSH（DeepSeek Harness）插件：把「待处理」收口到侧边栏面板。日常巡检发现的问题、长期目标，全进一个清单；每条点一下就能开一个新会话接着干。

## 它解决什么

会话一多，问题就散：A 窗发现的事 B 窗不知道，周报里写的待办三天后就忘了。这个插件把「发现」和「执行」拆开——发现方只管往清单里塞一条，执行方（你）在面板上勾一下，插件就开一个带完整上下文的新会话去干。

## 功能

- **侧边栏「待处理」标签**：未处理条数直接显示在入口上
- **三个动作**：立刻处理（马上开新会话）/ 闲时处理（攒到凌晨批次）/ 否（不做）
- **多选 + 全选 + 批量**：批量立刻 / 批量闲时 / 批量否，冲突项自动跳过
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
| `DSH_TODO_CENTER_STATE_DIR` | `~/.dsh/state` | 清单数据存放目录（`todo-center.json`、`todo-center-idle.json`） |
| `DSH_TODO_CENTER_WORKSPACE` | 当前工作目录 | 「立刻处理」开新会话时用的工作目录 |
| `DSH_TODO_CENTER_SEED` | 无 | 首次生成清单时的种子 JSON，格式见下 |
| `DSH_SUPERAGENT_HOST` | 自动探测 | `@oxmumu3/dsh-superagent` 的 `lib/host.js` 路径；不装 superagent 时「立刻处理」不可用，但「闲时处理」照常 |

种子文件格式（数组）：

```json
[{ "id": "T-001", "group": "项目", "severity": "P1",
   "title": "一句话说清要做什么", "plain": "给不懂技术的人看的大白话",
   "source": "从哪发现的：文件:行号 或 巡检记录",
   "verify": "怎么算做完了（能跑命令就写命令）" }]
```

## 「闲时处理」怎么跑

插件只负责把条目写进 `todo-center-idle.json` 队列；真正执行需要一张任务看板卡在凌晨按 cron 读队列逐条开会话。参考任务书：

```
读 ~/.dsh/state/todo-center-idle.json，对 state=approved 的条目逐条开新会话执行，
完成后调 todo_center action=update state=done，并从 idle json 删掉该项。
```

## 已知限制

- 数据是单文件 JSON，多个会话同时写会互相覆盖（面板操作已串行，工具侧未加锁）
- 「立刻处理」依赖 `@oxmumu3/dsh-superagent` 的内部 `lib/host.js`，属不稳定接口，升级 superagent 后可能要跟着改

## 开发

```bash
node --check lib/index.js
node --check client.js
```

Host 侧是 cordis 插件（`webServer.register` 两个路由 + `todo_center` 工具）；前端走 `window.__ModuleLoader__` + `ctx.slots.register`，挂 `main` 与 `sidebar.panellist` 两个槽。

## License

MIT
