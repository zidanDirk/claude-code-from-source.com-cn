# Ch 4 精读笔记 — 跟 Claude 说话：API Layer

> 源：https://claude-code-from-source.com/ch04-api-layer/
> Part 1: Foundations 收尾。ch02 解决了"环境怎么到位"，ch03 解决了"状态住哪"，**ch04 解决"怎么跟模型说话且不被 cache 玩死"**

---

## TL;DR — 30 秒看完这一章

ch04 是全书**最务实**的一章——它解决**真金白银的浪费**：
- **50K token 的 system prompt** 每次请求都重传 = 巨款
- TCP 连接静默死亡 = 用户看到"卡住"但不知道为啥
- Tool 调用的 JSON 部分解析 = O(n²) 浪费

Claude Code 的策略：
- **多 provider 透明**（一个工厂函数，4 个云，runtime 不关心在哪）
- **Prompt 字节级 cache 优化**（动态边界 + 2^N 约束 + DANGEROUS 命名）
- **流式 + watchdog**（90s 无 chunk 中止，45s 警告）
- **Retry 当 yield 流**（不是异常）

读完这一章你会拿到 5 个东西：
1. **多 provider 适配器**的设计（"we have always been lying about the return type"）
2. **Prompt 动态边界 + 2^N 约束**（cache 优化的命门）
3. **流式 watchdog**（治 TCP 静默死亡）
4. **3 层 prompt cache**（ephemeral / 1h / global）
5. **5 个可抄的 API 集成模式**（Apply This）

---

## 1. 多 Provider 工厂 — 一个接口对四个云

### 1.1 工厂模式

```ts
// 伪代码：体现模式
function getAnthropicClient(): Anthropic {
  if (env.CLAUDE_CODE_USE_BEDROCK) return new (require('@anthropic-ai/bedrock-sdk').AnthropicBedrock)()
  if (env.CLAUDE_CODE_USE_VERTEX)  return new (require('@anthropic-ai/vertex-sdk').AnthropicVertex)()
  if (env.CLAUDE_CODE_USE_FOUNDRY) return new (require('@anthropic-ai/foundry-sdk').AnthropicFoundry)()
  return new (require('@anthropic-ai/sdk').default)()
}
```

### 1.2 4 个 provider 速查

| Provider | 用途 | 何时用 |
|---|---|---|
| Direct API | 直连 Anthropic | 个人开发者 / 默认 |
| AWS Bedrock | 通过 AWS | AWS 企业客户 / 走 AWS 计费 |
| Google Vertex AI | 通过 GCP | GCP 企业客户 / Vertex 计费 |
| Foundry | 第三方托管 | 特殊合规 / 区域需求 |

### 1.3 三个有技术含量的设计点

**① 类型擦除的诚实**

> 「we have always been lying about the return type」

```ts
return new AnthropicBedrock() as unknown as Anthropic
```

**作者原话的语气**——"我们一直在骗返回类型"。这是**故意类型擦除**，让所有 consumer 看到统一接口，**codebase 永不按 provider 分支**。

**② 动态 import**

`AnthropicBedrock` / `AnthropicFoundry` / `AnthropicVertex` 都是**重模块**，自带依赖树。**动态 import 保证没用到的 provider 永远不加载**。

→ 跟 ch02 的"fast-path 动态 import"是同一招：**不付不需要的 cost**。

**③ Provider 选在 startup，写到 STATE**

跟 ch01 讲的"边界在 startup 一次性定"完全一致。`queryModel()` **永不判断 provider 在哪**。

### 1.4 流程图

```mermaid
flowchart TB
    A[启动: 读 env vars] --> B{优先级链}
    B -->|CLAUDE_CODE_USE_BEDROCK| C1[Bedrock client]
    B -->|CLAUDE_CODE_USE_VERTEX| C2[Vertex client]
    B -->|CLAUDE_CODE_USE_FOUNDRY| C3[Foundry client]
    B -->|默认| C0[Direct Anthropic client]
    C1 & C2 & C3 & C0 -->|as unknown as Anthropic| D[统一接口]
    D --> E[存到 STATE]
    E --> F[queryModel 永远不关心]
```

