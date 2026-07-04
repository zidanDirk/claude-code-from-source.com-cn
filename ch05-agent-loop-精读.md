# Ch 5 精读笔记 — The Agent Loop

> 源：https://claude-code-from-source.com/ch05-agent-loop/
> Part 2: The Core Loop 开篇。**全书最核心的一章**——`query.ts`，1,730 行，**整个 Claude Code 唯一一处"调模型 + 执行工具 + 决定何时停"的地方**

---

## TL;DR — 30 秒看完这一章

如果你只读一章，读 ch05。其他 17 章都是 ch05 的 zoom-in 或 zoom-out。

ch05 讲一个 1,730 行的 `while(true)` 循环，里面塞了：
- **4 层 context 压缩**（轻 → 重）
- **5 类错误恢复的 escalation ladder**（每类都配 circuit breaker）
- **Withholding pattern**（可恢复错误先压住别让 SDK 看到）
- **10 个 Terminal reason + 7 个 Continue reason** 的状态机
- **6 个 Apply This 模式**（比别的章多 1 个）

读完这一章你会拿到：
1. **为什么必须用 async generator**（3 个理由 + 1 个隐藏好处）
2. **State 重构模式**（不可变 transition 在可变 loop 里）
3. **4 层 context 压缩顺序**（为什么 collapse 必须在 auto-compact 之前）
4. **Withholding pattern**（防 SDK consumer 提前断连）
5. **Death spiral guard**（4 个保险，防 "日烧 250K API call" 的噩梦）
6. **能抄的最小 agent loop 骨架**

---

## 1. 整章的核心断言

> 「There is exactly one code path that talks to the model, executes tools, manages context, recovers from errors, and decides when to stop. That code path is the `query()` function. The REPL calls it. The SDK calls it. Sub-agents call it. The headless runner calls it. **If you are using Claude Code, you are inside `query()`.**」

**作者原话**：
> 「Every `if` branch has a story. Every withheld error message represents a real bug where an SDK consumer disconnected mid-recovery. Every circuit breaker threshold was tuned against real sessions that burned thousands of API calls in infinite loops.」

→ **这文件的每个角落都踩过生产事故**。读它不是"学设计模式"，是"学别人烧过钱的地方"。

---

## 2. 为什么是 Async Generator

### 2.1 三个理由（按重要性排）

**① Backpressure（背压）—— 最关键**

```ts
// Event emitter：不管 consumer 准备好没都 fire
emitter.on('data', handler)  // 慢了就 buffer / drop

// Generator：consumer 不 pull 就不 yield
for await (const msg of agentLoop()) {  // 慢了就自动暂停
  await render(msg)
}
```

**Web 开发者类比**：
- EventEmitter = HTTP/1.1 推（无 flow control）
- Generator pull = HTTP/2 + backpressure = TCP receive window

**② Return value semantics（终止语义进类型）**

```ts
async function* agentLoop(): AsyncGenerator<Message | Event, TerminalReason>

// Terminal = discriminated union，10 种原因：
type TerminalReason =
  | { reason: 'completed' }
  | { reason: 'aborted_streaming' }
  | { reason: 'max_turns' }
  | { reason: 'token_budget' }
  | { reason: 'blocking_limit' }
  | { reason: 'image_error' }
  | { reason: 'model_error' }
  | { reason: 'aborted_tools' }
  | { reason: 'hook_stopped' }
  | { reason: 'stop_hook_prevented' }
  | { reason: 'prompt_too_long' }
```

→ **调用方不需要订阅"end"事件然后猜 payload 里有没有原因**。**for await 完了直接拿到 typed return**。

**③ Composability via `yield*`（透明转发）**

```ts
async function* query(params) {
  // 外层包装
  for await (const msg of queryLoop(params)) {
    yield msg
  }
  // 标记 consumed commands
}

async function* queryLoop(params) {
  // 内层真实 loop
  for await (const msg of handleStopHooks(params)) {
    yield msg
  }
}
```

→ **没有 callback hell、没有 promise 包 promise、没有事件转发样板**。

### 2.2 一个隐藏好处

**`function*` 是 lazy 的** —— 函数体在**第一次 `.next()` 调用前不执行**。

```ts
const gen = query(params)  // 这一行不跑 loop body
const first = await gen.next()  // 这一行才跑
```

**实际效果**：
- REPL 模式下，React rendering pipeline 已经搭好，第一行 loop 才跑
- `query()` 调用返回是 instant 的
- 重的初始化（config snapshot、memory prefetch、budget tracker）**只在 consumer 开始 pull 时发生**

### 2.3 代价

**async generator 不能 rewind 或 fork**。**但 agent loop 是 strictly forward-moving state machine**——根本不需要。

