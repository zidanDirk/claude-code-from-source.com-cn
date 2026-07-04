# Ch 1 精读笔记 — AI Agent 到底是怎么搭起来的

> 源：https://claude-code-from-source.com/ch01-architecture/
> 全书 18 章。第 1 章是搭脚手架：建立后面 17 章都要用的坐标系

---

## TL;DR — 30 秒看完这一章

一句话总结：Claude Code 本质上是一个**绕着 LLM 永远转的循环**，整个系统可以拆成 **6 个核心抽象 + 1 条主路径**。

用一张图说清它和传统 CLI 的区别：

```
传统 CLI（你熟悉的那种）           Agent CLI（Claude Code 这种）
─────────────────────          ─────────────────────────
$ grep foo *                    > "帮我看看项目里所有用到 foo 的地方"
$ ls -l                         > "给我重构一下 src/api 目录"
进去 → 执行 → 出来               进去 → 问 LLM → 执行 → 再问 LLM → ... → 出来
                                ↑
                                LLM 决定下一步做什么
```

读完这一章你会拿到 3 个东西：
1. 一张**全局架构图**（后面 17 章都在放大这个图的局部）
2. **7 个权限模式**（决定 agent 能干啥不能干啥）
3. **5 个可抄的设计模式**（Apply This）

---

## 1. Claude Code 是什么 — 别被 2000 个文件吓到

### 1.1 核心区别

| 维度 | 传统 CLI | Agent CLI |
|---|---|---|
| 输入 | 命令 + 参数 | 自然语言 |
| 控制流 | 固定的代码路径 | LLM 在 runtime 决定 |
| 输出 | 一次结果 | N 次工具调用 + 最终结果 |
| 角色 | 工具 | 助手 / 同事 |

**Web 开发者类比**：
- 传统 CLI ≈ Express 的 route handler：来了就处理，处理完返回
- Agent CLI ≈ 一个**用 LLM 当 controller 的微服务编排器**：controller 看了请求，决定调 service A、再调 service B、再调 service C

### 1.2 几个反直觉的事实

- **Claude Code 不是微服务**，是 ~2000 个文件的 TypeScript **单体（monolith）**
- **架构是"长出来"的不是"设计出来"**——作者原话叫 "retrospective decomposition"。读后续章节不要预设它优雅
- **2000 个文件里只有 6 个是核心**——其他 400+ 个工具文件都是给这 6 个核心打辅助

---

## 2. 六大核心抽象 — 整本书的脚手架

> 如果你只记一张图，就记下面这张

```mermaid
flowchart TB
    Q[Query Loop<br/>系统心跳<br/>async generator]
    T[Tool System<br/>能做的事<br/>自描述]
    K[Tasks<br/>子 agent<br/>状态机]
    S[State<br/>两层<br/>单例 + reactive]
    M[Memory<br/>跨会话<br/>LLM 召回]
    H[Hooks<br/>27 事件<br/>4 种执行]

    M -->|作为 system prompt| Q
    Q -->|调用| T
    T -->|结果回填| Q
    K -.复用同一个.-> Q
    H -.拦截.-> Q
    H -.拦截.-> T
    S -.读写.-> Q
    S -.读写.-> T
```

下面把每个抽象拆开讲，每节都用**「是什么 / 为什么 / 类比 / 在哪用」** 四步走。

### 2.1 Query Loop — 系统的心跳

**是什么**：一个 `async generator` 函数，住在 `query.ts` 里，约 1700 行。

**为什么重要**：所有交互——REPL 模式、SDK 调用、子 agent、`--print` headless 模式——**全部走这一个函数**。整个系统只有一个主循环。

**类比 web 开发**：
- 像 Express 的中间件链，但发出的是**流式 chunk** 而不是一次响应
- 它的返回类型 `Terminal` 是个 discriminated union，编码「为什么循环结束了」：正常完成 / 用户中止 / token 耗尽 / stop hook 拦截 / 达到 max turns / 不可恢复错误
- 这就像 Rust 的 `Result<T, E>` 或者 Go 的 error——**把"为什么停"做成类型系统的一等公民**。普通代码里我们只关心成功失败，agent 系统必须关心"为啥停了"