**Web 开发者类比**：
- 类似 ORM 的 dialect——写一次 SQL，换 DB 不改代码
- 类似 AWS SDK v3——service client interface 统一，后端不同 endpoint
- 类似 Stripe 的 payment provider 抽象（Stripe / Adyen / Braintree）

---

## 2. buildFetch 包装器 — 一个 UUID 的价值

```ts
const buildFetch = (originalFetch) => async (url, init) => {
  const headers = new Headers(init.headers)
  headers.set('x-client-request-id', crypto.randomUUID())
  return originalFetch(url, { ...init, headers })
}
```

**唯一的改动**：每个请求 inject 一个 `x-client-request-id` (UUID)。

### 2.1 为什么这一个 header 这么值钱

**场景**：
- 请求超时
- **服务器永远不分配 request ID**（因为它没收到完整请求）
- 客服团队拿不到任何 ID 把客户端 timeout 跟 server log 对应

**这一个 header 桥接了 gap**：
- 客户端 timeout → 看 log 里的 UUID → 找到 server 那边收到啥没有
- 排查时间从几小时降到几分钟

### 2.2 一个细节

**这个 header 只发到 first-party Anthropic endpoint**——第三方 provider 可能会拒绝未知 header。

**Web 开发者类比**：
- 类似 Sentry 的 `sentry-trace` header
- 类似 OpenTelemetry 的 `traceparent`
- 类似 Google Analytics 的 client ID

**值得抄的点**：**任何"我方 backend 看得到但 client 不知道的事"，加一个 correlation ID**。

---

## 3. System Prompt 构造 — Cache 的命门

> 「System prompt 是整个系统**最 cache-sensitive** 的工件。」

### 3.1 为什么这么敏感

- 200K token 的对话
- **50-70K token 的 system prompt 跟上一轮完全一样**
- cache miss → 服务端要重处理这 50-70K
- 一次 miss = 几秒延迟 + 实打实的钱

### 3.2 动态边界标记 — 字节级的 cache 分层

```mermaid
flowchart TB
    subgraph BEFORE["边界前（global cache）"]
        A1[工具定义]
        A2[系统行为规则]
        A3[agent loop 行为]
        A4[静态安全策略]
    end
    subgraph BOUNDARY{{"DYNAMIC BOUNDARY<br/>字节级分界"}}
        BD[动态边界]
    end
    subgraph AFTER["边界后（per-session cache）"]
        B1[CLAUDE.md 内容]
        B2[用户/项目设置]
        B3[git status]
        B4[run-time 条件内容]
    end
    A1 & A2 & A3 & A4 --> BD --> B1 & B2 & B3 & B4
```

**关键事实**：
- **边界前**：所有用户/所有 session/所有组织**完全相同** → **最高 cache 层级**（global scope）
- **边界后**：用户特定 → per-session cache

### 3.3 DANGEROUS 命名约定

```ts
// 安全的：可以放边界前
appendSection(systemPromptSection("Tool definitions: ..."))

// 危险的：必须放边界后，且需要 reason
appendSection(DANGEROUS_uncachedSystemPromptSection(
  "User-specific content",
  /* _reason */ "Contains user's git status, can't be cached"
))
```

**`_reason` 参数**：
- **runtime 不用**
- **强制在源码里写**——每个 cache-breaking 段都有 justification

**三件事**：
1. code review 时一眼看到违规
2. 强制文档化（理由写进代码）
3. 心理摩擦（"我真要在缓存命门上捅一刀吗？"）

**Web 开发者类比**：
- 类似 React 的 `// eslint-disable-next-line react-hooks/exhaustive-deps`——禁用 lint 要写原因
- 类似 SQL 的 `/*+ FULL(table) */` hint——强制全表扫描要明示
- 类似 Rust 的 `unsafe { ... }`——必须显式标注危险操作

