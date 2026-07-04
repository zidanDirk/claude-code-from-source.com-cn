# Ch 3 精读笔记 — State 的两层架构

> 源：https://claude-code-from-source.com/ch03-state/
> Part 1: Foundations — 紧接 ch02 启动后「环境已配置」的状态；这一章回答「状态到底住哪、为什么住那」

---

## TL;DR — 30 秒看完这一章

ch03 解决一个核心问题：Claude Code 既有**进程级基础设施状态**（session ID、cost、telemetry、cache 优化），又有**UI 级响应式状态**（消息历史、输入模式、tool 审批）。**两者访问模式完全不同**。

解决方式：**两层架构**。
- **Tier 1 — Bootstrap State**：进程单例，~80 字段，可变，**任何时候能读，React 还没 mount 就能用**
- **Tier 2 — AppState**：响应式 store，34 行自研，~150 字段，**只通过 updater 函数改，React 订阅**

中间用 **`onChangeAppState` 集中式副作用**衔接。

读完这一章你会拿到 5 个东西：
1. **为什么必须是两层**（不是一层 global store）
2. **5 个 sticky latches**（最有技术含量的设计）
3. **34 行手写 Zustand** 的实现哲学
4. **两层衔接的 5 步数据流**（`/model` 命令走一遍）
5. **5 个可抄的 state 设计模式**（Apply This）

---

## 1. 为什么不能一个 store 解决所有

**反例**：把所有状态塞进一个 React-aware store。

**会出什么乱子**：
- cost tracker 更新一次 → React 整个组件树 reconcile 一次 → 性能崩塌
- 基础设施模块（bootstrap、context builder、telemetry）**在 React mount 之前就要跑**
- 它们**不能 import React**——会形成循环依赖，破坏 ch02 讲的 bootstrap 顺序
- 单一 store 必须选一个依赖方向，**导致一半模块不能 import 它**

**Claude Code 的选择**：

```mermaid
flowchart TB
    subgraph T1["Tier 1: Bootstrap State<br/>（基础设施层）"]
        B1[session ID]
        B2[cost 累计]
        B3[telemetry]
        B4[model override]
        B5[5 个 sticky latches]
    end
    subgraph T2["Tier 2: AppState<br/>（UI 层）"]
        A1[message history]
        A2[input mode]
        A3[permission queue]
        A4[settings UI]
    end
    subgraph bridge["Bridge"]
        O[onChangeAppState 集中式副作用]
    end
    T1 -->|启动时初始化| T2
    T2 -->|用户操作后同步| O
    O -->|回写| T1
```

**Web 开发者类比**：
- Tier 1 = Node.js 进程级 config（`globalThis.__CONFIG__`）
- Tier 2 = React 的 `useState` 池
- Bridge = `useEffect` 同步副作用到外部系统

---

## 2. Tier 1：Bootstrap State — 进程单例

### 2.1 为什么必须是「可变单例」

```ts
const STATE: State = getInitialState()
```

**注释原文**（书里引用了）：
> 「AND ESPECIALLY HERE. DO NOT ADD MORE STATE HERE - BE JUDICIOUS WITH GLOBAL STATE」
> 翻译：「**就是这里别加新字段了**。对全局 state 保持克制。」
> ——听起来像被烫过几次的工程师写的。

**为什么必须单例、可变**：

| 原因 | 解释 |
|---|---|
| 启动期就要可用 | React 没 mount、store 没建、plugin 没加载——**只有 module-scope init 能保证** |
| 数据本质是进程级 | session ID、cost 累加器、cache 状态——**没有"上一次"可 diff** |
| 必须是 DAG 叶节点 | 它的依赖图里**不能 import 任何东西**（除了工具类型和 `node:crypto`） |

**Web 开发者类比**：
- 类似 NestJS 的 `ConfigService` 早期版本——单例、惰性初始化、所有模块共享
- 类似 Spring 的 `ApplicationContext`——一个进程一个
- 类似 Prisma 的 `PrismaClient`——`new` 一次全局共享

### 2.2 ~80 个字段长啥样