**在哪用**：永远在用。用户每次敲 Enter，REPL 就 `for await` 这个 generator。

### 2.2 Tool System — agent 能干的事

**是什么**：Tool = agent 能做的任何动作（读文件、跑 shell、edit 代码、搜网……）。

**为什么重要**：Tool 不只是函数，它自己带着一坨元信息：identity / schema / 执行逻辑 / 权限声明 / 渲染逻辑。**Tool 自己声明"我可不可以并发""我是不是只读""我需要什么权限"**。

**类比 web 开发**：
- 像 GraphQL schema 里 field 带的 directive：每个 field 自己声明 `auth` / `rateLimit` / `cacheControl` 规则
- 像 OpenAPI 的 `x-extension` 扩展，但运行时真在用
- **反例（要避免的）**：中央 orchestrator 写 `if (tool === 'Read') ... else if (tool === 'Bash') ...` —— 那是 god object，加第 11 个 tool 要改老代码

**在哪用**：每个用户请求基本都会触发 1 个或多个 tool。

### 2.3 Tasks — 子 agent 系统

**是什么**：Task = 后台工作单元，**主要是子 agent**。走状态机 `pending → running → completed | failed | killed`。

**为什么重要**：`AgentTool` 的实现是**重新 spawn 一个新的 `query()` generator**，有自己独立的消息历史、tool 集、权限模式。**子 agent 不是特殊代码路径，是同一个循环的递归调用**。

**类比 web 开发**：
- 任务系统像 Celery / BullMQ，但 worker 本身是个完整的 LLM agent
- 嵌套子任务 = 递归协程
- 这就是为啥权限、context 隔离、错误处理都能"自然"工作——架构上就是"再起一个 generator"

**在哪用**：你问 Claude "研究一下 X 主题"，它可能 spawn 一个 Explore 子 agent；子 agent 可能再 spawn 一个。

### 2.4 State — 两层架构（被严重低估的一节）

**是什么**：State 分两层：
- **基础设施层**：可变单例 `STATE`，~80 个字段，进程级。存 cwd、model 配置、cost、telemetry、session ID。**一次设置，到处读，无 reactivity**
- **UI 层**：极小响应式 store（34 行，Zustand 风格）。管消息、输入模式、tool 审批、进度。**reactive**

**为什么重要**：很多人会犯一个错——把所有 state 都塞进 reactive store。结果是启动时一次性的 config 走了一堆订阅开销。Claude Code 的方案是**两层对应两种访问模式**：

```
┌─────────────────────────────────────┐
│ 基础设施层（STATE 单例）             │
│ - 启动后基本不变                     │
│ - 读 1000 次，写 1 次                │
│ - 不需要 reactive（无订阅开销）      │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ UI 层（Reactive Store）              │
│ - 高频变（每条消息、每个按键）       │
│ - 必须 reactive（UI 要跟）           │
└─────────────────────────────────────┘
```

**类比 web 开发**：
- `STATE` 单例 ≈ Node.js 里的 `globalThis.__APP_CONFIG__`
- UI store ≈ React 的 `useState` 池
- 对比 Redux：Redux 把所有 state 都 redux 化，**Claude Code 的方案是 redux + module-level constants 分开**

**在哪用**：每个组件都在用，是最广泛触及的抽象。

### 2.5 Memory — 跨会话记忆

**是什么**：三层文件 + 一个 LLM 召回器：
- **project 级**：仓库里的 `CLAUDE.md`
- **user 级**：`~/.claude/MEMORY.md`
- **team 级**：通过 symlink 共享
- **召回**：启动时扫描所有 memory 文件，解析 frontmatter，**用一个 LLM 选哪些和当前对话相关**

**为什么重要**：让 agent 跨 session 记住你的代码规范、架构决策、调试历史。

