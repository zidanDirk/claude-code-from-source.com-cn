# Ch 6 精读笔记 — Tools: From Definition to Execution

> 源：https://claude-code-from-source.com/ch06-tools/
> Part 2: The Core Loop 第二篇。ch05 讲了 agent loop 的"心脏"，ch06 讲"神经系统"——**14 步 pipeline 把模型的"我想跑 git status"变成真的执行**

---

## TL;DR — 30 秒看完这一章

ch05 讲了 1,730 行的 `query()` 心脏。ch06 讲那个心脏怎么驱动**40+ 个 tool**——从模型发 `tool_use` block 到 bash 跑完、文件写完、permission 弹窗关掉，中间要过 **14 步 pipeline**。

读完这一章你会拿到：
1. **Tool interface 的 3 个类型参数** + **45 个成员里哪 5 个关键**
2. **Fail-closed defaults**——忘写的字段默认是安全行为，不是危险行为
3. **14 步 pipeline**（4 个阶段：validate / prepare / permission / execute+cleanup）
4. **assembleToolPool 的 sort-then-concatenate**——**保护 prompt cache 命中的关键**
5. **Per-tool + per-conversation 双重 result budget**——防"thousand cuts"
6. **5 个可抄的 tool system 设计模式**（Apply This）

---

## 1. 全章定位

> 「The tool system is the nervous system. It spans 40+ tool implementations, a centralized registry with feature-flag gating, a 14-step execution pipeline, a permission resolver with seven modes, and a streaming executor that starts tools before the model finishes its response.」

**统一性是设计核心**：
- 无论内置 Bash 还是第三方 MCP server，**走同一套 pipeline**
- 同一套 validation / 权限 / result budget / 错误分类
- **新加 tool 不用动 core**

---

## 2. Tool Interface —— 3 个类型参数

```ts
Tool<Input extends AnyObject, Output, P extends ToolProgressData>
```

| 参数 | 作用 | 双向性 |
|---|---|---|
| `Input` | Zod object schema | ① 生成 API 用的 JSON Schema（让模型知道传啥）② runtime `safeParse` 验证 |
| `Output` | 结果的 TS 类型 | 调用方拿到的 typed result |
| `P` | 进度事件类型 | 流式输出（Bash emit stdout chunks，Grep emit match count，Agent emit sub-agent transcript） |

**`Input` 的双重身份是关键设计** —— 同一份 schema 同时是 API 契约和 runtime validator。**改一次，两边都更新**。

### 2.1 45 个成员里只 5 个关键

| 成员 | 作用 |
|---|---|
| `call()` | 执行 |
| `inputSchema` | 验证 + 解析 |
| `isConcurrencySafe()` | 能不能并发？ |
| `checkPermissions()` | 允许吗？ |
| `validateInput()` | 语义对吗？ |

**其他 40 个**：12 个 rendering 方法 + analytics hooks + search hints —— **都是 UI 和 telemetry 的辅助**。

```mermaid
flowchart LR
    A[Tool Interface<br/>45 members] --> B[5 关键]
    A --> C[40 辅助]
    B --> B1[call]
    B --> B2[inputSchema]
    B --> B3[isConcurrencySafe]
    B --> B4[checkPermissions]
    B --> B5[validateInput]
    C --> C1[12 rendering]
    C --> C2[analytics hooks]
    C --> C3[search hints]
    C --> C4[...]
```

**Web 开发者类比**：
- 类似 React 的 lifecycle 里 `componentDidMount` / `shouldComponentUpdate` / `render` 是关键的，**其他 lifecycle 都是辅助**
- 类似 GraphQL resolver 的签名里 `parent/args/context/info` 4 个参数都是关键

---

## 3. buildTool() —— Fail-Closed Defaults

```ts
const SAFE_DEFAULTS = {
  isEnabled: () => true,
  isParallelSafe: () => false,  // Fail-closed
  isReadOnly: () => false,      // Fail-closed
  isDestructive: () => false,
  checkPermissions: (input) => ({ behavior: 'allow', updatedInput: input }),
}

function buildTool(definition) {
  return { ...SAFE_DEFAULTS, ...definition }  // 用户的定义覆盖默认
}
```

### 3.1 三个 fail-closed 的关键字段

| 字段 | 默认 | 忘写会怎样 |
|---|---|---|
| `isParallelSafe` | `false` | tool 串行执行，**绝不并发** |
| `isReadOnly` | `false` | 被当 write operation 处理 |
| `toAutoClassifierInput` | 空字符串 | auto-mode classifier 跳过，**走通用权限系统**（不绕过） |

**反直觉的设计哲学**：**新 tool 必须是「保守直到显式声明激进」**。忘写 = 安全行为。

