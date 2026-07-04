# Ch 2 精读笔记 — Starting Fast: 启动流程是怎么压到 300ms 内的

> 源：https://claude-code-from-source.com/ch02-bootstrap/
> 全书 18 章。第 2 章回答一个问题：怎么让 ~2000 个文件的 TS 单体在 300ms 内启动？

---

## TL;DR — 30 秒看完

Claude Code 把启动拆成 **5 个文件顺序执行**（cli → main → init → setup → launcher），每一步都在**缩小下一步的工作量**。4 个核心性能技巧：

1. **Fast-path 早退**（Phase 0）—— `--version` 这种 5ms 退出，不加载 React
2. **Module-level I/O 并行**（Phase 1）—— 顶层 fire 慢操作，让它和 import 树评估同时跑
3. **Trust boundary**（Phase 2）—— 用户同意前只做安全操作，挡掉环境变量投毒
4. **Init memoize**（Phase 2）—— 多次 init 安全，结果一致

总预算 300ms，实际跑出 ~240ms，留 60ms 余量。**预算本身就是设计**——逼着每个 phase 砍掉不必要的工作。

---

## 1. 整体形状 — 5 个文件的漏斗

```
┌─────────────────────────────────────────┐
│ Phase 0  cli.tsx                        │  5ms    缩范围：是不是需要 full bootstrap
├─────────────────────────────────────────┤
│ Phase 1  main.tsx                       │  138ms  缩范围：边加载边并行 I/O
├─────────────────────────────────────────┤
│ Phase 2  init.ts                        │  14ms   缩范围：未知环境 → 已配置
├─────────────────────────────────────────┤
│ Phase 3  setup.ts                       │  35ms   缩范围：0 能力 → 全能力
├─────────────────────────────────────────┤
│ Phase 4  replLauncher.ts                │  25ms   缩范围：7 条路径 → 1 个 query()
└─────────────────────────────────────────┘
                                  总计：~240ms
```

```mermaid
flowchart TB
    A[进程启动] --> B[cli.tsx<br/>argv 快速分流]
    B -->|fast path 命中| X[5ms 退出]
    B -->|需要 full bootstrap| C[main.tsx<br/>顶层 fire MDM / keychain]
    C --> D[import 树评估 ~138ms<br/>期间 I/O 在后台跑]
    D --> E[init.ts<br/>parse + trust boundary]
    E --> F[setup.ts<br/>并行注册 commands / agents / hooks]
    F --> G[launcher.ts<br/>7 paths → 1 query]
    G --> H[用户看到 prompt]
```

**关键观察**：
- 每个 phase 都在缩下一步的可能性空间
- module 评估（138ms）是最长的一段——**正好用它来 overlap I/O**
- 信任边界是其中**唯一可以拦住用户**的阶段

---

## 2. Phase 0 — Fast-Path Dispatch（cli.tsx）

### 2.1 核心思路

```ts
// 对应 ch02 的 pseudocode
if (args.length === 1 && args[0] === '--version') {
  const { printVersion } = await import('./commands/version.js')
  await printVersion()
  process.exit(0)
}
```

**模式**：检查 argv → 动态 import 唯一 handler → 退出前不做任何重活。

**为什么用 dynamic import**：
- 静态 `import` 会立刻求值整个 main.js（138ms）
- 动态 `import()` 把求值**延迟**到 `await` 那一刻
- fast path 根本不进 main.js，自然不走 init / setup

**约十几条 fast path**：version / help / config / mcp list / update check ...

**贯穿全章的元原则**：

> **"Do less by knowing more about intent"**
> argv 透露用户意图，意图窄 → 执行路径就该窄

### 2.2 不命中时怎么 fall through

```ts
// 如果没有 fast path 命中：
const { bootstrap } = await import('./main.js')
await bootstrap(args)
```

注意：依然是 **dynamic import**。`cli.tsx` 自己很轻，main.js 才是大块头。

### 2.3 Web 开发者类比