```mermaid
flowchart LR
    A[REPL] -->|pull| G[generator]
    B[SDK] -->|pull| G
    C[sub-agent] -->|pull| G
    D[headless runner] -->|pull| G
    G -->|yield Message / Event| A
    G -->|yield Message / Event| B
    G -->|yield Message / Event| C
    G -->|yield Message / Event| D
    G -->|return TerminalReason| X
```

**Web 开发者类比**：
- 类似 RxJS 的冷 observable —— 没人订阅就不跑
- 类似 React 的 `useState` —— 不在组件里用就不存在
- 类似 `Promise.then` 链 —— lazy resolution

---

## 3. 调用方提供什么（LoopParams）

```ts
type LoopParams = {
  messages: Message[]
  prompt: SystemPrompt
  permissionCheck: CanUseToolFn
  context: ToolUseContext
  source: QuerySource
  maxTurns?: number
  budget?: { total: number }
  deps?: LoopDeps  // 注入用于测试
}
```

| 字段 | 作用 | 关键细节 |
|---|---|---|
| `querySource` | 字符串判别 | `'repl_main_thread'` / `'sdk'` / `'agent:xyz'` / `'compact'` / `'session_memory'` |
| `taskBudget` | API-level task budget | 用 `output_config.task_budget`；区别于 `+500k` auto-continue feature |
| `budget.total` | 整 turn 的预算 | `remaining` 每轮根据 API 用量计算 |
| `deps` | 依赖注入 | 默认 `productionDeps()`，测试时塞 fake |
| `canUseTool` | 权限层 | 查 trust settings、hook decisions、当前 permission mode |

**`querySource: 'compact'` 的设计点**：
> compact agent 用 `querySource: 'compact'`，这样 **blocking limit guard 不会死锁**（compact agent 必须能跑才能把 token 数降下来）

→ **self-reference 的破除**：把"压缩"和"被压缩"区分开，**避免一个 guard 把压缩本身卡住**。

---

## 4. 两层 Entry Point

```mermaid
flowchart TB
    A[query 外层包装] -->|yield* 转发| B[queryLoop 真实 loop]
    B -->|yield* 转发| C[handleStopHooks]
    A -->|for await| D[Consumer]
    B -->|return Terminal| A
    A -->|return Terminal| D
    A -->|post: 标记 consumed commands| E[slash / 任务完成]
```

**关键设计**：
- **外层 `query()` 跟踪哪些 queued commands 在本 turn 被消费**
- 完成后标记 `completed`
- **如果 loop 抛了 / `gen.return()` 被调，completion 通知永远不 fire**
  - "A failed turn should not mark commands as successfully processed"
  - **意图是好的**：失败的 turn 不应该伪装成成功

**Web 开发者类比**：
- 类似 Redux saga 的 `takeLatest` + `cancel` —— 取消的副作用不 commit
- 类似 `AbortController` —— abort 后 fire-and-forget 的回调不该跑

---

## 5. State 对象 —— 10 个字段

> 「Ten fields. Each one earns its place.」

| 字段 | 为什么存在 |
|---|---|
| `messages` | 每轮增长的对话历史 |
| `toolUseContext` | 可变 context：tools / abort controller / agent state / options |
| `autoCompactTracking` | 压缩状态：turn counter / turn ID / consecutive failures / compacted flag |
| `maxOutputTokensRecoveryCount` | 多 turn 恢复尝试次数（max 3） |
| `hasAttemptedReactiveCompact` | 一次性 guard，防 reactive compact 死循环 |
| `maxOutputTokensOverride` | 升级到 64K 时设，清空后还原 |
| `pendingToolUseSummary` | 上一轮 Haiku summary 的 promise，流式期间 resolve |
| `stopHookActive` | 防止 blocking retry 重跑 stop hook |
| `turnCount` | 单调 counter，对比 `maxTurns` |
| `transition` | 上一轮为什么 continue —— 第一次迭代是 `undefined` |

**Web 开发者类比**：
- 类似 Redux 的 root state —— 整个 app 的 single state tree
- 类似 Redux-Saga 的 effect tracking —— 每个 field 是某个特定问题的"持续记忆"
- 类似数据库事务的 hold locks —— 一组 related counters

---

## 6. Immutable Transitions in a Mutable Loop（关键模式）

> **每个 `continue` 站点构造完整的 new `State` 对象**。**不是 `state.messages = newMessages`**。**不是 `state.turnCount++`**。**完整重建**。

```ts
const next: State = {
  messages: [...messagesForQuery, ...assistantMessages, ...toolResults],
  toolUseContext: toolUseContextWithQueryTracking,
  autoCompactTracking: tracking,
  turnCount: nextTurnCount,
  maxOutputTokensRecoveryCount: 0,
  hasAttemptedReactiveCompact: false,
  pendingToolUseSummary: nextPendingToolUseSummary,
  maxOutputTokensOverride: undefined,
  stopHookActive,
  transition: { reason: 'next_turn' },
}
state = next
```