### 3.4 2^N 问题 — 看不见的成本爆炸

> 注释原文：「A comment in prompts.ts explains why conditional sections must go after the boundary: each conditional here is a runtime bit that would otherwise multiply the Blake2b prefix hash variants (2^N)」

**机制**：
- cache key 包含 prompt 前缀的 hash
- 边界前**任何**条件分支都会让 hash 分叉
- N 个 boolean 条件 → 2^N 个唯一 hash 变体

```mermaid
flowchart LR
    A[0 个条件] -->|1 个变体| X1[cache hit rate 100%]
    B[1 个条件] -->|2 个变体| X2[cache hit rate 50%]
    C[2 个条件] -->|4 个变体| X3[cache hit rate 25%]
    D[3 个条件] -->|8 个变体| X4[cache hit rate 12.5%]
    E[5 个条件] -->|32 个变体| X5[cache hit rate 3%]
```

**规则**：
- **静态**条件（compile-time feature flag）**OK**——bundler 把 false 分支 tree-shake 掉，**根本不进 prompt**
- **运行时**条件（"用户开了 auto mode 吗"）**必须在边界后**——运行时变 → hash 分叉

**作者原话**：
> 「A well-intentioned engineer adding a user-setting-gated section before the boundary could silently fragment the global cache and double the fleet's prompt processing costs.」

**这条约束是无形的——直到你违反它**。

---

## 4. 流式 Streaming — 不用 SDK 的高级 API

### 4.1 Raw SSE vs SDK Abstraction

```ts
// ❌ 不用 SDK 的高级流
import { BetaMessageStream } from '@anthropic-ai/sdk'
const stream = new BetaMessageStream(response)  // 每个 input_json_delta 都调 partialParse

// ✅ 用 raw SSE
const stream: Stream<BetaRawMessageStreamEvent> = response
```

### 4.2 为什么不能忍 SDK 的 partialParse

**机制**：`BetaMessageStream` 在**每个** `input_json_delta` 事件上调 `partialParse()`。

**O(n²) 灾难**：
- 一个 tool call 输入是大 JSON（文件编辑动辄几百行）
- 每个新 chunk 到达，**从头重 parse 整个增长中的 JSON 字符串**
- 50 个 chunk 的 tool call → 1+2+3+...+50 = 1275 次 parse

**Claude Code 自己做 tool input 累积**——拼字符串，最后用一次 parse。

```mermaid
flowchart TB
    subgraph SD["SDK 高级流（不用）"]
        A1[chunk 1] --> P1[parse 1 char]
        A2[chunk 2] --> P2[parse 2 chars]
        A3[chunk 3] --> P3[parse 3 chars]
        A4[chunk ...] --> P4[parse ... chars]
        P1 & P2 & P3 & P4 -->|O n²| X1[慢]
    end
    subgraph CC["Claude Code 的做法"]
        B1[chunk 1] --> C1[拼接]
        B2[chunk 2] --> C1
        B3[chunk 3] --> C1
        B4[chunk ...] --> C1
        C1 -->|1 次 parse| Y1[快]
    end
```

**Web 开发者类比**：
- 类似 React 18 concurrent rendering 不用 React 17 的同步 render
- 类似 `JSONStream` 边读边 parse vs `JSON.parse` 等全部读完

### 4.3 Idle Watchdog — 治 TCP 静默死亡

**问题**：
- TCP 连接可以**静默死**——服务端崩溃、LB 默默 drop、企业 proxy timeout
- **SDK 的 request timeout 只盖初始 fetch**——HTTP 200 一到 timeout 就满足
- **response body 停了没人管**

**解法**：

```ts
let lastChunkTime = Date.now()
const watchdog = setTimeout(() => {
  abortStream()  // 90s 没新 chunk
  fallBackToNonStreaming()
}, 90_000)

const warning = setTimeout(() => {
  log('Stream stalled 45s', requestId)
}, 45_000)

stream.on('data', (chunk) => {
  lastChunkTime = Date.now()
  resetWatchdog()
  handleChunk(chunk)
})
```