- 像 Next.js 的 `_app.tsx` 里判断 `req.url` 决定要不要走 layout
- 像 Express middleware 里"请求路径不匹配就 `next()` 让别人处理"
- 区别是 Claude Code 在进程级别做这件事，所以代价更高

---

## 3. Phase 1 — Module-Level I/O（main.tsx）

> 这是**全章性能最关键**的一节

### 3.1 核心代码

```ts
// 顶层 side effect：在 module 求值时立刻 fire 慢操作
const mdmPromise = startMDMSubprocess()
const keychainPromise = readKeychainCredentials()

// import tree 评估 ~138ms
// 期间这两个 promise 已经在飞了
import { init } from './init.js'
import { setup } from './setup.js'
// ...
```

### 3.2 时间线图解

```
时间 →  0ms          80ms         138ms
       │             │            │
[main] │──import 树──┼────────────│
[I/O]  │──MDM (80ms)──│            │
[I/O]  │──keychain (60ms)──│       │
       │             │            │
       │     import 评估完，函数被调│
       │             │    await mdmPromise   ← 通常已 resolve
       │             │    await keychainPromise ← 通常已 resolve
       │             │            │
```

**关键洞察**：

> **module evaluation 不是 idle time，是你可以 overlap I/O 的时间**

JS 引擎在解析 import 树时是同步的——但操作系统 / 子进程 / 文件 / 网络完全不阻塞。**fire-and-forget 在 module 顶层**，到 `await` 时通常已经好了。

### 3.3 配套机制

- **关掉 ESLint**：`no-top-level-await` 和 `no-module-side-effect` 规则要在这些文件禁用
- **自定义 lint rule**：放开"控制好的"side effect（顶层 fire promise），但禁止"不受控的"（顶层调业务函数等）
- **fire 的是 promise**，不是同步结果——用 `await promise` 那一刻才是真用

### 3.4 Web 开发者类比

- 像 SSR 时一边 render HTML 一边 prefetch 上面的图片 / 数据
- 像 React 18 streaming SSR：chunk 出去的同时预加载下一批
- **比 prefetch 更激进**：在脚本求值阶段就开始 subprocess 调用

---

## 4. Phase 2 — Parse and Trust（init.ts）

### 4.1 init() 的两个关键属性

**① memoize**

```ts
let memoized = null
export async function init() {
  if (memoized) return memoized
  // ... 真正的工作
  memoized = result
  return result
}
```

为什么重要：
- 多个 entry point（REPL / --print / SDK / 子 agent）都可能调 init
- 多次调用 → 结果一致 → 不会因为顺序问题产生不同 state
- 消除一整类"双重初始化"bug

**② 在 preAction hook 里跑**

```ts
program.hook('preAction', async (thisCommand) => {
  await init(thisCommand)
})
```

Commander 的 preAction：
- **parse 完 command 之后**、**handler 跑之前**触发
- fast path 命令在 cli.tsx 里就处理了，根本没让 Commander 加载 → 不付 init 成本
- 只有需要完整环境的命令才进 preAction → 才付 init 成本

### 4.2 Trust Boundary — ch02 的安全核心

#### 4.2.1 为什么需要

**不是用户信 Claude Code，是 Claude Code 信环境**。

恶意 `.bashrc` 可以：
- 设置 `LD_PRELOAD` → 注入代码到每个子进程
- 设置 `NODE_OPTIONS` → 改 Node 行为
- 设置 `PATH` → 劫持 binary
- 等等

**对话弹窗让用户显式同意**：在当前这个可能是被别人配置过的目录里跑。

#### 4.2.2 10 个 trust-sensitive 操作

| 类别 | 操作 | 信任前 | 信任后 |
|---|---|---|---|
| 网络 | TLS 配置 | OK | OK |
| UI | 主题偏好 | OK | OK |
| 遥测 | opt-out 设置 | OK | OK |
| 环境变量 | PATH / LD_PRELOAD / NODE_OPTIONS | 拒绝 | OK |
| VCS | git 命令执行 | 拒绝 | OK |
| 文件 | 读 `.claude/` 之外的配置 | 拒绝 | OK |
| ... | ... | ... | ... |