| 分类 | 例子 | 备注 |
|---|---|---|
| **身份和路径** | `originalCwd`, `projectRoot`, `cwd`, `sessionId`, `parentSessionId` | `originalCwd` 用 `realpathSync` 解析 + NFC 规范化，**永不变化** |
| **cost 和指标** | `totalCostUSD`, `totalAPIDuration`, `totalLinesAdded`, `totalLinesRemoved` | 单调累加，退出时落盘 |
| **telemetry** | `meter`, `sessionCounter`, `costCounter`, `tokenCounter` | OpenTelemetry 句柄，nullable（telemetry 没起就是 null） |
| **模型配置** | `mainLoopModelOverride`, `initialMainLoopModel` | mid-session 改 model 会写 override |
| **session flags** | `isInteractive`, `kairosActive`, `sessionTrustAccepted`, `hasExitedPlanMode` | 整个 session 有效的布尔门控 |
| **cache 优化** | `promptCache1hAllowlist`, `promptCache1hEligible`, `systemPromptSectionCache`, `cachedClaudeMdContent` | **存在的唯一目的：防止 prompt cache 被打 bust** |

### 2.3 Getter/Setter 模式 — ~100 个函数

```ts
// 伪代码：体现模式
export function getProjectRoot(): string {
  return STATE.projectRoot
}

export function setProjectRoot(dir: string): void {
  STATE.projectRoot = dir.normalize('NFC')  // 每个路径 setter 都做 NFC 规范化
}
```

**STATE 本身从不被 export**。所有访问走 ~100 个 getter/setter 函数。

**为什么值得**：
- **封装**：谁能写什么一目了然
- **NFC 规范化**：在 macOS 上防止 Unicode 不匹配导致的诡异 bug
- **类型收窄**：setter 能强制类型检查
- **bootstrap 隔离**：所有访问都走"这个文件"——如果谁想绕过，import 不到

**代价**：80 字段对应 ~100 函数。**啰嗦**。但是——
> 「在一个**走错一个 mutation 就能 bust 50,000 token prompt cache**的 codebase 里，啰嗦是值得的。」

### 2.4 Signal 模式 — 极简 pub/sub

```ts
// bootstrap 不能 import listeners（DAG 叶节点）
// 用一个极简 pub/sub 原语：createSignal
const sessionSwitched = createSignal()

// 唯一消费者：concurrentSessions.ts
onSessionSwitch = sessionSwitched.subscribe
```

**设计哲学**：bootstrap 模块**不能**知道谁在监听它的事件——它必须是叶子。**信号让"通知订阅者"这件事解耦**——bootstrap 只 emit，谁 listen 是别人自己的事。

**Web 开发者类比**：
- 类似 Node 的 `EventEmitter` 但更轻
- 类似 Solid.js 的 `createSignal`——但没有 reactive 系统
- 类似浏览器 `CustomEvent` 但不带 DOM 依赖

### 2.5 5 个 Sticky Latches — 全章最有技术含量的一节

> **5 个布尔 latch 共享一个模式：一旦某 feature 在 session 内被首次激活，对应 flag 在剩余 session 内**永远**保持 `true`。**

**存在的唯一原因：prompt cache 保留**。

#### 2.5.1 背景：cache key 里有什么

Claude API 支持服务端 prompt caching。**连续请求共享相同 system prompt prefix** → 服务端复用 cache。

**但 cache key 包含 HTTP headers + request body 字段**。这意味着：
- request N 有个 beta header，request N+1 没有 → **cache 被 bust**
- 即使 prompt 内容完全一样

> 对一个 50,000+ token 的 system prompt，cache miss 是真金白银的浪费。

#### 2.5.2 5 个 latch 速查

| Latch | 防止的 cache bust |
|---|---|
| `afkModeHeaderLatched` | Shift+Tab auto mode 切换会翻转 AFK beta header 的开关 |
| `fastModeHeaderLatched` | Fast mode 冷却进出会翻转 fast mode header |
| `cacheEditingHeaderLatched` | 远端 feature flag 变化 bust 所有活跃用户的 cache |
| `thinkingClearLatched` | 在确认 cache miss（>1h idle）后触发；防止重新启用 thinking block 撕碎刚暖好的 cache |
| `pendingPostCompaction` | 一次性 telemetry 标记：区分"compaction 引起的 cache miss"和"TTL 过期引起的 miss" |