### 6.1 为什么这么"啰嗦"是 feature

> 「The verbosity is the feature.」

**反例**（局部 mutate）：

```ts
// 差：transition 信息丢失
state.messages.push(...toolResults)
state.turnCount++
// ... 200 行后，没人记得 turnCount 是哪个 transition 涨的
```

**正例**（完整重建）：

```ts
// 对：每个 continue 站点自带 self-documentation
const next: State = {
  ...state,
  messages: [...],
  turnCount: state.turnCount + 1,
  transition: { reason: 'reactive_compact_retry' },
}
```

**收益**：
1. **任何 `continue` 站点都自带文档** —— 看一眼就知道哪些字段变了
2. **`transition` field 编码"为什么 continue"** —— 测试断言这个字段就能验证 recovery path 走对了
3. **不可变** + **reconstruction** 防止 partial update bug

### 6.2 一个细节：transition 是状态机

`transition` 字段是 `Continue | undefined`，其中：

```ts
type Continue = {
  reason: 'next_turn'
       | 'collapse_drain_retry'
       | 'reactive_compact_retry'
       | 'max_output_tokens_escalate'
       | 'max_output_tokens_recovery'
       | 'stop_hook_blocking'
       | 'token_budget_continuation'
}
```

**7 个 continue reason 对应 7 条 recovery path**（后面 6.6 详述）。

### 6.3 三个状态分立（架构的 soundness 根基）

- **可变 `State`** —— 每轮重建（实际上是 immutable）
- **不可变 `QueryConfig`** —— entry 时 snapshot 一次
  - feature flags / session state / env vars
  - **之后永不重读**
- **可注入 `QueryDeps`** —— 4 个 dep
  - model caller / compactor / microcompactor / UUID

**这套三分让 loop 可测试**，并且**让未来重构到 pure `step(state, event, config)` reducer 成为可能**（作者原话）。

**Web 开发者类比**：
- 类似 Elm Architecture —— model / update / view 三分
- 类似 Redux 的 reducer —— pure function over (state, action) → state
- 类似 actor model 的 behavior 函数

---

## 7. 4 层 Context 压缩（顺序很重要）

```mermaid
flowchart TB
    A[原始 messages] --> L0[Layer 0: Tool Result Budget<br/>逐条 size 限制]
    L0 --> L1[Layer 1: Snip Compact<br/>物理删除老消息]
    L1 --> L2[Layer 2: Microcompact<br/>删不再需要的 tool_result]
    L2 --> L3[Layer 3: Context Collapse<br/>跨度替换为 summary]
    L3 --> L4[Layer 4: Auto-Compact<br/>fork 一个完整 Claude 会话做 summary]
    L4 --> Z[压缩后的 messages]
```

**核心规则**：「**轻的操作先做，重的操作最后做**」——这样**保留尽可能多的细节**，只在最必要时才用 monolithic summary。

### 7.1 4 层详解

| Layer | 操作 | 触发条件 | 力度 |
|---|---|---|---|
| **0: Tool Result Budget** | `applyToolResultBudget()` —— 逐条 size 限制 | 总是 | per-message |
| **1: Snip Compact** | **物理删除**老消息，yield boundary 给 UI | token 超出 | 轻 |
| **2: Microcompact** | 按 `tool_use_id` 删不再需要的 tool_result | token 超出 | 轻-中 |
| **3: Context Collapse** | **跨度替换**为 summary | token 超出 | 中-重 |
| **4: Auto-Compact** | **fork 整个 Claude 会话**做总结 | token 接近极限 | **最重** |

### 7.2 顺序为什么重要

**Layer 3 (Collapse) 必须在 Layer 4 (Auto-Compact) 之前**：
> 「if collapse reduces the context below the auto-compact threshold, **auto-compact becomes a no-op**. This preserves granular context instead of replacing everything with a single monolithic summary.」

**反直觉点**：**便宜的修复先试**——能 collapse 解决就别 auto-compact。Auto-compact 会把"整个对话"换成"一个 summary"——粒度损失最大。

### 7.3 Layer 2 的微妙之处

**Microcompact 的 boundary message 是 deferred 的** —— 在 API response 之后才 yield。

**为什么**：
- 客户端 token 估计**不可靠**
- 实际释放的 token 数要从 API 响应的 `cache_deleted_input_tokens` 拿
- 提前 yield 边界会让 UI 闪烁

**Web 开发者类比**：
- 类似 React 18 的 `useTransition` —— 把不紧急的更新 defer
- 类似 `requestAnimationFrame` —— 把视觉更新对齐到 paint

### 7.4 Layer 4 的噩梦场景

> 「The implementation has a circuit breaker — after 3 consecutive failures, it stops trying. This prevents the nightmare scenario observed in production: **sessions stuck over the context limit burning 250K API calls per day in an infinite compact-fail-retry loop**.」

**这就是为什么 circuit breaker 不可省**。