```mermaid
sequenceDiagram
    participant S as Server
    participant C as Client
    participant W as Watchdog
    participant FB as Fallback

    S->>C: HTTP 200 (timeout cleared)
    S->>C: chunk 1
    C->>W: reset
    S->>C: chunk 2
    C->>W: reset
    Note over S: ... 静默死亡
    Note over W: 45s 没 chunk
    W->>C: 警告日志
    Note over W: 又 45s 没 chunk
    W->>C: abort stream
    W->>FB: 触发非流式 fallback
    FB->>S: 同步 messages.create
    S-->>FB: 完整响应
```

**Web 开发者类比**：
- 类似 `fetch` + `AbortController` + `setTimeout`——给 SSE 加心跳检测
- 类似 `EventSource` 不会自动重连，企业项目得自己加
- 类似后端的 `connection.idle_timeout`——同样的问题，server side 一份，client side 一份

### 4.4 非流式 Fallback

**触发条件**：
- 网络错误
- 流中断
- 响应被截断
- 代理返回 HTTP 200 但 body 不是 SSE

**实现**：直接 `messages.create()`（非流式）。

**一个细节**：
> The fallback can be disabled when streaming tool execution is active, since a fallback would re-execute the entire request and **potentially run tools twice**.

→ **如果 tool 已经在执行，禁用 fallback**——重发请求 = tool 跑两遍。

**Web 开发者类比**：
- 类似 idempotency key——保证不会重复执行
- 类似 message queue 的 ack 机制——确认收到才删

---

## 5. Prompt Cache 的 3 层

| 层级 | TTL | 范围 | 谁能用 |
|---|---|---|---|
| **Ephemeral** | ~5 分钟 | Per-session | 所有人 |
| **1-hour TTL** | 1 小时 | Per-session | 符合资格的用户（latch 锁住） |
| **Global scope** | 长 | **跨 session/跨组织** | 所有人（除非有 MCP tool） |

**关键的"global scope 规则"**：

> 「Global scope is disabled when MCP tools are present, because MCP tool definitions are user-specific and would fragment the cache into millions of unique prefixes.」

**MCP tool 定义是用户特定的**——A 用户的 MCP 工具列表跟 B 用户的完全不同。**如果带着 MCP tool 进 global cache，等于把 cache 切成百万个唯一前缀**。

```mermaid
flowchart TB
    A[有 MCP tools?]
    A -->|是| B[只走 ephemeral/1h<br/>per-session cache]
    A -->|否| C[可以走 global cache<br/>所有用户共享]
    
    B --> D[Cache hit rate 低]
    C --> E[Cache hit rate 极高]
```

**Sticky latch 在这里的角色**：
- `promptCache1hEligible` 决定 1h TTL 是否启用
- 一旦激活，永不关闭（ch03 sticky latch 模式）
- 防止"mid-session 资格翻转"导致 cache 命名空间变化 → 50-70K token 重新处理

---

## 6. queryModel Generator — 700 行的编排者

```mermaid
flowchart TB
    A[queryModel 调用] --> B[1. Kill switch 检查]
    B --> C[2. Beta header 装配<br/>+ sticky latches]
    C --> D[3. Tool schema 构建<br/>Promise.all 并行]
    D --> E[4. 消息规范化<br/>修孤 tool_use/result<br/>剥多余媒体<br/>去 stale blocks]
    E --> F[5. System prompt 构造<br/>动态边界 + cache scope]
    F --> G[6. Retry-wrapped streaming]
    G --> H[yield StreamEvent<br/>AssistantMessage<br/>SystemAPIErrorMessage]
```

**关键观察**：**这 6 步是 fixed order**——前一步的输出是后一步的输入。

### 6.1 6 步详解