**Web 开发者类比**：
- 类似 `Content-Security-Policy: default-src 'self'` —— CSP 默认最严
- 类似 Linux 文件权限 —— umask 默认 022（其他用户只读）
- 类似 SQL 默认 `READ COMMITTED` 隔离级别 —— 不显式改就用安全的

### 3.2 那个"看起来错"的 `checkPermissions` 默认

```ts
checkPermissions: (input) => ({ behavior: 'allow', updatedInput: input }),
```

**默认 `allow`！** —— 看起来像"默认放行所有操作"。

**但作者解释了**：
> 「`checkPermissions` is tool-specific logic that runs **after** the general permission system has already evaluated rules, hooks, and mode-based policies. A tool returning `allow` from `checkPermissions` is saying 'I have no tool-specific objection' — it is **not** granting blanket access.」

```mermaid
flowchart LR
    A[Tool call] --> B[1. 通用权限系统<br/>rules / hooks / mode]
    B --> C[2. Tool-specific checkPermissions]
    C --> D{tool 有反对意见?}
    D -->|否（默认 allow）| E[放行]
    D -->|是| F[deny + 原因]
```

**两层权限的精妙**：通用权限是**主开关**（统一走 mode 链），tool-specific 是**二级细调**（个别 tool 的特殊规则）。**默认 `allow` = 「我不反对通用决策」**。

---

## 4. Concurrency Is Input-Dependent

```ts
isConcurrencySafe(input: z.infer<Input>): boolean
//                                       ^^^^^ 解析后的 input
```

**不是静态的"这个 tool 能不能并发"**——**同一个 tool 不同 input 安全性不同**。

**BashTool 的例子**：
- `ls -la` → read-only + concurrency-safe
- `rm -rf /tmp/build` → write + 不安全

**BashTool 怎么做**：
1. 解析命令
2. 把 compound command 拆成 subcommands
3. 每个 subcommand 分类（`BASH_SEARCH_COMMANDS` / `BASH_READ_COMMANDS` / `BASH_LIST_COMMANDS`）
4. **只有每个 non-neutral subcommand 都安全**，才返回 `true`

**Web 开发者类比**：
- 类似 SQL 解析器：同一个 SQL 接口，参数决定走哪个执行路径
- 类似 React 的 `useMemo` 依赖：依赖不同结果不同

**值得抄的**：**tool registry 别做"这个 tool 永远串行"的静态标记**——浪费。**让 tool 自己根据 input 判断**。

---

## 5. ToolResult Return Type

```ts
type ToolResult<T> = {
  data: T                                          // 主结果
  newMessages?: (UserMessage | AssistantMessage | AttachmentMessage | SystemMessage)[]
  contextModifier?: (context: ToolUseContext) => ToolUseContext
}
```

| 字段 | 作用 | 例子 |
|---|---|---|
| `data` | 主结果，序列化到 API 的 `tool_result` content block | Read 返回文件内容 |
| `newMessages` | 注入额外消息 | AgentTool 注入 sub-agent transcript |
| `contextModifier` | 改 `ToolUseContext` 给后续 tool | `EnterPlanMode` 切到 `plan` mode |

### 5.1 contextModifier 的微妙约束

> 「Context modifiers are only honored for non-concurrency-safe tools; if your tool runs in parallel, **its modifier is queued until the batch completes**.」

```mermaid
flowchart TB
    A[tool batch] --> B{is concurrency-safe?}
    B -->|是| C[并行跑<br/>modifier 排队到 batch 完成]
    B -->|否| D[串行跑<br/>modifier 立即生效]
    D --> E[下个 tool 看到 modifier 效果]
    C --> F[batch 完成后<br/>所有 modifier 按序应用]
```

**为什么**：**并发 tool 改 context 会冲突**。两个 tool 都想改 cwd，谁赢？

**Web 开发者类比**：
- 类似 Redux dispatch 的「纯函数」约束——reducer 必须 deterministic
- 类似数据库 transaction 的「写隔离」——并发写要排队

---

## 6. ToolUseContext —— 不得不的 God Object

**~40 个字段**。**任何合理定义都是 god object**。

**为什么不得不**：
- BashTool 需要：abort controller / file state cache / app state / message history / tool set / MCP connections / 6+ UI callbacks
- **作为独立参数 = 15+ 个位置参数**

**怎么不让它更糟 —— 按 concern 分组**：

```mermaid
flowchart TB
    subgraph C["Configuration (options sub-object)"]
        C1[tool set]
        C2[model name]
        C3[MCP connections]
        C4[debug flags]
    end
    subgraph E["Execution state"]
        E1[abortController]
        E2[readFileState<br/>LRU cache]
        E3[messages<br/>完整对话历史]
    end
    subgraph U["UI callbacks"]
        U1[setToolJSX]
        U2[addNotification]
        U3[requestPrompt]
    end
    subgraph A["Agent context"]
        A1[agentId]
        A2[renderedSystemPrompt<br/>frozen for fork]
    end
```