**Web 开发者类比**：
- 类似 circuit breaker pattern（Hystrix / resilience4j）
- 类似 retry with exponential backoff + max attempts
- 类似 database connection pool 的 leak detection

---

## 8. Auto-Compact 阈值

```ts
effectiveContextWindow = contextWindow - min(modelMaxOutput, 20000)
```

| 常量 | 值 | 用途 |
|---|---|---|
| `AUTOCOMPACT_BUFFER_TOKENS` | 13,000 | 距 effective window 的 headroom，auto-compact 触发点 |
| `MANUAL_COMPACT_BUFFER_TOKENS` | 3,000 | 保留空间让 `/compact` 命令还能用 |
| `MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES` | 3 | Circuit breaker 阈值 |

```mermaid
flowchart TB
    subgraph W[Effective context window]
        A[上限: effectiveContextWindow]
        B[Auto-compact 触发: W - 13K]
        C[Reactive compact 触发: W - 3K]
        D[Hard blocking: W]
    end
    A --> B --> C --> D
```

**关键观察**：
- 13K buffer 让 auto-compact **远早于** hard limit 触发
- auto-compact 和 reactive compact 之间的 gap 是 reactive compact 的工作区
- **proactive auto-compact 失败时，reactive compact 兜底 catch 413**

**Web 开发者类比**：
- 类似 JVM GC 的 ergonomic thresholds —— 不同代用不同策略
- 类似 k8s pod 的 `requests` vs `limits`
- 类似 circuit breaker 的 warning vs tripped

---

## 9. Token Counting

**核心函数**：`tokenCountWithEstimation`

**机制**：
- **权威**：用上一次 API 响应报告的 token 数
- **估计**：response 后新增的 message 用粗估
- **保守**：估计偏高 → auto-compact 早触发，不晚触发

**为什么保守**：
> 「errs toward higher counts, which means auto-compact fires slightly early rather than slightly late」

**反直觉点**：**过早压缩的代价 < 过晚压缩的代价** —— 过晚可能直接卡住。

---

## 10. Model Streaming 与 Fallback

```ts
let attemptWithFallback = true
while (attemptWithFallback) {
  attemptWithFallback = false
  try {
    for await (const message of deps.callModel({ messages, systemPrompt, tools, signal })) {
      // 处理流式 message
    }
  } catch (innerError) {
    if (innerError instanceof FallbackTriggeredError && fallbackModel) {
      currentModel = fallbackModel
      attemptWithFallback = true
      continue
    }
    throw innerError
  }
}
```

### 10.1 StreamingToolExecutor —— speculative execution 落地

> 「a `StreamingToolExecutor` starts executing tools as soon as their `tool_use` blocks arrive during streaming — **not after the full response completes**」

→ ch01 讲的 "speculative execution" 落地在 ch05。怎么调度进 concurrent batches 是 ch07 的事。

### 10.2 Thinking Signatures 是 Model-Bound

**问题**：replay 一个 protected-thinking block 到不同 fallback model → 400 error

**修法**：fallback 之前 strip signature blocks。

**额外**：orphaned assistant messages from failed attempt 要 tombstone，UI 移除。

---

## 11. Withholding Pattern（可恢复错误先压住）

> 「**Recoverable errors are suppressed from the yield stream.**」

```ts
let withheld = false
if (contextCollapse?.isWithheldPromptTooLong(message)) withheld = true
if (reactiveCompact?.isWithheldPromptTooLong(message)) withheld = true
if (isWithheldMaxOutputTokens(message)) withheld = true
if (!withheld) yield yieldMessage
```

### 11.1 为什么必须 withhold

**故事**：
- SDK consumer（Cowork、desktop app）**遇到任何带 `error` field 的 message 就断连**
- 如果你 yield 了一个 413 然后成功通过 reactive compact 恢复了
- **consumer 已经断了，恢复再成功也没人听**
- recovery loop 还在跑，**白白烧钱**

**修法**：
- **压住 error 到内部 buffer**（`assistantMessages` 数组）
- 让 recovery 跑
- **所有 recovery 路径都失败时才 surface** 这个 error

```mermaid
flowchart TB
    A[API call] -->|413 prompt too long| B{withhold?}
    B -->|是| C[push 到 assistantMessages]
    B -->|否| D[yield 给 consumer]
    C --> E[reactive compact 试一次]
    E -->|成功| F[continue loop]
    E -->|失败| G[surface withheld error]
```

### 11.2 反模式：把 error 当 yield 数据

```ts
// 差：consumer 会断
for await (const msg of loop) {
  if (msg.error) {
    await consumer.handleError(msg)  // consumer 可能 disconnect
    return
  }
  await consumer.handle(msg)
}
```

### 11.3 正例

```ts
// 对：consumer 不知道有过 error
for await (const msg of loop) {
  await consumer.handle(msg)  // 只看到成功或最终错误
}
```