#### 2.5.3 三态类型：`boolean | null`

```ts
type Latch = boolean | null  // null = "未评估", true = "已锁住", false = "不可能"
```

**state machine**：

```mermaid
stateDiagram-v2
    [*] --> null: 启动
    null --> true: 首次激活
    true --> true: 后续操作
    null --> false: 从未激活
    false --> false: 一直不激活
    
    note right of true: 一旦 true<br/>永远 true<br/>永不回到 null/false
    note right of false: 整个 session<br/>都不会激活
```

**实现模式**：

```ts
function shouldSendBetaHeader(featureCurrentlyActive: boolean): boolean {
  const latched = getAfkModeHeaderLatched()
  if (latched === true) return true       // 已锁住 → 永远发
  if (featureCurrentlyActive) {
    setAfkModeHeaderLatched(true)         // 首次激活 → 锁住
    return true
  }
  return false                            // 从未激活 → 不发
}
```

**为什么不直接永远发所有 beta headers**：
- headers 是 cache key 的一部分
- 发个服务端不认识的 header → 进不同的 cache namespace
- latch 保证**只在真需要时进入一个 cache namespace，然后待在里面**

**Web 开发者类比**：
- 类似 `featureFlagOnce()`——一次性 feature flag，开了就不关
- 类似 AB 测试的「sticky bucket」——一旦进 A 组，整个 session 都 A
- 类似赌博机的「第一次下注决定后续奖励档位」
- **更准确地说**：类似 React 的 `useRef` 存「首次渲染时的 props」，避免后续 props 变化导致 re-init

**这条最值钱的反直觉点**：**在缓存系统里，「永远开着」比「智能开关」更安全**。智能开关可能引入不一致，永远开着至多是浪费一点 cache 命名空间，但不会 bust cache。

---

## 3. Tier 2：AppState — 34 行手写 Zustand

### 3.1 完整实现 30 行

```ts
function makeStore(initial, onTransition) {
  let current = initial
  const subs = new Set()
  return {
    read: () => current,
    update: (fn) => {
      const next = fn(current)
      if (Object.is(next, current)) return    // 相等则不通知
      const prev = current
      current = next
      onTransition?.(prev, next)              // onChange 先于 listeners
      subs.forEach(cb => cb(next, prev))
    },
    subscribe: (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
  }
}
```

**对比 Zustand**：「这就是 Zustand，但不要那个库」。

### 3.2 5 个关键设计决策

| 决策 | 做法 | 解决什么 |
|---|---|---|
| **Updater 函数模式** | `setState(prev => next)`，没有 `setState(newValue)` | 消除并发 mutation 的 stale state bug |
| **`Object.is` 平等检查** | updater 返回相同引用 → mutation 是 no-op | 防止无意义 re-render |
| **`onChange` 先于 listeners** | 同步触发，且在通知订阅者前 | 副作用必须在 UI re-render 前完成 |
| **没有 middleware/devtools** | 34 行自带 | 完整控制语义，可读 |
| **没有 time-travel** | 故意省 | 实际项目里没人用 |

> 「当你的 store 只需要 3 个操作（get / set / subscribe）+ 1 个 equality check + 1 个 onChange 钩子，**34 行自研比引一个库更好**。你掌控精确语义。30 秒读完整个实现。」

### 3.3 AppState Type — ~452 行

```ts
export type AppState = DeepImmutable<{
  settings: SettingsJson
  verbose: boolean
  // ... ~150 more fields
}> & {
  tasks: { [taskId: string]: TaskState }     // 含 abort controller
  agentNameRegistry: Map<string, AgentId>    // 故意可变
}
```

**关键设计**：
- **多数字段**：`DeepImmutable<>` 包起来——深度不可变
- **例外字段**：含函数、Map、可变 ref 的字段，**用 intersection type 手术式排除**

**为什么不全 immutable**：运行时语义需要可变的（如 abort controller、Map），**类型系统不该和 runtime 对抗**。

### 3.4 React 集成

```ts
export function useAppState<T>(selector: (state: AppState) => T): T {
  const store = useContext(AppStoreContext)
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
  )
}
```

**关键约束**：selector 必须返回**已存在的子对象引用**——**不能是 fresh constructed object**。