**类比 web 开发**：
- 像 dotfiles 仓库 + grep 索引，但召回是 LLM 做的，不是字符串匹配
- **反直觉点**：不用 embedding 向量检索（虽然直觉上应该用），而是用一个 Sonnet 侧查询来挑。书里其他章节会展开为啥这个比 embedding 更好

**在哪用**：你跟 Claude Code 说"我们这个项目用 pnpm + 不用 semicolon"，下次新 session 它会记得。

### 2.6 Hooks — 27 个事件拦截器

**是什么**：用户定义的生命周期拦截器。**27 个事件点 × 4 种执行类型**（shell / 单轮 LLM / 多轮 agent / HTTP webhook）。

**为什么重要**：能做的事：拒绝工具执行 / 改输入 / 注入额外 context / 短路整个 query loop。**最关键的：权限系统本身就是用 hook 实现的**——`PreToolUse` hook 能在交互式权限弹窗之前直接拒绝。

**类比 web 开发**：
- 27 个事件 ≈ Express 的 middleware 钩子全集（`onRequest` / `preParsing` / `preValidation` / ...）但更细
- 4 种执行类型 ≈ GitHub Actions 的 step 类型（run / uses:/action / workflow-call / ...）
- **最值得学的设计**：「权限系统用 hook 实现」意味着加新权限场景不用改 core，加个 hook 就行。**巨大的可扩展性收益**

**在哪用**：你在 `~/.claude/settings.json` 里配 hook，可以加自动 lint、auto-format、安全审计等。

---

## 3. The Golden Path — 一次按键到一次输出

> 作者用「给 login 函数加错误处理」走了一遍流程。我把它画成 sequence diagram：

```mermaid
sequenceDiagram
    actor User
    participant REPL
    participant QL as Query Loop
    participant Claude
    participant Tools
    participant Hooks

    User->>REPL: 按 Enter 提交请求
    REPL->>QL: for await 拉消息
    QL->>Claude: 调模型（带 context）
    Claude-->>QL: 流式返回 (含 tool_call)
    QL->>Hooks: PreToolUse 触发
    Hooks-->>QL: 放行/拒绝/改输入
    QL->>Tools: 并发执行 read_file 等
    Tools-->>QL: 工具结果
    QL->>QL: append 到 message history
    QL->>Claude: 再调（带新 context）
    Claude-->>QL: 最终回答（无 tool_call）
    QL-->>REPL: yield Message
    REPL-->>User: 渲染输出
```

### 3.1 三件值得注意的事

**① Query loop 是 generator，不是 callback 链**

REPL 用 `for await` 拉消息。**天然 backpressure**：UI 处理不过来，generator 自动暂停。

对比一下其他方案：
| 方案 | backpressure | 取消 | 终止语义 |
|---|---|---|---|
| EventEmitter | 无（listener 自己跑，慢了只能 buffer） | 难 | 模糊 |
| RxJS Observable | 有（拉/推混合） | 有 | 模糊 |
| **Async Generator** | **天然** | **`gen.return()` 一下就停** | **类型系统强制** |

→ async generator + typed Terminal return 是 Claude Code 的核心架构选择

**② Tool 执行和 model 流式输出重叠（speculative execution）**

`StreamingToolExecutor` 不会等模型生成完才执行。一个 `Read` 调用可能在模型还在生成后续 token 时就已经执行完并返回。

```
时间线（不是等待关系）：

模型流式输出：  [── Read ── Edit ── Bash ──]
工具执行：          [─ Read ─]              (边流边跑)
                  [──── Edit ────]          (等 Read 完才跑)
                              [─ Bash ─]     (等 Edit 完才跑)
```

→ 副作用：极少数情况下模型最终输出和 tool call 不一致（比如中途 stop），结果会被丢弃
→ web 类比：React 18 concurrent rendering + Suspense——能并发的部分不阻塞主 render path

**③ 整个 loop 是 re-entrant（可重入）**