**Web 开发者类比**：
- 类似 Rust 的 `?` 操作符 —— error 沿调用栈向上冒，但只在最外层处理
- 类似 JavaScript 的 Promise rejection —— 内部 recover，外部只看到最终结果
- 类似 database transaction —— 内部 rollback，外部只看到 commit 或最终 fail

---

## 12. Error Recovery：Escalation Ladder

**Recovery 不是单一策略** —— 是**越来越激进的干预阶梯**。

```mermaid
flowchart TB
    A[API error] --> B{哪种 error?}
    B -->|max output 8K| C[escalate to 64K]
    C -->|还 hit| D[multi-turn recovery, max 3]
    D -->|还 fail| E[terminal: max_output_tokens]
    B -->|prompt too long 413| F[collapse drain retry]
    F -->|还 fail| G[reactive compact]
    G -->|还 fail| H[withhold 413, terminal: prompt_too_long]
    B -->|auto-compact 失败 3 次| I[circuit breaker open, 不再试]
```

### 12.1 5 类错误 + 4 类 recovery

| 错误 | Recovery 1 | Recovery 2 | 终止 |
|---|---|---|---|
| max output 8K hit | escalate to 64K | multi-turn recovery (3 attempts) | `max_output_tokens` |
| prompt too long 413 | collapse drain | reactive compact | `prompt_too_long` |
| auto-compact 连续失败 | — | — | 停止尝试 (`MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES=3`) |
| 各类 model error | model fallback | — | `model_error` |
| OAuth 401 | refresh + retry once | — | `model_error` |

### 12.2 Death Spiral Guard —— 4 个保险

> 「The most dangerous failure mode is an infinite loop.」

| Guard | 机制 | 目的 |
|---|---|---|
| `hasAttemptedReactiveCompact` | 一次性 flag | Reactive compact 每错误类型只跑一次 |
| `MAX_OUTPUT_TOKENS_RECOVERY_LIMIT = 3` | 硬上限 | 多 turn 恢复最多 3 次 |
| Circuit breaker on auto-compact | 3 次连续失败 | 整个 auto-compact 停止尝试 |
| No stop hooks on error responses | 显式 `return` | **error → hook blocking → retry → error 循环的根治** |

**最后一个 guard 的故事**（作者原话注释）：
> 「error -> hook blocking -> retry -> error -> ... (the hook injects more tokens each cycle)」

→ stop hook 在 error response 上跑 → 注入更多 token → 让下个 turn 更容易超 context → 再 error → 再跑 hook → **token 数指数增长**。

**第 4.5 个隐藏保险**：

```ts
// Preserved hasAttemptedReactiveCompact across stop hook retries
// Resetting to false here caused an infinite loop burning thousands of API calls
```

→ 一个**忘 reset 一个 flag**的 bug 让生产**每天烧几千 API call**。

> 「Each of these guards was added because someone hit the failure mode in production.」

**Web 开发者类比**：
- 类似 `MAX_RETRIES` 配 exponential backoff
- 类似 database connection 的 `statement_timeout`
- 类似 message queue 的 `max_redeliveries`

---

## 13. Worked Example：「Fix the Bug in auth.ts」

> 「to make the loop concrete, let us trace a real interaction through three iterations」

### 13.1 Iteration 1：读文件

```mermaid
sequenceDiagram
    participant U as User
    participant L as Loop
    participant M as Model
    participant T as Tool

    U->>L: "Fix the null pointer bug in src/auth/validate.ts"
    L->>L: context management (no compression needed)
    L->>M: callModel stream
    M-->>L: text "Let me look at the file"
    M-->>L: tool_use Read({file_path})
    Note over L,T: StreamingToolExecutor 看到 concurrency-safe 工具<br/>**不等响应结束**就启动
    L->>T: Read file
    T-->>L: file contents (with line numbers)
    Note over L: 此时 model 的流还没结束<br/>但 Read 结果已在手
    L->>L: push tool_result 到 messages
    L->>L: kick Haiku summary promise (background)
    L->>L: state = reconstruct({transition: 'next_turn'})
```

### 13.2 Iteration 2：编辑文件

```mermaid
sequenceDiagram
    participant L as Loop
    participant M as Model
    participant T as Tool
    participant H as Hooks
    participant S as Haiku Summary

    L->>M: callModel stream (with new messages)
    M-->>L: text "I see the bug on line 42"
    M-->>L: tool_use Edit(...)
    Note over L,T: Edit 不是 concurrency-safe<br/>queue 到响应结束
    M-->>L: end of response
    L->>T: 14-step pipeline
    T->>H: PreToolUse hook
    H-->>U: permission prompt
    U-->>H: approved
    T-->>L: edit applied
    Note over L,S: 上一轮的 Haiku summary 此时 resolve
    S-->>L: summary text
    L->>L: yield ToolUseSummaryMessage
    L->>L: state = reconstruct({transition: 'next_turn'})
```