```ts
// 错：每次 render 都 new 一个对象 → Object.is false → 每次 re-render
useAppState(s => ({ a: s.a, b: s.b }))

// 对：返回已有引用
const a = useAppState(s => s.a)
const b = useAppState(s => s.b)
```

**Web 开发者类比**：和 Zustand 用户踩的坑一样——**selector 作者必须懂引用等价**。

---

## 4. 两层之间怎么对话

### 4.1 数据流图

```mermaid
flowchart LR
    subgraph 启动期
        B["Bootstrap STATE<br/>(getDefaultAppState)"] -->|读 settings/feature flag/model| A["AppState 初始值"]
    end
    subgraph 运行时
        U[用户操作 /model X] -->|setState updater| A2[AppState]
        A2 -->|onChange 触发| O[onChangeAppState]
        O -->|setMainLoopModelOverride| B2[Bootstrap STATE]
        O -->|updateSettingsForSource| D[磁盘 settings.json]
        A2 -->|notify| R[React 组件 re-render]
    end
    subgraph 之后
        API[下次 API call] -->|getMainLoopModelOverride| B2
    end
```

### 4.2 具体例子：`/model claude-sonnet-4`

**5 步走**：

```mermaid
sequenceDiagram
    participant U as User
    participant C as Command Handler
    participant S as AppState Store
    participant O as onChangeAppState
    participant B as Bootstrap STATE
    participant D as Disk
    participant R as React
    participant API as API Client

    U->>C: /model claude-sonnet-4
    C->>S: setState(prev => ({...prev, mainLoopModel: 'claude-sonnet-4'}))
    S->>S: Object.is 检查 (变化了)
    S->>O: onChange(prev, next) 同步触发
    O->>B: setMainLoopModelOverride('claude-sonnet-4')
    O->>D: updateSettingsForSource(...)
    S->>R: notify all subscribers
    R->>U: UI 显示新 model 名
    
    Note over B: 几秒后
    API->>B: getMainLoopModelOverride()
    B-->>API: 'claude-sonnet-4'
```

**关键观察**：
- 步骤 1-4 **同步**完成
- 步骤 5（API call）**可能几秒后才发生**
- API client **从 bootstrap 读**（步骤 3 更新过的），**不从 AppState 读**
- 这就是**两层交接**：AppState 是用户选择的真理源，Bootstrap STATE 是 API client 用的真理源

### 4.3 DAG 强制 — ESLint 规则

> bootstrap depends on nothing → AppState depends on bootstrap → React depends on AppState

**这个依赖方向是 sound architecture 的核心**。

**怎么保证**：**ESLint 自定义规则**禁止 `bootstrap/state.ts` import 它不该 import 的模块。

**Web 开发者类比**：
- 类似 `dependency-cruiser` 的 `forbidden` 规则
- 类似 nx 的 module boundary
- 类似 ArchUnit（Java）那种架构 lint

---

## 5. 集中式副作用：`onChangeAppState`

> 「**当多个代码路径能改同一个 state，不要把通知散落在 mutation 站点。**hook store 的 onChange，从 diff 里检测。**覆盖是结构性的，不是手动的。**」

### 5.1 真实的故事：permission mode sync 烂过 6/8

**8 个改 permission mode 的代码路径**：
1. UI 切换 ✓
2. Shift+Tab 循环
3. Dialog 选项
4. Slash 命令
5. Rewind
6. Bridge callback
7. ...
8. ...

**其中只有 2 个通知了远端 session (CCR)**。其他 6 个静默改了 AppState，CCR 完全不知道。**外部 metadata 漂了**。

**修法**：停止散落通知——在 `onChange` 里集中检查。

```ts
onChangeAppState((prev, next) => {
  if (prev.permissionMode !== next.permissionMode) {
    notifyCCR(next.permissionMode)  // 覆盖全部 8 个 mutation 路径
  }
})
```

**8 个 mutation 站点**改 0 处。修复是结构性的。

### 5.2 4 类副作用汇总