**子 agent 的隔离**（`createSubagentContext`）—— **每个字段是 share 还是 isolate 都是 lessons learned**：

| 字段 | 子 agent 行为 | 原因 |
|---|---|---|
| `setAppState` | **no-op**（async agent） | async agent 不该改父 UI |
| `localDenialTracking` | **fresh object** | 防 sibling agent 看到别人的 deny 历史 |
| `contentReplacementState` | **cloned from parent** | 共享 budget 但独立计数 |

> 「Each choice encodes a lesson learned from a production bug.」

**Web 开发者类比**：
- 类似 React Context —— 一次传多个值
- 类似 Node.js 的 `req` / `res` object —— god object 但确实需要
- 类似 Kubernetes 的 `Pod` spec —— 字段多，但分组清晰

---

## 7. Registry —— getAllBaseTools() + assembleToolPool()

### 7.1 getAllBaseTools() —— 唯一真理源

```ts
const SleepTool = feature('PROACTIVE') || feature('KAIROS')
  ? require('./tools/SleepTool/SleepTool.js').SleepTool
  : null
```

- 所有 always-present tools 列前面
- 然后是 feature-flag gated tools
- **`feature()` 是 build-time resolve**（ch01 讲过）
- bundler 看到 `feature('FOO') = false` → 整个 `require()` 干掉

**Web 开发者类比**：
- 类似 `import()` 动态加载 + Webpack chunk splitting
- 类似 feature flag 服务（LaunchDarkly）的本地编译时版本

### 7.2 assembleToolPool() —— 关键设计：sort-then-concatenate

**合并内置 + MCP tools 的 4 步**：

1. **Get built-ins**（deny-rule 过滤、REPL mode 隐藏、`isEnabled()` 检查）
2. **Filter MCP tools** by deny rules
3. **Sort each partition alphabetically**
4. **Concatenate built-ins (prefix) + MCP tools (suffix)**

```mermaid
flowchart LR
    A[Built-in tools] --> S1[按 deny rules 过滤]
    S1 --> S2[REPL mode 隐藏]
    S2 --> S3[isEnabled 检查]
    S3 --> SORT1[字典序排序]
    
    M[MCP tools] --> S4[deny rules 过滤]
    S4 --> SORT2[字典序排序]
    
    SORT1 --> CAT[Concatenate<br/>built-ins 在前]
    SORT2 --> CAT
    CAT --> Z[Final tool pool]
```

### 7.3 为什么必须 sort-then-concatenate，**不能** flat sort

> 「The API server places a **prompt-cache breakpoint** after the last built-in tool. A flat sort across all tools would interleave MCP tools into the built-in list, and **adding or removing an MCP tool would shift built-in tool positions, invalidating the cache**.」

```mermaid
flowchart TB
    subgraph A["✅ Sort-then-concatenate (用)"]
        A1[Bash Read Edit Write Grep ...] --> A2[cache breakpoint 在 Grep 后]
        A2 --> A3[MCP A MCP B MCP C ...]
    end
    subgraph B["❌ Flat sort (不用)"]
        B1[Bash A_Bash B Read A_Read C Edit A_Edit D ...] --> B2[cache breakpoint 位置不稳定]
    end
```

**反直觉点**：
- 字典序排序通常"看起来好"——但**这里会破坏 cache**
- 必须把 built-in 整体放在前面，**cache breakpoint 位置稳定**
- 加一个 MCP tool **不影响** built-in 段的 hash

**Web 开发者类比**：
- 类似 HTTP 的 `Vary` header —— 决定 cache key
- 类似 Webpack 的 `splitChunks` —— 长期 cache 的 chunk 必须稳定
- 类似 React 的 `key` 稳定性 —— 重排导致 re-render

---

## 8. 14-Step Execution Pipeline

> 「`checkPermissionsAndCallTool()` is where intent becomes action.」

```mermaid
flowchart TB
    A[tool_use block] --> B[Step 1-4: Validation]
    B --> C[Step 5-6: Preparation]
    C --> D[Step 7-9: Permission]
    D --> E[Step 10-14: Execution + Cleanup]
    E --> F[ToolResult / Error]
    
    B --> B1[1. Tool Lookup<br/>+ alias fallback]
    B1 --> B2[2. Abort Check]
    B2 --> B3[3. Zod Validation]
    B3 --> B4[4. Semantic Validation]
    
    C --> C1[5. Speculative Classifier Start]
    C1 --> C2[6. Input Backfill<br/>~/foo.txt → 绝对路径]
    
    D --> D1[7. PreToolUse Hooks]
    D1 --> D2[8. Permission Resolution]
    D2 --> D3[9. Permission Denied Handling]
    
    E --> E1[10. Tool Execution]
    E1 --> E2[11. Result Budgeting]
    E2 --> E3[12. PostToolUse Hooks]
    E3 --> E4[13. New Messages]
    E4 --> E5[14. Error Handling]
```