### 13.3 Iteration 3：完成

```mermaid
sequenceDiagram
    participant L as Loop
    participant M as Model
    participant SH as Stop Hooks
    participant U as User

    L->>M: callModel stream
    M-->>L: text "I've fixed the null pointer bug"
    Note over L: 没有 tool_use<br/>进入"done"路径
    L->>L: prompt_too_long recovery? 不需要
    L->>L: max output tokens? 没 hit
    L->>SH: 跑 stop hooks
    SH-->>L: no blocking errors
    L->>L: token budget check pass
    L-->>U: return {reason: 'completed'}
```

**统计**：
- **3 次 API call**
- **2 次 tool 执行**
- **1 次用户权限确认**

→ **单一 `while(true)`** 处理了流式 tool 执行、Haiku summary 与 API call 重叠、完整权限 pipeline。

---

## 14. Token Budgets

**3 条规则**：

| 规则 | 行为 |
|---|---|
| **Subagent 永远停** | budget 是 top-level 概念，subagent 不继承 |
| **90% 阈值** | `turnTokens < budget * 0.9` 时继续 |
| **Diminishing returns** | 3+ 次 continuation 后，当前 delta 和上一 delta 都 < 500 tokens → 早停 |

**diminishing returns 的故事**：
> 「The model is producing less and less output per continuation.」

→ **模型"挤"不出新东西了** —— 强制 stop。

**Continue 时**注入 nudge message 告诉模型还剩多少预算。

**Web 开发者类比**：
- 类似 CI 的 timeout 但分阶段
- 类似 ML 训练 early stopping
- 类似数据库 query 的 `LIMIT` 但 adaptive

---

## 15. Stop Hooks：强迫模型继续

> 「Stop hooks run when the model finishes without requesting any tool use — it thinks it is done. The hooks evaluate whether it actually **is** done.」

```mermaid
flowchart LR
    A[Model: 我做完了] --> B[Stop hook pipeline]
    B --> C[Template job classification]
    C --> D[Background tasks: 提建议 / 提取 memory]
    D --> E[Run stop hooks]
    E --> F{blocking errors?}
    F -->|是| G[append errors 到 messages]
    G --> H[continue with stopHookActive: true]
    H --> I[下轮: 不再跑同样的 hook]
    F -->|否| J[允许 stop]
    E -->|preventContinuation| K[terminal: stop_hook_prevented]
```

**关键设计**：
- **Stop hook 返回 blocking error** → "你说完了，但 linter 找到 3 个错" → **错误 append 到 messages**，loop 继续
- `stopHookActive: true` 防止 blocking retry 重跑**同一个** hook
- **`preventContinuation` 信号** → 立即 exit，`{ reason: 'stop_hook_prevented' }`

**Web 开发者类比**：
- 类似 GitHub Actions 的 `continue-on-error` + `if: failure()`
- 类似 `eslint --fix` 跑完发现还有错 → 拒绝 merge
- 类似 CI pipeline 的 "build failed but tests can still run" gates

---

## 16. State Transitions 完整目录

### 16.1 10 个 Terminal Reasons（loop 退出）

| Reason | 触发 |
|---|---|
| `blocking_limit` | Token 数到 hard limit，auto-compact OFF |
| `image_error` | ImageSizeError / ImageResizeError / 不可恢复 media error |
| `model_error` | 不可恢复 API/model exception |
| `aborted_streaming` | 用户在 model streaming 时 abort |
| `prompt_too_long` | 全部 recovery 用尽后 withheld 413 |
| `completed` | 正常完成 / budget 用尽 / API error |
| `stop_hook_prevented` | Stop hook 显式阻止 continuation |
| `aborted_tools` | 用户在 tool execution 时 abort |
| `hook_stopped` | PreToolUse hook 阻止 continuation |
| `max_turns` | 达到 `maxTurns` 上限 |

### 16.2 7 个 Continue Reasons（loop 迭代）

| Reason | 触发 |
|---|---|
| `next_turn` | 正常 tool-use 后的 continue |
| `collapse_drain_retry` | 413 后 context collapse 排空 staged collapses |
| `reactive_compact_retry` | 413 或 media error 后 reactive compact 成功 |
| `max_output_tokens_escalate` | 8K cap hit → 升级到 64K |
| `max_output_tokens_recovery` | 64K 还 hit → multi-turn recovery（最多 3 次） |
| `stop_hook_blocking` | Stop hook 返回 blocking error，必须重试 |
| `token_budget_continuation` | Token budget 没满，注入 nudge message |