模型发 tool call → 结果 append 到消息历史 → 用更新后的 context 再调模型。**没有独立的「tool result 处理」阶段**，全在一个 loop 里。

```mermaid
flowchart LR
    A[问 LLM] --> B{需要 tool?}
    B -->|是| C[执行 tool]
    C --> D[结果回填 context]
    D --> A
    B -->|否| E[完成, return Terminal]
```

**这是和大多数 agent 框架最不一样的地方**。LangChain 早期、AutoGPT 变种把"调模型"和"处理 tool 结果"拆成两阶段 → 控制流复杂、错误处理分叉。Claude Code 选**「一切都是一个 generator loop」** → 简单但需要语言支持 generator（这就是为啥用 TS 不用纯 Python）。

---

## 4. 权限系统 — 7 种 mode

> 没有权限系统，agent 能在你机器上跑任意命令、编辑任何文件、改 git 历史。**这是安全灾难。**

### 4.1 七种 mode 速查表（从最宽松到最严格）

| Mode | 行为 | 适合场景 | 风险 |
|---|---|---|---|
| `bypassPermissions` | 全部放行，无任何检查 | 内部/测试 | 极高 |
| `dontAsk` | 全部放行，但记日志 | 自动化批处理 | 高 |
| `auto` | LLM classifier 决定 | 半自主代理 | 中 |
| `acceptEdits` | 文件编辑自动过，其他弹窗 | 改代码场景 | 中低 |
| `default` | 每步弹窗 | 日常用 | 低 |
| `plan` | 只读，阻断所有写 | 规划 / 学习 | 极低 |
| `bubble` | 决策升级到父 agent | 子 agent 默认 | 取决于父 agent |

### 4.2 三个值得深挖的细节

**① `auto` 模式 = LLM 当 classifier**

- 起一个轻量 LLM 调用
- 输入：紧凑版 tool invocation + 完整对话 transcript
- 输出：allow / deny
- 用途：批处理里"看起来正常但你不想每步点确认"的场景

```mermaid
flowchart LR
    A[tool call] --> B[起 LLM]
    C[对话 transcript] --> B
    B --> D{allow?}
    D -->|是| E[执行]
    D -->|否| F[拒绝 + 解释]
```

**② `bubble` 模式 = 子 agent 的默认**

子 agent 没法自己批"危险"操作。权限请求向上冒泡：

```mermaid
flowchart TB
    S[Sub-agent: 跑 rm -rf] -->|权限请求| P[Parent agent]
    P -->|自己也搞不定| U[用户]
    U -->|拒绝| R[返回: denied]
    U -->|批准| G[执行]
```

防止子 agent 默默 `rm -rf` 用户没看到的东西。

**③ 解析链是严格的、单一通路**

7 个 mode + 一条解析链。所有 tool 走同一个链，**不在 tool 实现里散落 `if (isAllowed)` 检查**。

→ 这意味着你**通过知道当前 mode 就能推理整个系统的安全姿态**——这是设计上的关键决策
→ 反例：很多系统是"每个 tool 自己写权限检查"，结果权限策略散落各处，谁也说不清当前系统到底允不允许什么

---

## 5. 多 Provider 架构 — 一个接口连四个云

Claude Code 通过 4 条不同的基础设施路径调 Claude。Anthropic SDK 给每个云 provider 写了 wrapper class，**对外暴露和直接 API client 一样的接口**。

```mermaid
flowchart TB
    subgraph 选择期
        ENV[环境变量 + config] --> F[getAnthropicClient 工厂]
        F --> C1[Direct API client]
        F --> C2[AWS Bedrock client]
        F --> C3[Vertex AI client]
        F --> C4[Foundry client]
    end
    C1 & C2 & C3 & C4 --> S[存到 STATE]
    S --> Q[Query Loop 永远不关心 provider]
```

**关键点**：
- 启动时 `getAnthropicClient()` 工厂读 env + config，构造对应 client，存到 `STATE`
- 之后所有代码都不再判断 provider 在哪
- **切 Direct API 到 Bedrock = 改环境变量，不改代码**