### 8.1 Steps 1-4: Validation

| 步 | 做什么 | 关键细节 |
|---|---|---|
| **1. Tool Lookup** | 找 tool 实现 | **alias fallback 到 `getAllBaseTools()`**——支持老 session 的 transcript（tool 被 rename 过） |
| **2. Abort Check** | 检查 abort signal | 防 Ctrl+C 后还跑浪费 |
| **3. Zod Validation** | schema 验证 | 对 deferred tools，error 附 hint 让模型先调 ToolSearch |
| **4. Semantic Validation** | 语义检查 | FileEditTool 拒 no-op edit；BashTool 在有 MonitorTool 时 block 单独 `sleep` |

### 8.2 Steps 5-6: Preparation

| 步 | 做什么 | 关键细节 |
|---|---|---|
| **5. Speculative Classifier Start** | 并行启动 auto-mode classifier | **专为 Bash 加速，省几百 ms** |
| **6. Input Backfill** | 复制 input + 补 derived fields | `~/foo.txt` → 绝对路径；**保留 original 给 transcript 稳定** |

**为什么 Input Backfill 保留 original**：
- Transcript 里显示的是模型给的原 input
- hooks / permissions 看到的是 backfilled 版本
- **不修改模型看到的内容**，但给下游补充信息

### 8.3 Steps 7-9: Permission

```mermaid
flowchart TB
    A[tool call 进 permission] --> B{PreToolUse hook?}
    B -->|有，决定了| C[用 hook 决定]
    B -->|没有 / passthrough| D[canUseTool 链]
    
    D --> D1[Rule matching<br/>3 rule sets]
    D1 --> D2[Tool-specific check]
    D2 --> D3[Mode-based default]
    D3 --> D4{还要 prompt?}
    D4 -->|是| E[Interactive prompt]
    D4 -->|否| F[Auto-mode classifier]
    
    D -->|deny| G[Permission Denied Handler]
    G --> H[PermissionDenied hooks]
    
    C --> I[执行]
    E --> I
    F --> I
```

### 8.4 Steps 10-14: Execution + Cleanup

| 步 | 做什么 | 关键细节 |
|---|---|---|
| **10. Tool Execution** | 调 `call()` | 用 **original input**（不是 backfilled） |
| **11. Result Budgeting** | 超大结果落盘 | 写到 `~/.claude/tool-results/{hash}.txt`，替换成 `<persisted-output>` 预览 |
| **12. PostToolUse Hooks** | 后置 hook | 可改 MCP output 或 block continuation |
| **13. New Messages** | 追加新消息 | sub-agent transcript、system reminder |
| **14. Error Handling** | 错误分类 | telemetry-safe 字符串提取，OTel events |

**Result Budgeting 详解**（11 步）：

```ts
if (result.data.length > tool.maxResultSizeChars) {
  const hash = sha256(result.data)
  await writeFile(`~/.claude/tool-results/${hash}.txt`, result.data)
  result.data = `<persisted-output>
  <path>/Users/x/.claude/tool-results/${hash}.txt</path>
  <preview>${result.data.slice(0, 500)}...</preview>
  </persisted-output>`
}
```

---

## 9. Permission System（ch01 recap + 关键细节）

### 9.1 7 种 mode 速查

| Mode | 行为 |
|---|---|
| `default` | Tool-specific 检查；未识别操作弹窗 |
| `acceptEdits` | 文件编辑自动过；其他操作弹窗 |
| `plan` | 只读——deny 所有写 |
| `dontAsk` | 自动 deny 通常会弹窗的（background agents） |
| `bypassPermissions` | 全放过，不弹窗 |
| `auto` | 用 transcript classifier 决定（feature-flagged） |
| `bubble` | 内部 mode，sub-agent 升级到父 |

### 9.2 Resolution Chain（6 步）

```mermaid
flowchart TB
    A[Permission Resolution] --> B{1. Hook 决定?}
    B -->|是| C[用 hook 决定<br/>final]
    B -->|否| D[2. Rule matching<br/>3 rule sets]
    D --> E[3. Tool-specific check<br/>checkPermissions]
    E --> F[4. Mode-based default<br/>bypass/plan/dontAsk]
    F --> G{5. 还要 prompt?}
    G -->|是| H[Interactive prompt]
    G -->|否| I[6. Auto-mode classifier<br/>两阶段]
    C --> Z
    H --> Z
    I --> Z
    Z[Final allow/deny]
```

### 9.3 Permission Rules 三个 example