```mermaid
stateDiagram-v2
    [*] --> Active: query() called
    Active --> Completed: completed
    Active --> Stopped: stop_hook_prevented
    Active --> Aborted: aborted_streaming / aborted_tools
    Active --> Error: model_error / image_error
    Active --> Limit: blocking_limit / max_turns
    Active --> PTL: prompt_too_long
    
    Active --> NextTurn: next_turn
    Active --> Continue1: collapse_drain_retry
    Active --> Continue2: reactive_compact_retry
    Active --> Continue3: max_output_tokens_escalate
    Active --> Continue4: max_output_tokens_recovery
    Active --> Continue5: stop_hook_blocking
    Active --> Continue6: token_budget_continuation
    
    NextTurn --> Active
    Continue1 --> Active
    Continue2 --> Active
    Continue3 --> Active
    Continue4 --> Active
    Continue5 --> Active
    Continue6 --> Active
```

---

## 17. Orphaned Tool Results：协议安全网

**API 协议要求**：每个 `tool_use` block 后面必须有 `tool_result`。

**问题**：
- 流式期间 crash
- 异常退出
- 用户中断

→ 会留下**孤儿 `tool_use`** → 下次 API call 触发协议错误

**修法**：`yieldMissingToolResultBlocks` —— 为每个孤儿 `tool_use` 合成一个 error `tool_result`。

**触发点**：
- 外层 error handler（model crash）
- Fallback handler（model switch mid-stream）
- Abort handler（用户中断）

**Web 开发者类比**：
- 类似 finally 块的资源清理
- 类似 database transaction 的 `ON DELETE SET NULL`
- 类似 GraphQL 的 error extension —— 协议不破

---

## 18. Abort Handling：两条路径

| 时机 | 行为 |
|---|---|
| **流式期间 abort** | StreamingToolExecutor 排空剩余，生成 synthetic `tool_result` |
| **工具执行期间 abort** | `toolUse: true` 参数加到 interruption message |
| **`signal.reason` 区分** | hard abort (Ctrl+C) vs submit-interrupt (用户新消息) |
| **Submit-interrupt** | 跳过 interruption message —— queued user message 已经提供 context |

**Web 开发者类比**：
- 类似 `AbortController` 在不同生命周期阶段的不同行为
- 类似 `Promise.race` 的 cancel vs timeout 区分
- 类似 `request.signal` 的 reason 字段（fetch API）

---

## 19. The Thinking Rules —— 3 条不变量

**Anthropic API 的 thinking / redacted_thinking blocks 有 3 条不变量**：

1. **含 thinking block 的 message 必须属于 `max_thinking_length > 0` 的 query**
2. **thinking block 不能是 message 的最后一个 block**
3. **thinking blocks 必须在 assistant trajectory 期间保留**

**违反任一条 → 不透明的 API 错误**。

**代码处理**：
- Fallback handler strips signature blocks（model-bound）
- Compaction pipeline preserves protected tail
- Microcompact never touches thinking blocks

**Web 开发者类比**：
- 类似 LSP 的 syntactic contract
- 类似 React 的 keys 规则
- 类似 SQL 的事务隔离级别

---

## 20. Dependency Injection

**`QueryDeps` 故意很窄 —— 4 个 dep，不是 40 个**：

| Dep | 用途 |
|---|---|
| `callModel` | 模型调用 |
| `compact` | 全量压缩 |
| `microcompact` | 轻量压缩 |
| `uuid` | UUID 生成 |

```ts
type QueryDeps = {
  callModel: typeof callModel
  compact: typeof compact
  microcompact: typeof microcompact
  uuid: typeof randomUUID
}
```

**`typeof fn` for types**：签名自动同步，**改实现不会忘改类型**。

**三分 separation 让 refactor 到 pure `step(state, event, config)` reducer 成为可能**。

**Web 开发者类比**：
- 类似 React 的 `useReducer` 模式
- 类似 Redux 的 thunk middleware
- 类似 hexagonal architecture 的 port

---

## 21. Apply This —— 6 个可抄的 Agent Loop 模式

### 模式 1：Use a Generator, Not Callbacks

**一句话**：**agent loop 用 async generator，不用 callback**。backpressure 免费，return 语义免费，yield* 组合性免费。

**适用**：
- 任何"循环调 LLM + 收集结果"的系统
- 任何需要"为啥退出"进类型的系统
- 任何 forward-moving state machine

### 模式 2：Make State Transitions Explicit

**一句话**：**每个 continue 站点构造完整的新 State 对象**。啰嗦是 feature。

**反例**：
```ts
state.messages.push(newMsg)
state.turnCount++  // 200 行后没人记得 turnCount 怎么涨的
```

**正例**：
```ts
const next: State = {
  ...state,
  messages: [...state.messages, newMsg],
  turnCount: state.turnCount + 1,
  transition: { reason: 'next_turn' },
}
```

**收益**：
- 自我文档化
- transition 进状态机，可测试
- 不可变 reconstruction 防 partial update bug

### 模式 3：Withhold Recoverable Errors