**模式**：
- 信任前只能做**只读本地、不可注入副作用**的操作
- 信任后才能读**可能来自攻击者**的环境变量

#### 4.2.3 弹窗流程

```mermaid
flowchart TB
    A[init 进入] --> B[做 safe 操作<br/>TLS / 主题 / telemetry]
    B --> C[信任弹窗]
    C -->|拒绝| D[退出 1]
    C -->|同意| E[做危险操作<br/>读 env / 跑 git]
    E --> F[init 返回 config]
```

### 4.3 Web 开发者类比

- memoize init 就像 React 的 `useMemo` 跨多个 effect 复用——确保配置一致
- preAction hook 就像 Express 的 `app.use((req, res, next) => { parseUser(req); next() })`
- Trust boundary 就像 OAuth 流程的"授权页"——用户显式同意才发 token

---

## 5. Phase 3 — Setup（setup.ts）

### 5.1 核心工作

**并行**注册所有能力：

```ts
const [commands, agents, hookSnapshot, plugins] = await Promise.all([
  loadCommands(),
  loadAgents(),
  snapshotHooks(),      // ← 注意：snapshot，不是动态读
  loadPlugins(),
])
```

### 5.2 Hook Snapshot — 另一个安全核心

```ts
async function snapshotHooks() {
  const config = readHookConfig()  // 从磁盘读一次
  return Object.freeze(structuredClone(config))  // 深拷贝 + 冻结
}
```

**为什么 frozen**：
- 防止 session 启动后**有人改磁盘上的 hook config**
- 之后所有权限决策都看这个 snapshot
- **篡改 hook 文件 → 没用**（snapshot 已经在内存里）

**安全场景**：
- 攻击者在你启动 Claude Code 之后改 `~/.claude/hooks.json` 想要加个恶意 hook？没用，session 早 freeze 了

### 5.3 状态转换

```mermaid
stateDiagram-v2
    [*] --> InitComplete
    InitComplete --> SetupRunning: 进入 setup
    SetupRunning --> SetupComplete: Promise.all resolve
    SetupComplete --> [*]: 所有能力已注册
```

进入 setup 前：知道配置
setup 之后：有所有能力
**所有 hook 已 wired，所有 tool 已 registered，系统准备好接受用户输入**

### 5.4 Web 开发者类比

- 就像 Express app 启动时 `app.use(...)` 注册所有 middleware
- 就像 webpack plugin 在 `compiler.hooks` 上挂回调
- Hook snapshot 就像 JWT：签名后不能改，改了签名就对不上

---

## 6. Phase 4 — Launch（replLauncher.ts）

### 6.1 7 条路径 → 1 个 query

```mermaid
flowchart TB
    R[REPL interactive] --> Q[query]
    P[print -p] --> Q
    K[SDK mode] --> Q
    S[resume] --> Q
    C[continue] --> Q
    I[pipe mode] --> Q
    H[headless] --> Q
    Q[query async generator]
```

7 条路径：
- interactive REPL（默认）
- print mode（`-p`）
- SDK mode
- resume（`--resume`）
- continue（`--continue`）
- pipe mode
- headless

**全部收敛到同一个 `query()` 函数**（ch01 的核心抽象）。

**差别只在 presentation**：
- REPL：mount React/Ink 组件树，进 event loop
- print：headless 跑完，stream 到 stdout，退出
- SDK：通过协议返回结果
- ... 等等

> **架构上可测试、可预测的核心**：
> 无论用户怎么调，核心行为一致

### 6.2 关键设计点

**Query loop 不关心调用方式**。这是 ch01 那个 "single source of truth" 的延伸——**连入口都不分叉**。

### 6.3 Web 开发者类比

- 像 GraphQL server 不管客户端是 web / mobile / CLI / script——schema 一样
- 就像 Redux 的 `dispatch`：所有 UI / 异步 / 调试都走同一个入口
- 这是"收敛"模式的好例子

---

