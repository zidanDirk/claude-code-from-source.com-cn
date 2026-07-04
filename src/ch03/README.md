# ccfs-ch03-demo

> 对应 https://claude-code-from-source.com/ch03-state/ 的最小可运行示例
> 配套精读笔记：`../ch03-state-精读.md`

## 是什么

把 ch03 "两层 State 架构" 拆成 10 个 JS 文件复现。每个文件直接对应文章一节，注释里都标了 "对应 ch03 xxx"。

## 核心概念

| 概念 | 章节 | 文件 |
|---|---|---|
| Tier 1: Bootstrap State 单例 | 3.1 | `bootstrap-state.js` |
| Signal pub/sub | 3.1 | `signals.js` |
| Sticky latch (×5) | 3.1 | `latches.js` |
| Tier 2: AppState 34 行 store | 3.2 | `app-state.js` |
| 默认 AppState（从 bootstrap 注入） | 3.3 | `app-state-defaults.js` |
| onChangeAppState 桥接 | 3.4 | `on-change.js` |
| Context memoize | 3.5 | `context.js` |
| Cost tracking + Reservoir | 3.6 | `cost.js` |

## 文件结构

```
src/ch03/
├── package.json
├── README.md
├── utils.js                  # 计时 / 颜色
├── signals.js                # createSignal pub/sub
├── latches.js                # createLatch 工厂
├── bootstrap-state.js        # Tier 1: ~80 字段，getter/setter
├── app-state.js              # Tier 2: 34 行 reactive store
├── app-state-defaults.js     # 默认 AppState（读 bootstrap）
├── on-change.js              # onChangeAppState 桥接
├── context.js                # 3 个 memoize context builders
├── cost.js                   # Reservoir sampling
├── demo.js                   # 主 demo：跑全部 8 节
├── demo-latch.js             # 单独演示 5 个 sticky latch
└── demo-model-change.js      # 单独演示 /model 命令 5 步数据流
```

## 怎么跑

```bash
cd /Users/zidanzhang/work/hy/claude-code-from-source/src/ch03

# 主 demo：跑全部 8 节
npm start
# 或
node demo.js

# 单独演示 5 个 sticky latch
npm run latch
node demo-latch.js

# 单独演示 /model 命令的 5 步数据流
npm run model
node demo-model-change.js
```

## 跑出来会看到什么

主 demo (`npm start`)：

```
═══════════════════════════════════════════════════════════════════
  ch03 demo: Two-Tier State Architecture
═══════════════════════════════════════════════════════════════════

T+   0ms [1] BOOTSTRAP STATE 初始化（Tier 1，module-scope 单例）
T+   0ms [bs] sessionId:           sess-xxx
T+   0ms [bs] cwd:                 /Users/...
T+   0ms [bs] mainLoopModel:       claude-sonnet
T+   0ms [bs] totalCostUSD:        $0
T+   0ms [bs] 5 latches 初始:      {"afk":null,"fast":null,...}

T+   0ms [2] APPSTATE 创建（Tier 2，34 行 reactive store）
T+   0ms [app] mainLoopModel:       claude-sonnet  ← 从 bootstrap 注入
T+   0ms [app] permissionMode:      default

T+   0ms [4] 用户敲 /model claude-sonnet-4（5 步数据流）
  ① command handler: store.setState(...)
  ② Object.is 检查: 检测到变化
  ③ onChangeAppState 触发:
  [onChange] mainLoopModel: claude-sonnet → claude-sonnet-4
             → setMainLoopModelOverride() (bootstrap 同步)
  ④ React subscribers 触发: 上面 [react] 日志
  ⑤ 下次 API call:
T+   0ms [bs]   getMainLoopModel() = claude-sonnet-4  ← bootstrap 才是 API client 读的地方

T+   0ms [5] STICKY LATCH 演示
T+   0ms [latch] check(active=false)  → false  (还没激活)
T+   0ms [latch] check(active=false)  → false  (还是没激活)
T+   0ms [latch] check(active=true)   → true   (第一次激活 → latched=true)
T+   0ms [latch] check(active=false)  → true   (已经 latched → 仍然 true)
T+   0ms [latch] check(active=false)  → true   (永远 true)
```

## 5 个 Apply This 模式 — 在代码里的位置

| 模式 | 在哪个文件 | 看哪里 |
|---|---|---|
| Separate by access pattern | 整体设计 | `bootstrap-state.js` vs `app-state.js` |
| Sticky latch pattern | `latches.js` | `createLatch().check()` |
| Centralize side effects on diff | `on-change.js` | `onChangeAppState()` |
| 34 lines you own vs library | `app-state.js` | 整个文件就是 |
| Process exit as persistence | 没 demo | ch03 提的概念 |

## 跟 ch03 章节的对应

| ch03 小节 | 对应代码 |
|---|---|
| 3.1 Bootstrap State | `bootstrap-state.js` + `latches.js` + `signals.js` |
| 3.2 AppState | `app-state.js` |
| 3.3 Two Tiers Relate | `app-state-defaults.js` + `on-change.js` |
| 3.4 Side Effects | `on-change.js` |
| 3.5 Context Building | `context.js` |
| 3.6 Cost Tracking | `cost.js` |
| Apply This 5 个 | 见上表 |

## 跟 ch02 的区别

| ch02 | ch03 |
|---|---|
| 5 phase 启动流程 | 2 tier state 架构 |
| cli.js → main.js → init.js → setup.js → launcher.js | bootstrap-state.js ↔ app-state.js (通过 onChange) |
| 关注：怎么"启动快" | 关注：状态"住哪、为什么住那" |
| 一次性的 init/setup | 跨整个 session 的读写 |
| 用 sleep 模拟 I/O | 用 getDefaultAppState 模拟跨 tier 注入 |

## 没实现的部分

| 没做 | 真代码里是什么 |
|---|---|
| React 集成 | demo 用 plain `store.subscribe()` 模拟 `useSyncExternalStore` |
| 真 NFC normalize | 真实代码 `s.normalize('NFC')` |
| 真 git 命令 | 5 个 `child_process.exec('git ...')` Promise.all |
| 真 OpenTelemetry | 真实代码 init OTel SDK，把 meter/counter 写进 STATE.meter 等 |
| 真 settings.json 持久化 | demo 不持久化，重启后全 reset |
| Histogram 真实分桶 | demo 用简单的 reservoir + percentile，真实代码用 OpenTelemetry Histogram |
| ESLint rule 限制 bootstrap 依赖 | 真实代码有自定义 ESLint rule 防 bootstrap import 服务模块 |