**类比 web 开发**：
- 经典 adapter pattern / strategy pattern
- 类似 ORM 的 dialect：写一次 SQL，换 MySQL 到 PG 不改业务代码
- 类似 AWS SDK v3：service client interface 统一，后端是不同 HTTP endpoint

**设计哲学**：provider 选择在 startup 确定，query loop 永远不关心。**「边界在 startup 一次性定」原则**——这个原则在 ch2 启动流程里会更明显。

> 注：原页面这 4 个 provider 列在交互式 widget 里，正文没写清单。实际 Claude Code 配置里是 Direct API / AWS Bedrock / Google Vertex AI / Foundry

---

## 6. 构建系统 — feature flag + 动态 require

**关键事实**：Claude Code 用 Bun 的 `bun:bundle` 打包，feature flag 通过 `feature()` 函数实现，**build 时做 dead code elimination**。

### 6.1 核心代码长这样

```ts
// 条件加载，被 feature flag 保护
const reactiveCompact = feature('REACTIVE_COMPACT')
  ? require('./services/compact/reactiveCompact.js')
  : null
```

### 6.2 为什么用 `require` 不用 `import`

**一句话**：动态 `require` 在 flag 为 false 时能被 bundler 整个干掉；动态 `import` 返回 Promise，bundler 必须保留这条调用链。

```mermaid
flowchart TB
    subgraph build_A["用 require（Claude Code 选了这条）"]
        F1[feature = false] --> R1[require 调用]
        R1 --> D1["dead code eliminated<br/>不进 bundle"]
    end
    subgraph build_B["用 import（更常见但更弱）"]
        F2[feature = false] --> I1[import 调用]
        I1 --> P1[返回 Promise]
        P1 --> K1["必须保留<br/>不能消除"]
    end
```

### 6.3 流程总结

```
源代码：    if (feature('FOO')) require('./foo')
                  │
                  ▼
           bun:bundle 编译
                  │
                  ▼
  feature('FOO') 解析为 true/false 字面量
                  │
                  ▼
     false ? require('./foo') : null
                  │
                  ▼
     if (false) require('./foo')   ← 整段被消除
                  │
                  ▼
            进 bundle 的代码：
            （无 foo 模块）
```

### 6.4 一个黑色幽默的彩蛋

早期 npm 发布里 source map 的 `sourcesContent` 字段带了完整 TS 源码。feature flag 把 runtime 代码 strip 干净了，但 source map 里又把它们留下来了——**这就是 Claude Code 源码被公开的来源**。

→ **这整本书本身就是 feature flag 体系的副作用产物**。meta。

### 6.5 Web 开发者类比

- 类似 Webpack 的 `DefinePlugin` + `import()` 静态分析
- 类似 Vite 的 `import.meta.env.DEV` 条件加载
- 实际项目里用得比这粗糙得多（通常 `if (DEV) { import(...) }` 然后指望 bundler tree-shake），很少有人**把条件加载写进语法层面**

---

## 7. 六大抽象怎么连起来

```mermaid
flowchart TB
    M[Memory] -->|作为 system prompt| Q[Query Loop]
    Q -->|调用| T[Tool System]
    T -->|结果回填| Q
    
    K[Tasks] -.递归调用.-> Q
    
    H[Hooks] -.PreToolUse 等 27 事件.- Q
    H -.PreToolUse 等 27 事件.- T
    
    S[State] -.基础设施层 + UI 层.-> Q
    S -.基础设施层 + UI 层.-> T
```

**核心循环（Query Loop ↔ Tool System）**：

```mermaid
flowchart LR
    A[问 LLM] --> B[LLM 决定要不要调 tool]
    B -->|调| C[并发执行]
    C --> D[结果 append 到 context]
    D --> A
    B -->|不调| E[返回 Terminal]
    E --> F[EndReason: 正常/中止/...等 6 种]
```

作者原话："circular dependency is the system's defining characteristic"——**循环依赖是设计核心**。