| 步 | 做什么 | 关键点 |
|---|---|---|
| 1 | Kill switch 检查 | 最贵 model 等级的安全阀 |
| 2 | Beta header 装配 | model-specific，sticky latch 锁住 |
| 3 | Tool schema 构建 | `Promise.all` 并行，deferred tools 排除 |
| 4 | 消息规范化 | 修 orphan tool_use/result、剥 excess media、删 stale blocks |
| 5 | System prompt 块构造 | 切动态边界、分配 cache scope |
| 6 | Retry-wrapped streaming | 处理 529、model fallback、thinking 降级、OAuth refresh |

### 6.2 消息规范化（步骤 4）—— 容易被忽视的工程细节

**几个常见的不一致**：
- `tool_use` 在消息里但**没对应的 `tool_result`**（被打断 / 异常）
- 多个 `tool_result` 对应同一个 `tool_use_id`（重试 / 并发）
- 媒体附件（图片）超过 5 张但 API 限 5 张
- 上一轮 thinking block 的 TTL 过期（cache 重建）

→ **每条都修一次**。

**Web 开发者类比**：
- 类似 React error boundary——把异常状态收口
- 类似 SQL 的 query rewriter——输入 dirty，输出 clean
- 类似 JSON Schema 的 validation 后再交给下游

---

## 7. Output Token Cap — 一个数据驱动的优化

> 「The default output cap is 8,000 tokens, not the typical 32K or 64K. Production data showed that **p99 output is 4,911 tokens** — standard limits over-reserve by 8-16x.」

**数据**：

| 指标 | 数值 |
|---|---|
| **p99 输出长度** | 4,911 tokens |
| **默认 cap** | 8,000 tokens |
| **标准限制** | 32K / 64K |
| **超 cap 占比** | < 1% |
| **超 cap 时的 retry cap** | 64K（一次干净重试） |

**关键洞察**：
- **绝大多数响应不到 5K**——但**所有响应都预留 32-64K 的"上限"** = **8-16x 过度预留**
- 超 cap 的罕见情况 → 一次 64K 重试
- **fleet 级省钱巨大**

**Web 开发者类比**：
- 类似 buffer pool sizing——按 p99 而不是 max
- 类似 CDN 缓存策略——大多数资源小尺寸，少数大尺寸走特殊路径
- 类似数据库 query timeout——按 p99 设置，不是绝对最坏情况

**值得抄的原则**：**「p99 数据驱动容量规划」**——不要照抄"标准值"，看自己生产数据。

---

## 8. 错误处理与 Retry — Yield 不是异常

### 8.1 withRetry 是 async generator

```ts
async function* withRetry(request, maxRetries = 3) {
  let attempt = 0
  while (attempt < maxRetries) {
    try {
      for await (const event of streamRequest(request)) {
        yield event
      }
      return  // 成功
    } catch (err) {
      if (err.code === 529) {
        yield { type: 'SystemAPIErrorMessage', message: `Server overloaded, retrying in ${backoff}s...` }
        await sleep(backoff)
        attempt++
        continue
      }
      // ... 其他策略
    }
  }
  yield { type: 'SystemAPIErrorMessage', message: 'Max retries exceeded' }
}
```

### 8.2 4 种 retry 策略

| 错误 | 策略 |
|---|---|
| **529 (overloaded)** | 等 + 重试，**可选降级 fast mode** |
| **Model fallback** | 主 model 失败 → fallback（如 Opus → Sonnet） |
| **Thinking downgrade** | context overflow → 减小 thinking budget |
| **OAuth 401** | 刷新 token + 重试一次 |

### 8.3 为什么 retry 是 yield 不是 throw

**作者原话**：「The generator pattern means retry progress (e.g., "Server overloaded, retrying in 5s...") appears as a natural part of the event stream, not as a side-channel notification.」

```mermaid
flowchart LR
    A[User 在等结果] -->|看 stream| B[正常 chunk...]
    B --> C[Server overloaded]
    C -->|yield SystemAPIErrorMessage| D[UI: 'retrying in 5s']
    D -->|继续| E[新一轮 chunk...]
```

**反例**（异常驱动）：