**一句话**：**如果 consumer 在 error 上断连，**别 yield 错误**直到所有 recovery 用尽**。

**反例**：
```ts
for await (const msg of loop) {
  if (msg.error) return  // consumer 断了，恢复没人听
  await consumer.handle(msg)
}
```

**正例**：
```ts
let withheld = recoverableError(message)
if (!withheld) yield message
```

**Web 开发者类比**：
- 类似 Rust 的 `?` 操作符
- 类似 database transaction 的内部 rollback

### 模式 4：Layer Your Context Management

**一句话**：**轻操作先做，重操作最后做**。保留细节，只在必要时用 monolithic summary。

**对照**：

| 顺序 | 行为 |
|---|---|
| 错的 | 先 auto-compact 再 collapse —— 直接吃颗粒度 |
| 对的 | collapse → microcompact → snip → budget → auto-compact |

**原则**：**便宜的修复先试**。

### 模式 5：Add Circuit Breakers for Every Retry

**一句话**：**每个 recovery 机制都配硬上限**。3 auto-compact failures / 3 max-output recovery / 1 reactive compact。

**为什么**：
> 「Without these limits, the first production session that triggers a retry-on-failure loop will **burn your API budget overnight**.」

**Web 开发者类比**：
- 类似 `MAX_RETRIES`
- 类似 connection pool leak detection
- 类似 message queue `max_redeliveries`

### 模式 6：最小 Agent Loop 骨架

```ts
async function* agentLoop(params) {
  let state = initState(params)
  while (true) {
    const context = compressIfNeeded(state.messages)
    const response = await callModel(context)
    if (response.error) {
      if (canRecover(response.error, state)) {
        state = recoverState(state)
        continue
      }
      return { reason: 'error' }
    }
    if (!response.toolCalls.length) return { reason: 'completed' }
    const results = await executeTools(response.toolCalls)
    state = {
      ...state,
      messages: [...context, response.message, ...results],
    }
  }
}
```

**作者原话**：
> 「Every feature in Claude Code's loop is an elaboration of one of these steps. The four compression layers elaborate step 3. The withholding pattern elaborates the model call. The escalation ladder elaborates error recovery. Stop hooks elaborate the 'no tool use' exit. **Start with this skeleton. Add each elaboration only when you hit the problem it solves.**」

---

## 22. 如果只能记 5 件事

1. **`query()` 是唯一入口** —— REPL、SDK、sub-agent、headless 全部走它；1,730 行的 `while(true)`
2. **4 层 context 压缩顺序** —— budget → snip → microcompact → collapse → auto-compact；**便宜的先做**
3. **Withholding pattern** —— 可恢复错误压住别 yield，否则 consumer 提前断连，恢复成功也没人听
4. **Death spiral guard 4 件套** —— one-shot flag / hard cap / circuit breaker / skip hooks on error；**每个都来自生产事故**
5. **State transition 状态机** —— 10 terminal + 7 continue reason；**transition 字段是 self-documenting 测试锚点**

---

## 23. 批判性阅读提示

| 风险 | 例子 | 怎么办 |
|---|---|---|
| 10 terminal / 7 continue 数字可能变 | Claude Code 后续迭代 | 模式可信，数字当示意 |
| 具体 guard 阈值（3/3/1） | snapshot 时点 | **原则可信**（每个 recovery 配上限） |
| Layer 0-4 命名 | 实际可能略变 | 层级数可信 |
| 13K/3K token buffer | snapshot 时点 | 数量级对，值看自己数据 |
| 250K API call/day 噩梦 | 真实生产故事 | **模式可信**（circuit breaker 必要） |

**高可信度**：
- 4 层 context 压缩顺序
- Withholding pattern
- State reconstruction
- Death spiral guard 的存在
- 6 个 Apply This 模式

**中可信度**：
- 具体数字（13K / 3K / 3 / 1）
- 10/7 的具体 reason 名字

---

## 24. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch05 的关系 |
|---|---|---|
| ch06 | Tools —— From Definition to Execution | 展开 LoopParams 里的 tools 字段，14-step pipeline |
| ch07 | Concurrent Tool Execution | 展开 StreamingToolExecutor 怎么调度 concurrent batches |
| ch11 | Memory | 展开 auto-compact 怎么调用 summary agent |
| ch12 | Extensibility | 展开 stop hook 怎么拦截 "no tool use" 退出 |
| ch17 | Performance | 展开 token 估计、effective window 调优 |

---

## 25. 一句话总结

> **Agent loop = 一个 1,730 行的 `while(true)` async generator：4 层 context 压缩按轻→重排，10 个 terminal + 7 个 continue reason 编码每次退出，withhold 可恢复错误不让 SDK 提前断连，4 件 death spiral guard 每个都来自生产事故；Start with the skeleton. Add each elaboration only when you hit the problem it solves.**

继续 ch06（Tools 14-step pipeline）？