后续章节就是 zoom into this path：
- ch2 讲**启动**到能跑这条 path 之间发生什么
- ch3 讲 path 读写的 **state 架构**
- ch4 讲 path 里调用的 **API 层**
- ch5+ 讲 path 内部细节

---

## 8. Apply This — 5 个可迁移模式

> 这是 ch01 最值钱的 5 个 takeaway，每个都值得在自己项目里想一遍怎么抄

### 模式 1：Generator Loop Pattern

**一句话**：用 `async generator` 当 agent loop，不用 callback / event emitter。

**得到什么**：
- 天然 backpressure（消费者按自己节奏拉）
- 干净取消（`gen.return()` 一下就停）
- typed terminal state（终止原因是类型系统的一等公民）

**解决什么问题**：callback 风格 agent loop 里，"loop 啥时候算 done、为啥 done" 很难表达清楚。

**代码骨架**：

```ts
type EndReason =
  | { kind: 'completed' }
  | { kind: 'user_abort' }
  | { kind: 'token_budget' }
  | { kind: 'max_turns' }
  | { kind: 'error', err: Error }

async function* agentLoop(
  input: string
): AsyncGenerator<Message, EndReason, void> {
  // ... 用 while (true) 循环
  // ... yield 各种 Message
  // ... return EndReason
}

// 调用方被迫处理 EndReason
for await (const msg of agentLoop(prompt)) {
  render(msg)
}
const reason = await agentLoop(prompt).return; // 类型系统强制
```

---

### 模式 2：Self-Describing Tool Interface

**一句话**：每个 tool 自己声明"我能并发吗""我需要啥权限""我如何 render"，**不要中央 orchestrator**。

**反例**（god object）：

```ts
// 千万别这么写
class ToolOrchestrator {
  async execute(tool: string, input: any) {
    if (tool === 'Read') return this.handleRead(input)
    if (tool === 'Bash') return this.handleBash(input)
    if (tool === 'Edit') return this.handleEdit(input)
    // 加第 11 个 tool 要改这里
  }
}
```

**正例**（self-describing）：

```ts
interface Tool {
  name: string
  schema: JSONSchema
  isReadOnly(): boolean       // 自己声明
  isConcurrencySafe(): boolean // 自己声明
  requiredPermissions(): Permission[]
  render(result: any): UI
  execute(input: any): Promise<Result>
}
```

**解决什么问题**：中央 orchestrator 是 god object，加 tool 要改老代码。Self-describing tools 加第 N+1 个 tool 改 0 处。

**web 类比**：GraphQL field directive / OpenAPI extension / React component prop 校验的升级版。

---

### 模式 3：Separate Infrastructure State from Reactive State

**一句话**：session config / cost / telemetry 放普通 mutable 对象；message history / progress / approval queue 放 reactive store。

```mermaid
flowchart TB
    subgraph REACTIVE["Reactive Store (UI 层)"]
        M1[message history]
        M2[input mode]
        M3[approval queue]
    end
    subgraph PLAIN["Plain Mutable (基础设施层)"]
        M4[cwd]
        M5[model config]
        M6[cost]
        M7[telemetry]
        M8[session id]
    end
```

**解决什么问题**：全部 reactive → 启动时一次性的 state 走订阅开销；全部不 reactive → UI 状态不更新。

**web 类比**：Redux 里区分 "reducers 处理的状态" 和 "module-level constants"，只是更明确地分成两套机制。

---

### 模式 4：Permission Modes, Not Permission Checks

**一句话**：定义 5-7 个命名 mode（plan / default / auto / bypass），所有权限决策通过 mode 解析。

**反例**（散落 if-else）：

```ts
// 千万别这么写
if (mode === 'bypass') return allow()
if (tool === 'Bash' && cmd.startsWith('rm')) return deny()
if (tool === 'Edit' && mode === 'acceptEdits') return allow()
// ... 散落 20 处
```

**正例**（统一 mode 链）：

