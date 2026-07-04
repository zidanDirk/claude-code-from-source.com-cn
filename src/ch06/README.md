# ccfs-ch06-demo

> 对应 https://claude-code-from-source.com/ch06-tools/ 的最小可运行示例
> 配套精读笔记：`../../ch06-tools-精读.md`

## 是什么

ch06 讲 tool system 的"神经系统"——40+ 个 tool 通过 14 步 pipeline 把模型的"想跑 git status"变成真的执行。13 个 JS 文件复现，注释都标 "对应 ch06 xxx"。

## 14 步 Pipeline 速查

```
阶段 1: Validation
  [1/14] Tool Lookup + alias fallback
  [2/14] Abort Check
  [3/14] Zod Validation (inputSchema)
  [4/14] Semantic Validation

阶段 2: Preparation
  [5/14] Speculative Classifier Start (parallel)
  [6/14] Input Backfill (~/ → /home/user/)

阶段 3: Permission
  [7-8/14] Permission Resolution (6 layers)
  [9/14] Permission Denied Handling

阶段 4: Execution + Cleanup
  [10/14] Tool Execution (use original input)
  [11/14] Result Budgeting (per-tool + per-conversation)
  [12/14] PostToolUse Hooks
  [13/14] New Messages
  [14/14] Error Handling (telemetry-safe)
```

## 文件结构

```
src/ch06/src/
├── package.json
├── README.md
├── utils.js                  # 计时/颜色
├── tool-base.js              # Tool interface + buildTool + SAFE_DEFAULTS
├── tool-context.js           # ToolUseContext (God Object)
├── tool-result.js            # ToolResult return type
├── result-budget.js          # 双重预算
├── permission.js             # 6 层权限解析
├── registry.js               # getAllBaseTools + assembleToolPool
├── pipeline.js               # 14 步 pipeline
├── demo.js                   # 6 场景演示
└── tools/
    ├── file-read.js          # Read: 唯一 Infinity
    ├── file-edit.js          # Edit: staleness check + fuzzy match
    ├── bash.js               # Bash: input-dependent safety
    └── grep.js               # Grep: pagination via head_limit
```

## 怎么跑

```bash
cd /Users/zidanzhang/work/hy/claude-code-from-source/src/ch06
npm start
```

## 6 场景演示

| 场景 | 验证内容 |
|---|---|
| 1. Fail-closed defaults | 忘写 isParallelSafe / isReadOnly → 默认 false |
| 2. Input-dependent safety | Bash `ls` vs `rm -rf` 安全性不同 |
| 3. Registry sort-then-concat | 保护 cache breakpoint 位置 |
| 4. 14 步 pipeline | 完整 trace Read + Bash(ls) + Bash(rm) |
| 5. Dual result budget | per-tool 触发 + aggregate 触发 |
| 6. 5 个 Apply This | 速查表 |

## 5 个 Apply This 模式 — 在代码里的位置

| 模式 | 在哪个文件 | 看哪里 |
|---|---|---|
| 1. Fail-closed defaults | `tool-base.js` | `SAFE_DEFAULTS` + `buildTool()` |
| 2. Input-dependent safety | `tools/bash.js` | `isReadOnly(input)` 解析 subcommand |
| 3. Layer permissions | `permission.js` | `resolvePermission` 6 层链 |
| 4. Budget results | `result-budget.js` | `ContentReplacementState` |
| 5. Telemetry-safe errors | `pipeline.js` | `classifyToolError` |

## 跟前面章节的关系

| 章节 | 跟 ch06 的关系 |
|---|---|
| ch01 六大抽象 | ch06 展开 Tool System 抽象 |
| ch05 agent loop | ch05 的 while(true) 在 ch06 是 step 10/14（call()） |
| ch04 API Layer | ch06 的 tool input 是经 queryModel 处理过的 |
| ch07 并发执行 | ch06 提到 isConcurrencySafe，ch07 详细展开 |

## 没实现的部分

| 没做 | 真代码里是什么 |
|---|---|
| 45 个 Tool interface 成员 | demo 只 5 个关键 |
| Zod schema 验证 | demo 用简单 validateInput |
| AST parser for compound bash | demo 用 `&&` 拆分简化 |
| 真实文件系统 staleness | demo 用 mock readFileState |
| Sed simulation | demo 跳过（笔记里有详解） |
| 真实 MCP 加载 | demo 用假数据 |
| 真实 PostToolUse hooks | demo 跳过 |
| 真实 classifier | demo 用同步 allow/deny 简化 |
| 持久化到 ~/.claude/tool-results/ | demo 用 `<persisted-output>` 字符串代替 |

## ch06 vs ch05

| | ch05 | ch06 |
|---|---|---|
| 主题 | Agent loop (heart) | Tool system (nervous) |
| 入口 | `agentLoop` | `executeToolPipeline` |
| 步骤数 | while(true) | 14 步 |
| 状态机 | 11 terminal + 7 continue | 6 permission layers |
| 防御机制 | 4 death-spiral guards | fail-closed defaults + dual budget |
| 核心 takeaway | generator + state machine | 5 key methods + pipeline + sort-then-concat |