```
Bash(git *)              # 任何 git 开头的 bash
Edit(/src/**)            # 只允许 /src 下的 edit
Fetch(domain:example.com) # 只允许从 example.com fetch
```

`ruleContent` 字段做 fine-grained 匹配。无 ruleContent = 匹配该 tool 的所有调用。

### 9.4 `safetyCheck` 变体的 `classifierApprovable` boolean

| 场景 | classifierApprovable | 原因 |
|---|---|---|
| `.claude/` 和 `.git/` edits | `true` | 不寻常但有时合法 |
| Windows path bypass attempts | `false` | 几乎总是对抗性 |

→ **classifierApprovable 是「反 AI 过严」的开关**——告诉 classifier "这个我**允许**你放行"。

### 9.5 Bubble Mode —— Sub-Agent 没有 terminal

```mermaid
flowchart LR
    A[Sub-agent:<br/>想跑 rm] -->|权限请求| B[Bubble mode]
    B -->|propagate up| C[Coordinator<br/>有 terminal]
    C -->|弹窗| D[用户]
    D -->|批准| E[执行]
    D -->|拒绝| F[返回: denied]
```

> 「Sub-agents in coordinator-worker patterns **cannot show permission prompts** — they have no terminal. The `bubble` mode causes permission requests to propagate up to the parent context.」

**Web 开发者类比**：
- 类似微服务的 auth propagation —— 跨服务调用的用户身份往上找
- 类似 React 的 event bubbling —— 事件向上冒泡
- 类似 Kubernetes 的 RBAC impersonation

### 9.6 解析失败时 fail-safe

```ts
// BashTool 的 permission matcher
const match = parseForSecurity(command)
if (parseFailed) return () => true  // fail-safe: 总是让 hook 跑
```

> 「If the command is too complex to parse, **it is too complex to confidently exclude from safety checks**.」

**反直觉点**：**解析失败 → 不放行**（让后续 hook 决定），**不是"宽松处理"**。

**Web 开发者类比**：
- 类似 SQL parser 失败 → 不执行（不是当空查询处理）
- 类似 JSON.parse 失败 → throw（不是当 null）

---

## 10. Tool Deferred Loading

**`shouldDefer: true`** → 发送给 API 时带 `defer_loading: true`：
- 只发 **names + descriptions**，不发完整 schemas
- **减少初始 prompt 尺寸**

**要用 deferred tool** → 模型必须先调 `ToolSearchTool` 加载 schema。

### 10.1 失败模式（设计要点）

> 「calling a deferred tool without loading it causes Zod validation to fail (all typed parameters arrive as strings), and the system appends a **targeted recovery hint**.」

→ **错误信息是 teaching moment**——告诉模型"先调 ToolSearch"。

### 10.2 Cache 收益

> 「tools sent with `defer_loading: true` contribute only their name to the prompt, so **adding or removing a deferred MCP tool changes the prompt by a few tokens rather than hundreds**.」

**deferred tools 是 cache 友好的**——**工具列表变更只影响极小部分 prompt**。

**Web 开发者类比**：
- 类似 React.lazy + Suspense —— 不需要的不加载
- 类似 dynamic import —— 按需加载
- 类似 GraphQL 的 `@defer` directive —— 延迟字段

---

## 11. Result Budgeting —— 双重预算

### 11.1 Per-Tool Size Limits

| Tool | maxResultSizeChars | Rationale |
|---|---|---|
| `BashTool` | 30,000 | 大多数有用输出 |
| `FileEditTool` | 100,000 | diff 可能很大但模型需要 |
| `GrepTool` | 100,000 | 搜索结果 + context lines 加起来大 |
| `FileReadTool` | **Infinity** | 自己 bound by token limits；持久化 = **circular Read loops** |

**FileReadTool 为啥 Infinity**：
- 持久化到磁盘 → 模型用 Read 读持久化文件
- 读出的内容又超过 limit → 再持久化
- **无限循环**

**修法**：FileReadTool 自己 bound —— 用 token 估计 + 在源处截断。

### 11.2 Per-Conversation Aggregate Budget

> 「`ContentReplacementState` tracks an aggregate budget across the entire conversation, **preventing death by a thousand cuts** — many tools each returning 90% of their individual limit can still overwhelm the context window.」

```mermaid
flowchart TB
    A[Tool 1: 27K chars<br/>90% of 30K limit] --> A1[budget counter +27K]
    B[Tool 2: 27K chars<br/>90% of 30K limit] --> A1
    C[Tool 3: 27K chars] --> A1
    A1 --> D{aggregate > 阈值?}
    D -->|是| E[下一个 tool 的结果<br/>也持久化到磁盘]
    D -->|否| F[正常 inline]
```

**两层预算**：
- **Per-tool** 防单 tool 爆炸
- **Per-conversation** 防 thousand cuts