```ts
// 差：retry 状态要走单独的 channel
try {
  return await streamRequest()
} catch (e) {
  if (e.code === 529) {
    onRetryStatusCb?.('retrying...')  // 副作用回调
    return await streamRequest()
  }
}
```

→ 调用方要订阅回调、要处理状态机、要担心回调时机。**流被污染了**。

**Web 开发者类比**：
- 类似 GraphQL 的 subscription——所有事件走同一个 stream
- 类似 React 18 的 `Suspense`——fallback 是声明式的，不是命令式的
- 类似 SSE / WebSocket——把 retry 状态当数据，不是控制流

---

## 9. queryHaiku — 内部操作的 fast path

> 「Not every API call needs tool search, advisor integration, thinking budgets, and streaming infrastructure. Claude Code's `queryHaiku()` function provides a streamlined path for internal operations (compaction, classification) **that skips all agentic concerns**.」

**对比**：

| | `queryModel` | `queryHaiku` |
|---|---|---|
| 用途 | 主对话 | 内部小操作（compaction / 分类） |
| Tool 系统 | 全套 | 无 |
| 流式 | 是 | 通常否 |
| Thinking | 完整 | 极简 |
| 复杂度 | 700 行 | 简化版 |

**Web 开发者类比**：
- 类似主 API endpoint vs admin/internal endpoint
- 类似 user-facing handler vs cron job
- 类似前台 React bundle vs 后台 admin bundle

**值得抄的原则**：**"not every call needs everything"**——给内部操作一个简化路径，**防止复杂度意外泄漏**。

---

## 10. Apply This — 5 个可抄的 API 集成模式

### 模式 1：Treat Prompt Caching as Architectural Constraint, Not Feature Toggle

**一句话**：**绝大多数 LLM 应用把 cache 当"feature"开一下**。Claude Code 把 cache 当**设计约束**——决定 prompt ordering、section memoization、header latching、config 管理。

**对照**：
- 「打开 cache」= 开关 = 关了也能跑
- 「cache 是约束」= 架构 = 违反就废

**实操**：
- 写 prompt 前先画 cache 边界图
- 标出每个 section 放边界前/后
- 任何边界前的新 section 都要 review 是不是会让 2^N 爆炸
- 关键 header 配 sticky latch

### 模式 2：Use DANGEROUS Naming Convention for Costly Escape Hatches

**一句话**：**当 codebase 有个 invariant 容易被无意违反，escape hatch 用「大写」前缀命名**。

**三件事**：
1. **code review 时违规可见**——一眼看出"这是个危险操作"
2. **强制文档化**——`_reason` 参数必填
3. **心理摩擦**——写的人会想"我真要这么干吗"

**适用场景**：
- cache-breaking 的 section（DANGEROUS_uncachedSystemPromptSection）
- 任何能影响性能 / 成本 / 安全的操作
- 类似 `unsafe {}` / `force_unescape()` / `dangerouslySetInnerHTML`

**不要用 DANGEROUS 命名**：常规错误处理、正常的 escape hatch。**滥用会降低信号**。

### 模式 3：Build Streaming with a Watchdog, Not Just a Timeout

**一句话**：**SDK 的 request timeout 只盖初始 fetch**——HTTP 200 一到 timeout 就满足，**response body 停了没人管**。

**实操**：

```ts
let lastChunkTime = Date.now()
const watchdog = setTimeout(() => {
  abortAndFallback()
}, 90_000)

stream.on('data', (chunk) => {
  lastChunkTime = Date.now()
  clearTimeout(watchdog)
  watchdog = setTimeout(/* ... */, 90_000)  // 每次 reset
  handleChunk(chunk)
})

stream.on('end', () => clearTimeout(watchdog))
stream.on('error', () => clearTimeout(watchdog))
```

**适用**：
- 任何长连接 API（SSE / WebSocket / streaming response）
- 任何用户会"等几分钟"的请求
- 任何"看起来卡住"会被抱怨的场景

### 模式 4：Make Retry Strategies Yield-Based, Not Exception-Based