```ts
const resolution = resolvePermission({
  mode: currentMode,
  tool: toolCall,
  context: conversationTranscript,
})
// 唯一入口
```

**解决什么问题**：权限执行不一致。统一走 mode 链后，**知道当前 mode 就能推理整个系统的安全姿态**。

**web 类比**：RBAC 升级版。RBAC 经常是"每个 endpoint 写 if-else"，这里强制"每个 endpoint 声明 mode，middleware 解析"。

---

### 模式 5：Recursive Agent Architecture via Tasks

**一句话**：sub-agent 是同一个 agent loop 的新实例（独立 message history），**不是特殊代码路径**。

**反例**（特殊路径）：

```ts
// 千万别这么写
class SubAgent {
  // 一堆特殊代码
  // 自己的 message history
  // 自己的错误处理
  // 跟主 agent 行为微妙不一致
}
```

**正例**（递归 generator）：

```ts
const subAgentLoop = agentLoop(subPrompt, {
  messageHistory: newHistory,    // 独立
  toolSet: filteredTools,         // 独立
  permissionMode: 'bubble',       // 升级到父
})
// sub-agent 就是同一个 loop，继承所有保证
```

**解决什么问题**：sub-agent 逻辑偏离主 agent → 行为和错误处理微妙不一致。

**web 类比**：微服务 vs 进程内调用的取舍。Claude Code 选"子 agent 是同一个进程的新 generator"，**用进程内隔离换速度和一致性**。

---

## 9. 如果只能记 5 件事

1. **「控制流 = LLM 推理；副作用 = tool calls」**——agentic CLI 和传统 CLI 的根本区别
2. **整个系统是 1 个 async generator + 6 个抽象**——单一主路径 + 局部放大
3. **Query Loop ↔ Tool System 的循环是设计核心**——所有其他抽象围绕这个循环转
4. **State 故意分两层**：基础设施层不 reactive，UI 层 reactive。**不要给所有 state 加订阅**
5. **权限用 mode 不用 check**——统一解析链比分散检查安全得多

---

## 10. 批判性阅读提示

> 这本书是 **36 个 AI agent 6 小时内生成的**，从一个 npm source map snapshot 反推。具体细节可能有以下问题：

| 风险类型 | 例子 | 怎么办 |
|---|---|---|
| API/字段名过时 | snapshot 是某历史版本，Anthropic 后续重构过 | 用时查实际代码 |
| 「为什么这么设计」是 AI 推断 | 原作者可能有不同意图，AI 反推带投射 | 带着"这是 AI 的解释"的心态读 |
| 数字不一定准确 | 95% 节省、240ms 启动等来自 snapshot 时点 | 不要当 benchmark |
| 统计是 AI 生成的 | "读了 2000 个文件" 是 AI 读 AI 写 AI 校对 | 信结论、疑细节 |

**哪些可信度高**：
- 架构模式（六大抽象、generator loop、两层 state、mode-based permission）——**高**
- 具体实现细节（API 名、字段名、文件结构）——**低**
- 「为什么这么设计」的推理——**中**

读后续章节时遇到"具体 API"建议交叉验证，遇到"设计哲学"可以直接吸收。

---

## 11. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch01 的关系 |
|---|---|---|
| ch02 | 启动到能跑主路径之间的 5 阶段 init | 展开「边界在 startup 一次性定」 |
| ch03 | 两层 state 架构 | 展开 State 抽象 |
| ch04 | API 层（多 provider / 流式 / 错误恢复） | 展开 Query Loop 调用的 API |
| ch05 | Query Loop 内部细节 | 展开 Query Loop 抽象 |
| ch06 | Tool 接口和执行管线 | 展开 Tool System 抽象 |
| ch07 | 并发工具执行 | 展开「工具自描述并发安全」 |

---

## 12. 一句话总结

> **Claude Code = 一个永远在转的 async generator，6 个抽象各司其职，状态故意分两层，权限用 mode 不用 check。**

继续 ch02？