**Web 开发者类比**：
- 类似 Kubernetes `requests`（每 pod）+ cluster-level capacity（总）
- 类似数据库 single query timeout + connection-level timeout
- 类似前端单 chunk 大小限制 + total bundle 大小限制

---

## 12. Individual Tool Highlights

### 12.1 BashTool —— 最复杂的 tool

**做**：
- 解析 compound commands
- 分类 subcommand 为 read / write
- 管理 background tasks
- 检测 image output（magic bytes）
- **sed simulation**（`@simulatedSedEdit`）

#### Compound Command 解析

```ts
splitCommandWithOperators("cd /tmp && mkdir build && ls build")
// → ["cd /tmp", "mkdir build", "ls build"]
```

每个 subcommand 分类：
- `BASH_SEARCH_COMMANDS`（grep / rg / ag / find ...）
- `BASH_READ_COMMANDS`（cat / head / tail / less ...）
- `BASH_LIST_COMMANDS`（ls / tree / pwd ...）
- **Neutral set**（echo / printf）—— **不**让命令变 read-only，**也不**让命令变 write-only

**Compound command read-only** ↔ **所有 non-neutral subcommand 都安全**。

#### Sed Simulation —— "所见即所得"

```mermaid
sequenceDiagram
    participant U as User
    participant D as Permission Dialog
    participant S as Sandbox
    participant T as Tool
    participant F as File

    U->>D: 批准 sed -i 's/old/new/' file.txt
    D->>S: 跑 sed
    S-->>D: 输出新内容
    D->>T: 注入 _simulatedSedEdit = 新内容
    T->>F: 写新内容（直接，不跑 sed）
    Note over F: file 改期间不会变<br/>因为不重新执行 sed
```

> 「This guarantees that **what the user previewed is exactly what gets written** — not a re-execution that might produce different results if the file changed between preview and execution.」

**Web 开发者类比**：
- 类似 CI 的"build once, deploy many"——不在每个 environment 重 build
- 类似 `git apply <patch>` vs `git rebase`——前者确定性，后者依赖状态

### 12.2 FileEditTool —— Staleness Detection

**整合 `readFileState`** —— 跨 conversation 的 LRU file cache（content + timestamp）。

**Edit 之前**：
1. 检查文件**自模型上次读后**是否被改
2. 如果是 stale（被 background process / 其他 tool / 用户改）→ **拒绝，提示模型重读**

```ts
async function call(input) {
  const fileState = readFileState.get(input.file_path)
  if (fileState && fileState.lastModified > fileState.lastRead) {
    throw new Error(
      `File ${input.file_path} was modified after you last read it. ` +
      `Please Read it again before editing.`
    )
  }
  // ... 实际 edit
}
```

**`findActualString()` 的 fuzzy matching**：
- 规范化 whitespace
- 规范化 quote styles
- 模型 trailing space 写错 → 还能匹配

**`replace_all` flag**：
- 开了 → 批量替换
- 不开 + 匹配多个 → 拒绝（模型要提供更多 context）

**Web 开发者类比**：
- 类似 `git diff` 的 "your changes conflict with recent commits"
- 类似 IDE 的 "file changed on disk, reload?"
- 类似 database 的 optimistic locking

### 12.3 FileReadTool —— 唯一 Infinity 的 tool

**能做**：
- 文本文件（with line numbers）
- 图片（base64 multimodal）
- PDFs（`extractPDFPages()`）
- Jupyter notebooks（`readNotebook()`）
- 目录（fallback 到 `ls`）

**阻挡危险 device paths**：
- `/dev/zero`、`/dev/random`、`/dev/stdin`

**macOS screenshot quirk**：
- "Screen Shot" 文件名里是 **U+202F narrow no-break space**，不是普通 space
- Read 工具得处理

**Web 开发者类比**：
- 类似 VSCode 的 file opener —— 多种类型自动 dispatch
- 类似 `multer` 的 file upload handler

### 12.4 GrepTool —— Pagination via head_limit

```ts
default: head_limit = 250
```

- 够用 + 不爆 context
- Truncation 时 response 里加 `appliedLimit: 250` —— **明确告诉模型"用 offset 翻页"**
- `head_limit: 0` = 关掉 limit

**自动排除 6 个 VCS 目录**：
```
.git  .svn  .hg  .bzr  .jj  .sl
```

**为什么**：搜 `.git/objects` 几乎从不是想要的；包文件会爆 token budget。

**Web 开发者类比**：
- 类似 Elasticsearch 的 `from` / `size` pagination
- 类似 SQL 的 `LIMIT` / `OFFSET`
- 类似 React Virtual List 的 "load more" pattern

### 12.5 AgentTool —— Context Modifier 的代表

**做**：spawn sub-agent 跑自己的 query loop。