**一句话**：**retry 包装器做成 async generator，yield 状态事件**。**调用方把 retry progress 当 stream 数据**，不另开 channel。

**反例**（异常驱动）：

```ts
// 差：retry 状态走回调
try {
  return await streamRequest()
} catch (e) {
  if (e.code === 529) {
    onRetryStatusCb?.('retrying...')  // 副作用
    return await streamRequest()
  }
}
```

**正例**（yield 驱动）：

```ts
async function* withRetry(request) {
  // ...
  yield { type: 'SystemAPIErrorMessage', message: 'Server overloaded, retrying in 5s...' }
  // ...
}
```

**Web 开发者类比**：
- SSE / GraphQL subscription——所有事件走一条流
- Redux 的 action stream——所有状态变化是 action
- Rust 的 `Result<T, E>`——错误是值，不是控制流

**额外好处**：**UI 不需要专门做"retry 状态"**——直接渲染 stream 里的 status event 即可。

### 模式 5：Separate the Fast Path from the Full Pipeline

**一句话**：**不是每个 API call 都需要 tool search / advisor / thinking / streaming**。内部操作给一个简化接口。

**实操**：
- 主 API（`queryModel`）= 700 行全功能
- 内部 API（`queryHaiku`）= 简化版
- 用途：compaction / classification / memory recall

**防止**：「在主 API 加个简化模式」——会污染主 API 的代码路径。**单独写一个函数，单独维护**。

**适用**：
- 任何"主流程"和"内部流程"分得很开的系统
- 后台任务 vs user-facing 请求
- 内部服务间的简化协议

---

## 11. 如果只能记 5 件事

1. **多 provider 透明**——`as unknown as Anthropic` 是诚实的类型擦除，codebase 永不按 provider 分支
2. **Prompt 动态边界 + 2^N 约束 + DANGEROUS 命名**——cache 优化的命门在字节级
3. **流式需要 watchdog 不只是 timeout**——TCP 静默死亡没人管 = 用户卡死
4. **3 层 prompt cache**——ephemeral / 1h / global；MCP tool 出现时**禁用 global**
5. **Retry 是 yield 不是 throw**——retry progress 是流数据，不另开 channel

---

## 12. 批判性阅读提示

| 风险 | 例子 | 怎么办 |
|---|---|---|
| 4 个 provider 的 SDK 实际命名 | `AnthropicBedrock` 等是推断 | 实际 API 改过，模式可信 |
| "p99 = 4,911 tokens"是 snapshot 时点 | 你的工作流可能不同 | **原则可信**（p99 驱动 cap），数字当示意 |
| `x-client-request-id` 是 Anthropic 约定 | 其他 provider 不一定接受 | **模式可信**（任何"我方看得到的"加 correlation ID） |
| 90s / 45s 是经验值 | 实际取决于业务 | 起点，**调你的数据** |
| `queryHaiku` 的具体实现 | 书里没给 | **模式可信**（fast path 单独函数） |

**高可信度**：
- 动态边界 + 2^N 约束
- 流式 + watchdog
- 类型擦除的诚实
- DANGEROUS 命名
- yield-based retry

**中可信度**：
- 具体秒数 / 数值
- provider SDK 命名
- 8K output cap 的具体数字

---

## 13. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch04 的关系 |
|---|---|---|
| ch05 | The Agent Loop | 展开 query() 怎么用 queryModel 的 stream、speculative execution |
| ch06 | Tools | 展开 tool schema 怎么并行构建、tool input 怎么 O(n²) 优化 |
| ch07 | Concurrent Tool Execution | 展开 queryModel 步骤 4 的工具并发执行 |
| ch17 | Performance | 展开 p99 驱动 cap、p50/p95/p99 详细分析 |

---

## 14. 一句话总结

> **跟 Claude 说话 = 4 个 provider 透明路由 + 字节级 prompt cache 边界 + 流式 watchdog + yield-based retry；**省钱的命门是 cache 命中的字节级优化，**省心的命门是把 retry 状态当流数据。**

继续 ch05（The Agent Loop）？