## 7. 启动时间线 — 全章最值得抄的一张图

```
T+0      [cli] 进程进入
T+~5     [cli] argv 解析，发现无 fast path
T+5      [main] 动态 import main.js
T+5      [main] 顶层 fire mdmPromise / keychainPromise
T+5      [main] import 树开始评估 (cli→main→init→setup→launcher→query...)
T+~80    [I/O] mdmPromise resolve
T+~65    [I/O] keychainPromise resolve
T+~143   [main] import 树评估完
T+~146   [Commander] 解析 flags / subcommands
T+~160   [init] safe 操作 (TLS / 主题 / telemetry)
T+~160   [init] trust 弹窗（用户按 y）
T+~174   [init] 读 env，跑 git，等 I/O 结果
T+~195   [setup] Promise.all (commands/agents/hooks/plugins)
T+~200   [setup] hook config frozen
T+~215   [launcher] pick path = 'interactive-repl'
T+~240   [REPL] 第一次 paint，用户看到 prompt
```

**关键观察**：
- **138ms 浪费了吗？没有**——期间 I/O 在跑
- I/O 完成时间（~80ms / ~65ms）**短于** import 时间（138ms）→ 等到用时早就好了
- setup 是唯一主动用 `Promise.all` 的 phase
- **没有用任何 worker thread**——全是单线程 + 异步 I/O

### 性能预算

| Phase | 时间 | 干什么 |
|---|---|---|
| Fast-path check | ~5ms | argv 早退 |
| Module 评估 | ~138ms | import 树 + 并行 I/O |
| Commander parse | ~3ms | flags / subcommand |
| init | ~14ms | 配置 + trust |
| setup | ~35ms | 并行注册 |
| Launch + 第一次 render | ~25ms | mount React / 第一次 paint |
| **总计** | **~240ms** | **300ms 预算下还有 60ms 余量** |

---

## 8. Migration System — 顺手提一笔的设计

启动期间还跑一个 subsystem：**schema 迁移**。

```ts
const MIGRATIONS = [
  { version: 1, up: () => { /* 把 X 格式转成 Y */ } },
  { version: 2, up: () => { /* 加新字段 */ } },
  // ...
]

function runMigrations() {
  const current = readCurrentVersion()
  const pending = MIGRATIONS.filter(m => m.version > current)
  for (const m of pending) {
    try {
      m.up()
      writeCurrentVersion(m.version)
    } catch (e) {
      log(e)
      // 失败不阻塞：availability > strict consistency
    }
  }
}
```

**关键设计**：
- 每个 migration 是个 `function` + 版本号
- **idempotent**：跑两次结果一样
- **fast**：操作小文件，不是数据库
- **fail-soft**：失败 log + 继续，**本地配置的可用性 > 一致性**

---

## 9. 5 个 Apply This 模式

### 模式 1：Overlap I/O with initialization

**一句话**：在 module 顶层 fire 慢操作（subprocess / 凭证 / 网络），await 留到用时。

```ts
// 顶层立刻 fire
const promise = startSlowThing()

// 用时再 await（通常已经 resolve）
async function useIt() {
  await promise
  // ...
}
```

**解决什么**：import 树评估时 CPU 忙，I/O 不忙。让它们并行。

**陷阱**：
- 顶层不要 await 慢操作（那就把时间拉直了）
- 不要 fire 一堆不用的——会拖垮低内存机器
- ESLint 规则要专门放开

### 模式 2：Narrow scope as early as possible

**一句话**：能用 fast path 解决的，就别进完整流程。

**关键信号**：
- argv 内容（用户意图）
- 配置文件存在与否
- 环境变量值

**做法**：在最早的"决定点"做最窄的判定。

**反例**：每个 phase 都做一次"我该不该跑这个"的判断 → 浪费。

**正例**：cli.tsx 一次定 → main.tsx 不再做 fast path 判断。

### 模式 3：Establish trust boundaries explicitly

**一句话**：如果应用从"不受控环境"读数据，画清"安全可读"vs"必须同意"的界线。