| 副作用 | 触发条件 | 目的 |
|---|---|---|
| **Permission mode 同步** | `permissionMode` 字段变化 | 让 CCR 远端知道当前 mode |
| **Model 同步** | `mainLoopModel` 变化 | bootstrap STATE 跟 UI 渲染一致 |
| **Settings 变更** | 任何 settings 字段变化 | 清凭证缓存 + 重应用 env vars |
| **持久化** | `verbose` / `expanded` 等变化 | 写到 global config |

**模式本质**：Observer pattern 应用到「state diff 粒度」而不是「individual event 粒度」。**比散落事件好——副作用数量增长比 mutation 站点慢得多**。

---

## 6. Context Building — 一个 circular dep 的真实修复

**3 个 memoize 的 async 函数**（在 `context.ts`）：
- `getGitStatus`
- `getUserContext`（CLAUDE.md 加载）
- `...` 第三个（节里没列名）

### 6.1 getGitStatus — 5 个 git 命令并行

```ts
const [branch, defaultBranch, log, status, ...] = await Promise.all([
  git('rev-parse --abbrev-ref HEAD'),
  git('config init.defaultBranch'),
  git('log --oneline -10'),
  git('status --porcelain'),
  // ...
])
```

**`--no-optional-locks` flag**：防止 git 取写锁（其他终端在跑 git 操作时不打架）。

### 6.2 getUserContext — 破一个 circular dep

**问题链**：
- auto-mode classifier 需要 CLAUDE.md 内容
- CLAUDE.md 加载要走文件系统
- 文件系统要查权限
- 查权限要调 classifier

→ **循环依赖**。

**修法**：把 CLAUDE.md 内容**缓存到 bootstrap STATE**（DAG 叶子），打破循环。

```mermaid
flowchart LR
    C[Classifier] -->|读| S[Bootstrap STATE<br/>cachedClaudeMdContent]
    FS[Filesystem 加载 CLAUDE.md] -->|写| S
    P[Permission 检查] -->|用| C
```

→ Filesystem 一次写、Classifier 多次读，**bootstrap STATE 是共享黑板**。

### 6.3 为什么用 lodash `memoize` 不用 TTL cache

> 「如果 git status 每 5 分钟重算，**变化会 bust 服务端 prompt cache**。system prompt 还会告诉模型：『这是会话开始时的 git status，注意这是时间快照。』」

**Web 开发者类比**：
- React Query / SWR 的 `staleTime: Infinity`——开了就当永久
- 类似 `reselect` 的 memoization——input 引用不变就不重算

**这条原则**：「compute once, cache forever」比「smart TTL」安全——只要数据本身是 session-snapshot（不该频繁变）。

---

## 7. Cost Tracking — 跨进程重启的 state

### 7.1 持久化机制

```ts
// 每次 API 响应
addToTotalSessionCost(response) {
  // 1. 累加按 model 的 usage
  // 2. 更新 bootstrap STATE
  // 3. 上报 OpenTelemetry
  // 4. 递归处理 advisor tool usage（响应里嵌套的子模型调用）
}

// 退出时
process.on('exit', () => {
  saveCostsToProjectConfig()  // sessionId + cost 一起存
})

// 恢复时（--resume）
restoreCostsFromProjectConfig(currentSessionId) {
  if (persistedSessionId !== currentSessionId) return  // guard
  // 累加回来
}
```

**session ID 作为 guard**：恢复的必须是同一个 session，否则不算数（防止跨 session 串号）。

### 7.2 直方图 — Algorithm R

**为什么不用简单平均**：
- 平均 690ms 的两次会话
- A: 95% 调用 200ms，5% 调用 10 秒
- B: 全部 690ms
- 平均一样，**用户体感天差地别**

**修法**：**reservoir sampling (Algorithm R) + 1024 槽**。固定内存拿到真实分布。

**指标**：p50 / p95 / p99 百分位——**比平均有信息量**。

**Web 开发者类比**：
- Sentry 用 reservoir sampling 收集错误
- Prometheus 的 histogram_quantile
- Datadog 的 p95/p99 指标默认走直方图

---

## 8. Apply This — 5 个可抄的 state 设计模式

### 模式 1：Separate State by Access Pattern, Not by Domain

**一句话**：**访问模式决定放在哪层**，不是业务领域。

**反例**（按领域分）：
```ts
// "session 相关的都放一起"
class SessionState {
  sessionId: string         // 该在 Tier 1
  messageHistory: Message[] // 该在 Tier 2
  permissionMode: string    // 该在 Tier 2
}
```