**`call()` 返回**：
- `newMessages`：sub-agent transcript
- 可选 `contextModifier`：把 state 变更 propagate 给父

**默认 not concurrency-safe** → 多个 Agent call 串行 → 每个 modifier 立即生效。

**Coordinator 模式**：
- `isAgentSwarmsEnabled()` 开启 → 多个 sub-agent 并行
- Modifier 处理逻辑反过来了

**Web 开发者类比**：
- 类似 Celery task + callback
- 类似 Promise.all 完成后 resolve

---

## 13. Tool 和 Message History 的交互

### 13.1 序列化策略

| Tool | 序列化方式 |
|---|---|
| 大多数 | text |
| `FileReadTool` | image content blocks (base64) — multimodal |
| `BashTool` | 检测 image magic bytes，**自动切到 image blocks** |

### 13.2 `newMessages` 的 3 种用途

1. **Agent transcripts**：AgentTool 注入 sub-agent 历史（attachment）
2. **System reminders**：memory tool 注入 system message
   - 模型下轮可见
   - **在 `normalizeMessagesForAPI` 边界被 strip**（不污染 API 实际接收的内容）
3. **Attachment messages**：hook result、额外 context、error details

### 13.3 contextModifier 是**唯一**改后续 tool 环境的方式

> 「The serial-only restriction is enforced by the orchestration layer: **if two concurrent tools both modify the working directory, which wins?**」

**ToolUseContext 在每个 tool call 前 spread-copy** → **直接 mutation 不可能** → **只能通过 modifier 函数**。

```mermaid
flowchart LR
    A[Tool A call] -->|返回 contextModifier| B[复制 context<br/>应用 modifier]
    B --> C[Tool B 看到的是<br/>modified context]
    C -->|返回 contextModifier| D[再复制]
    D --> E[Tool C 看到]
```

**Web 开发者类比**：
- 类似 React 的 `setState(prev => next)` —— 不可变
- 类似 Redux 的 reducer —— 纯函数
- 类似 Git 的 commit —— 不可变历史

---

## 14. Apply This —— 5 个可抄的 Tool System 设计模式

### 模式 1：Fail-Closed Defaults

**一句话**：**新 tool 必须是「保守直到显式声明激进」**。忘写的字段 = 安全行为。

```ts
const SAFE_DEFAULTS = {
  isParallelSafe: () => false,    // 忘写 = 串行
  isReadOnly: () => false,         // 忘写 = 当写
  isDestructive: () => false,
  checkPermissions: (input) => ({ behavior: 'allow', updatedInput: input }),
}
```

**对照**：

| 风格 | 忘写 isReadOnly | 风险 |
|---|---|---|
| **Fail-open**（差） | 默认 `true` | 危险操作被当只读处理 |
| **Fail-closed**（对） | 默认 `false` | 只读被当写处理（顶多多弹个窗） |

**适用**：
- 任何 plugin / extension / tool 系统
- 任何用户可注册 handler 的平台
- 任何"忘配 = 灾难"的配置

### 模式 2：Input-Dependent Safety

**一句话**：**同一个 tool 不同 input 不同安全性**。让 tool 自己根据 parsed input 判断，不要做静态的"这个 tool 永远串行"标记。

```ts
isConcurrencySafe(input) {
  // BashTool: 解析命令，分类每个 subcommand
  if (input.command.startsWith('rm ')) return false
  if (input.command.startsWith('ls ')) return true
  // ...
}
```

**适用**：
- SQL executors（参数决定是否 readonly）
- File system APIs（路径决定权限）
- Shell command parsers
- 任何 tool registry

### 模式 3：Layer Your Permissions

**一句话**：**tool-specific 检查、rule-based 匹配、mode-based 默认、interactive prompt、auto classifier 各管一类**。**单一机制不够**。

```mermaid
flowchart TB
    A[Permission request] --> B[Hook 决定<br/>extension point]
    B --> C[Rule matching<br/>3 rule sets]
    C --> D[Tool-specific<br/>checkPermissions]
    D --> E[Mode-based<br/>plan/bypass/dontAsk]
    E --> F[Interactive prompt<br/>人类判断]
    F --> G[Auto classifier<br/>AI 判断]
    G --> Z[Final]
```

**对照**：

| 单一机制 | 失败场景 |
|---|---|
| 只用 rule matching | 无法处理"linter 找到 3 个错"这种 case-by-case |
| 只用 interactive prompt | 自动化场景无法跑 |
| 只用 auto classifier | 安全风险高 |
| **6 层叠加** | **每层管自己擅长的** |

### 模式 4：Budget Results, Not Just Inputs

**一句话**：**token 限制在输入是标准做法**。**但 tool 结果任意大、跨 turn 累积**。**per-tool 限制防单爆炸，per-conversation 限制防 thousand cuts**。