**适用场景**：
- 读 env 变量
- 读 `.env` 文件
- 读 git config
- 读外部 `.bashrc` / `.zshrc` 影响的东西

**做法**：
- 信任前只能做只读 + 不可注入副作用的操作
- 弹窗让用户显式同意
- 同意后才能做危险操作

**ch02 的判断标准**：能不能被攻击者通过环境控制？能 → 必须 trust 后做。

### 模式 4：Memoize your init function

**一句话**：init 做成幂等，多次调用结果一致。

```ts
let memoized = null
export function init() {
  return memoized ??= doInit()
}
```

**解决什么**：多个 entry point 都可能触发 init 时的 race / 不一致。

**适用**：
- 配置文件加载
- DB 连接
- Feature flag 解析
- 任何"全局一次性"的操作

**陷阱**：
- memoized state 要在测试时可重置
- 如果 init 可能失败，要考虑"失败后还能不能重试"

### 模式 5：Capture early input before yielding

**一句话**：事件驱动系统里，初始化期间的输入可能丢失。要在 yield 前先抓住。

**ch02 场景**：
```bash
claude "fix the bug"
```
- argv 里有 prompt
- 如果 init 慢，可能在初始化过程中用户又输入了
- 要在 init 一开始就读 argv，把 prompt 抓住，初始化完再注入

**解决什么**：
- "claude 'fix the bug'" 不会因为 init 慢就丢 prompt
- 类似浏览器里"页面还没加载完，先把 URL 存住"

**通用模式**：输入缓冲区 + 初始化完成后 flush。

---

## 10. 5 个高密度 takeaway

1. **5 个文件 = 5 个 phase = 5 次缩范围**。每个 phase 砍掉下一步不需要的工作。
2. **Module 顶层 fire promise**——把"CPU 忙 / I/O 闲"变成"并行"。整个 ch02 性能的核心技巧。
3. **Trust boundary 是 ch02 唯一安全关卡**。10 个 trust-sensitive 操作，弹窗前只做 safe 的。
4. **Init memoize + hook snapshot**——消除"双重 init"和"hook 文件被改"两类 bug。
5. **7 条入口 → 1 个 query**。所有表现层（REPL / print / SDK / resume ...）都是同一个 generator loop 的不同壳。

---

## 11. 批判性阅读提示

ch02 的几个数字（240ms、5ms、138ms、80ms ...）是**相对结构**而非绝对 benchmark：

| 风险 | 说明 |
|---|---|
| 数字是 snapshot 时点 | 实际可能 ±50ms |
| 冷启动更慢 | OS cache 空时 module 评估能到 200ms+ |
| 不同机器不同 | 慢机器可能直接破 300ms 预算 |
| 5 phase 顺序是设计选择 | 别的系统可能选择不同粒度 |

**可信度高的部分**：
- 5 phase 拆分逻辑（**高**）
- 4 个性能技巧（**高**）
- Trust boundary 的必要性（**高**）
- 7 paths → 1 query 的收敛设计（**高**）

**可信度中**：
- 具体耗时数字（**中**）
- "10 个 trust-sensitive 操作"的清单（**中**——可能不完整）
- Hook snapshot 是不是 `Object.freeze`（**中**——具体 API 可能有差异）

---

## 12. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch02 的关系 |
|---|---|---|
| ch03 | State — 两层架构 | 展开 ch01 的 State 抽象 |
| ch04 | API Layer | 展开 ch01 的"和 Claude 通信"层 |
| ch05 | Agent Loop 内部 | 展开 ch01 的 Query Loop 抽象 |
| ch06 | Tool 系统 | 展开 ch01 的 Tool System 抽象 |
| ch07 | 并发工具执行 | 展开 ch01 的"工具自描述并发" |

---

## 13. 一句话总结

> **Claude Code 用 5 个文件、4 个并行技巧、1 个 trust boundary、1 个 memoized init，在 300ms 内把 ~2000 个文件的 TS 单体跑起来。整个启动是一个持续缩范围的漏斗。**

继续 ch03？