**正例**（按访问模式分）：
```ts
// Tier 1：进程级 + 启动前就要用 + 不需要 re-render
bootstrap: { sessionId, modelOverride, cost }

// Tier 2：UI 级 + 变化要 re-render + 有订阅者
appState: { messageHistory, permissionMode, settings }
```

**问自己 3 个问题决定放哪**：
1. **要不要在 React mount 之前可读？** → Tier 1
2. **改它要不要触发 re-render？** → Tier 2
3. **有没有订阅者关心它的变化？** → Tier 2

---

### 模式 2：The Sticky Latch Pattern

**一句话**：和 cache 系统打交道时，**feature toggle 永远只能"开"，不能"关"**。

**实现**：
```ts
type Latch = boolean | null  // null = 未评估, true = 锁住, false = 不会激活

function shouldDoExpensiveThing(currentlyNeeded: boolean): boolean {
  const latched = getLatch()
  if (latched === true) return true  // 已锁 → 永远做
  if (currentlyNeeded) {
    setLatch(true)                   // 首次需要 → 锁
    return true
  }
  return false                       // 从未需要 → 不做
}
```

**适用场景**：
- 服务端 cache（prompt cache、CDN、query cache）
- AB 测试（"用户一旦进 A 组就永远 A"）
- 渐进式 rollout（"用户一旦开了新功能就永远开"）
- 协议版本（"一旦发 v2 header 就永远发"）

**三态类型的妙处**：
- `null` = "我们还没决定"
- `true` = "已决定 + 锁住"
- `false` = "决定不激活"

**自我文档化**：看类型就知道「这是个 latch，不是个普通布尔」。

---

### 模式 3：Centralize Side Effects on State Diffs

**一句话**：**多个 mutation 路径改同一个 state 时，副作用 hook 在 store 的 onChange 上**，不在每个 mutation 站点。

**反例**（散落通知）：

```ts
// 8 个 mutation 站点，每个都要记得通知
function setModelFromUI() {
  store.setState({ model: 'X' })
  notifyRemote()           // 站点 1
}
function setModelFromSlash() {
  store.setState({ model: 'X' })
  notifyRemote()           // 站点 2
}
// ... 6 个站点都忘了一个
```

**正例**（集中 diff）：

```ts
onChangeAppState((prev, next) => {
  if (prev.model !== next.model) {
    notifyRemote(next.model)  // 覆盖所有 8 个站点
  }
})
```

**Web 开发者类比**：
- 类似 Redux 的 middleware（Redux thunk / saga 集中副作用）
- 类似 MobX 的 `reaction`（自动追踪哪些字段变了）
- 类似 GraphQL 的 resolver middleware

**为什么不直接用事件总线**：
- 事件总线 = "散落 emit + 散落 listen"
- 集中 diff = "一个 emit 入口（store 更新） + 集中 listen"
- **覆盖是结构性的：mutation 站点不需要知道有副作用存在**

---

### 模式 4：Prefer 34 Lines You Own Over a Library You Do Not

**一句话**：**当需求恰好是 3 操作 + 1 equality + 1 change callback，34 行自研比引一个库更好**。

**什么时候自研**：
- [ ] 你的需求**真的**只是 get / set / subscribe
- [ ] 没有 time-travel / devtools / middleware 需求
- [ ] 你需要**精确控制**语义（Object.is、onChange 顺序等）
- [ ] 整个实现能在 30 秒内读完

**什么时候引库**（Zustand / Redux / Jotai）：
- [ ] 需要 devtools 支持
- [ ] 需要 middleware 生态（persistence、immer、devtools）
- [ ] 团队大、怕一致性失控
- [ ] 状态图复杂到 34 行撑不住

**实际项目里**：80% 的"小项目" state 需求是前者。**别因为怕而引 Redux**。

---

### 模式 5：Use Process Exit as a Persistence Boundary

**一句话**：**非事务性诊断数据可以靠 process exit handler 落盘**，不要每次变化都写。

```ts
// 退出时落盘（即使 SIGKILL 丢一点数据也无所谓）
process.on('exit', () => {
  saveCostsToProjectConfig({
    sessionId: STATE.sessionId,
    totalCostUSD: STATE.totalCostUSD,
    // ...
  })
})
```