**两层预算**：

| 层级 | 防什么 | 实现 |
|---|---|---|
| **Per-tool** | 单 tool 爆炸 | `maxResultSizeChars` per tool |
| **Per-conversation** | 累积溢出 | `ContentReplacementState` aggregate tracking |

**对照**：

| 风格 | 100 个 tool × 90% limit | 风险 |
|---|---|---|
| **单层**（per-tool） | 90 × 30K = 2.7M chars | 爆 context window |
| **双层**（per-tool + aggregate） | 早期几个就触发 aggregate limit | 安全 |

### 模式 5：Make Error Classification Telemetry-Safe

**一句话**：**在 minified build 里 `error.constructor.name` 被 mangle**。`classifyToolError()` 提取**最信息丰富的安全字符串**——telemetry-safe messages、errno codes、稳定 error names——**永远不 log 原始 error message 到 analytics**。

**反例**：

```ts
// 差：minified 后 constructor.name 是 'a' / 'b' / 'c'
catch (err) {
  telemetry.track('tool_error', { name: err.constructor.name, msg: err.message })
  // msg 可能含 PII / 路径 / secrets
}
```

**正例**：

```ts
// 对：classify 提取稳定特征
catch (err) {
  const classification = classifyToolError(err)  // { kind: 'ENOENT', path: '/tmp/x', errno: 2 }
  telemetry.track('tool_error', { kind: classification.kind, errno: classification.errno })
  // 永远不传 raw message
}
```

**Web 开发者类比**：
- 类似 Sentry 的 `beforeSend` hook —— filter 敏感数据
- 类似 OpenTelemetry 的 `attributes` vs `events` 区分
- 类似 GDPR 合规的"log minimization"

---

## 15. 如果只能记 5 件事

1. **Tool interface 45 个成员只 5 个关键**——call / inputSchema / isConcurrencySafe / checkPermissions / validateInput；其他都是 UI 和 telemetry
2. **Fail-closed defaults**——忘写 = 安全行为；`checkPermissions` 默认 `allow` 不是"放行"，是"我对通用决策没意见"
3. **14 步 pipeline 分 4 阶段**——validate / prepare / permission / execute+cleanup；**5 步 speculative 启动 auto classifier 省几百 ms**
4. **assembleToolPool 必须 sort-then-concatenate**——cache breakpoint 位置稳定；flat sort 会让加 MCP tool 移动 built-in 位置、bust cache
5. **双重 result budget**——per-tool 防单爆炸，per-conversation 防 thousand cuts；**FileReadTool 是唯一 Infinity 因为持久化 = circular Read loop**

---

## 16. 批判性阅读提示

| 风险 | 例子 | 怎么办 |
|---|---|---|
| 45 个 Tool interface 成员名字 | 实际可能略变 | 5 个关键可信 |
| 14 步 pipeline 的具体 step 名 | 实际可能略调 | **层级结构可信**（validate/prepare/permission/execute） |
| maxResultSizeChars 具体数字 | snapshot 时点 | **量级对**（Bash 30K / Edit 100K / Grep 100K / Read Infinity） |
| `parseForSecurity()` 行为 | 实际 AST parser 实现细节未知 | **原则可信**（fail-safe on parse failure） |
| `safetyCheck.classifierApprovable` 字段 | 实际 schema 可能略变 | **概念可信**（给 classifier 显式放行权） |

**高可信度**：
- Fail-closed defaults 的设计哲学
- 14 步 pipeline 的 4 阶段结构
- sort-then-concatenate 的 cache 保护
- Input-dependent safety
- Sed simulation 的"所见即所得"
- 5 个 Apply This 模式

**中可信度**：
- 具体 step 名字
- maxResultSizeChars 数字
- 6 个 VCS 排除目录

---

## 17. 衔接 — 下一章看什么

| 章节 | 主题 | 跟 ch06 的关系 |
|---|---|---|
| ch07 | Concurrent Tool Execution | 展开 ch05 提到的 `StreamingToolExecutor`，并发 batch 怎么调度 |
| ch08 | Spawning Sub-Agents | 展开 `AgentTool` 怎么 spawn sub-agent（context isolation 详情） |
| ch11 | Memory | 展开 memory tool 怎么用 `newMessages` 注入 system reminders |
| ch12 | Extensibility — Skills and Hooks | 展开 `PreToolUse` / `PostToolUse` hook 的完整设计 |

---

## 18. 一句话总结

> **Tool system = 5 个关键 method + fail-closed defaults + 14 步 pipeline + sort-then-concatenate 保护 cache + 双重 result budget；**新加 tool 忘写的字段 = 安全行为不是危险行为，**这是系统能 scale 到 40+ tool 的根本**。

继续 ch07（Concurrent Tool Execution）？