**什么时候用这个**：
- [ ] 数据是**诊断性**的（cost、metrics、telemetry）
- [ ] **不是事务性**的（不是订单、不是支付）
- [ ] 高频变（每 session 几百次 counter increment）—— 每次写太贵
- [ ] 丢一点数据可接受

**什么时候不用**：
- [ ] 用户输入（必须立即持久化）
- [ ] 支付/订单状态（必须强一致）
- [ ] 任何"丢了用户会骂"的数据

**Web 开发者类比**：
- `navigator.sendBeacon()` —— 页面 unload 时异步发，不阻塞关闭
- 后台 worker 的 `visibilitychange` listener
- Node 的 `process.on('exit')` —— 退出前的最后机会

---

## 9. 两层架构对比速查表

| 维度 | Bootstrap State | AppState |
|---|---|---|
| **位置** | Module-scope 单例 | React context |
| **可变性** | 通过 setter 可变 | 通过 updater 函数产生新快照 |
| **订阅者** | Signal（pub/sub）指定事件 | `useSyncExternalStore` 全订阅 |
| **可用时机** | Import 时（React mount 前） | Provider mount 后 |
| **持久化** | Process exit handlers | 通过 onChange 落盘 |
| **Equality** | N/A（imperative 读） | `Object.is` 引用检查 |
| **依赖** | DAG 叶（不 import 任何东西） | 从 codebase 各处 import types |
| **测试重置** | `resetStateForTests()` | 新建 store 实例 |
| **主要消费者** | API client、cost tracker、context builder | React 组件、副作用 |

---

## 10. 如果只能记 5 件事

1. **两层架构由访问模式决定**——启动前要可读 + 不可变订阅 → Tier 1；变化触发 re-render + 有订阅者 → Tier 2
2. **5 个 sticky latches 是 cache 保留的命脉**——一旦激活，永不关闭；三态 `boolean | null` 自我文档化
3. **AppState 34 行**——get/set/subscribe + Object.is + onChange；**别因为怕而引库**
4. **onChangeAppState 集中副作用**——8 个 mutation 路径改 0 处，结构覆盖
5. **DAG 方向**——bootstrap → AppState → React，**ESLint 强制**

---

## 11. 批判性阅读提示

| 风险 | 例子 | 怎么办 |
|---|---|---|
| 80 个字段名是 AI 反推的 | 实际命名可能略变 | 当架构读，不当 API 抄 |
| 5 个 latches 的具体名可能变 | 内部实现肯定迭代过 | latch 模式本身可信 |
| 34 行 store 真实实现细节未必如此 | 简化伪代码 | 模式可信，字面代码当示意 |
| cost tracking 的"1024 槽"是 AI 推断 | 实际可能 512 或 2048 | 量级可信，绝对值别当 benchmark |
| ESLint 规则细节没展开 | 实际语法可能更复杂 | 概念可信，规则实现要查实际代码 |

**高可信度**：
- 两层架构的必要性和设计
- sticky latch 模式（概念上）
- 集中副作用的"覆盖是结构性"原则
- "34 行 vs 库"的判断标准

**中可信度**：
- 具体字段名、函数签名
- 1024 这个具体数字
- 4 类副作用的完整列表

---

## 12. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch03 的关系 |
|---|---|---|
| ch04 | API Layer | 展开 ch03 提到的 `getMainLoopModelOverride()` 怎么用、getGitStatus 的 git 实际执行 |
| ch05 | Agent Loop | 展开 query() loop 怎么读 AppState 和 Bootstrap STATE |
| ch06 | Tools | 展开工具怎么读 permissionMode（AppState）做权限检查 |
| ch08 | Sub-agents | 展开 sub-agent 怎么 fork 独立的 AppState 子集 |

---

## 13. 一句话总结

> **State = 两层架构，Tier 1 进程单例给基础设施用、Tier 2 响应式给 UI 用；5 个 sticky latch 是 cache 保留的命脉，34 行手写 store 胜过一个引错的库，副作用集中在 onChange 一处覆盖所有 mutation 路径。**

继续 ch04（API Layer）？
