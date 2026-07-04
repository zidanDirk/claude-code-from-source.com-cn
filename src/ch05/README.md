# ccfs-ch05-demo

> 对应 https://claude-code-from-source.com/ch05-agent-loop/ 的最小可运行示例
> 配套精读笔记：`../ch05-agent-loop-精读.md`

## 是什么

ch05 是全书**最核心一章**——`query.ts` 的 1,730 行简化到 1 个 skeleton。15 个 JS 文件复现，注释都标 "对应 ch05 xxx"。

**作者原话**：「Start with the skeleton. Add each elaboration only when you hit the problem it solves.」

## 文件结构（一一对应 ch05 各节）

```
src/ch05/
├── package.json
├── README.md
├── utils.js                  # 计时/颜色/token
├── terminal.js               # 11 terminal + 7 continue reasons
├── state.js                  # 10 字段 state + 不可变 reconstruction
├── query-params.js           # LoopParams
├── deps.js                   # QueryDeps DI（4 个 dep）
├── compression.js            # 4 层 context 压缩
├── call-model.js             # mock callModel + fallback
├── streaming-executor.js     # 推测 tool 执行
├── recovery.js               # 5 类错误 escalation ladder
├── withholding.js            # 可恢复错误压住
├── stop-hooks.js             # 强迫模型继续
├── orphaned-results.js       # 协议安全网
├── agent-loop.js             # query() 简化版骨架
└── demo.js                   # 4 个场景
```

## 怎么跑

```bash
cd /Users/zidanzhang/work/hy/claude-code-from-source/src/ch05

# 跑全部 4 个场景
npm start
# 或
node demo.js
```

## 4 个场景

### Scenario 1: Worked Example

复刻 ch05 第 13 节「Fix the bug in auth.ts」3 轮 trace：

```
T+  0ms [loop] start, maxTurns=10, source=repl_main_thread
T+  Xms [model] turn 0: Let me look at the file first.
T+  Yms [tool]   Read({path: 'src/auth/validate.ts'})
T+  Zms [model] turn 1: I see the bug on line 2. Let me fix it.
T+  Wms [tool]   Edit({oldString: ..., newString: ...})
T+  Vms [model] turn 2: Fixed. The null pointer bug is gone.
T+  Vms [hooks]  跑 stop hooks...  ✓ lint pass
T+  Vms [loop]   done: completed (2 turns)
```

### Scenario 2: Recovery from 413

模拟「prompt too long」错误：
- Turn 1 触发 413
- **Withhold** 压住错误（不让 consumer 断）
- **Reactive compact** 一次性补救
- Turn 2 成功

观察 `transition: { reason: 'reactive_compact_retry' }` 这一步。

### Scenario 3: Circuit Breaker

模拟 3 次连续 auto-compact 失败：
- 第 1 次失败 → consecutiveFailures = 1
- 第 2 次失败 → consecutiveFailures = 2
- 第 3 次失败 → consecutiveFailures = 3 → **circuit breaker OPEN**
- Terminal: `prompt_too_long`

这是「250K API call/day 噩梦」的演示版。

### Scenario 4: 7 个 Continue Reasons

展示 7 个 continue reason（state transition 状态机的 7 条边）。

## 核心模式 — 在代码里的位置

| 模式 | 在哪个文件 | 看哪里 |
|---|---|---|
| 1. Generator, not callbacks | `agent-loop.js` | `async function*` |
| 2. Immutable state transitions | `state.js` | `nextState()` |
| 3. Withhold recoverable errors | `withholding.js` | `WithheldBuffer` |
| 4. Layered context management | `compression.js` | `compressIfNeeded()` 4 层顺序 |
| 5. Circuit breakers for retries | `recovery.js` | `DEATH_SPIRAL_GUARDS` |
| 6. Minimal agent skeleton | `agent-loop.js` | 整个文件就 ~150 行骨架 |

## 11 Terminal + 7 Continue Reasons

```
Terminal (loop 退出):              Continue (loop 迭代):
  completed                        next_turn
  aborted_streaming                collapse_drain_retry
  max_turns                        reactive_compact_retry
  token_budget                     max_output_tokens_escalate
  blocking_limit                   max_output_tokens_recovery
  image_error                      stop_hook_blocking
  model_error                      token_budget_continuation
  aborted_tools
  hook_stopped
  stop_hook_prevented
  prompt_too_long
```

## 4 层 Context 压缩顺序（关键）

```
L0: budget     → 总是
L1: snip       → token 超出时
L2: microcompact → token 超出时
L3: collapse   → token 超出时
L4: auto-compact → 实在不行才用
```

**L3 必须在 L4 之前**：否则直接吃颗粒度。

## 4 个 Death Spiral Guard

| Guard | 机制 | 起源 |
|---|---|---|
| `hasAttemptedReactiveCompact` | one-shot flag | 生产事故 |
| `MAX_OUTPUT_RECOVERY = 3` | 硬上限 | 跑死过 |
| Circuit breaker on auto-compact | 3 次失败 | "日烧 250K API call" |
| Skip stop hooks on error | 显式 `return` | error→hook→retry 循环 |

## 跟 ch04 的关系

| ch04 | ch05 |
|---|---|
| 跟 Claude 说话 | 把话说成 agent |
| queryModel 6 步 | query() while(true) |
| stream events | yield Message / Event |
| retry 包装器 | recovery escalation ladder |
| prompt cache | state.messages（cache 后端） |

## 没实现的部分

| 没做 | 真代码里是什么 |
|---|---|
| 1730 行的真 query.ts | demo 是 ~120 行骨架 + 关键 elaboration |
| 真模型调用 | mockCallModel + keyword 路由 |
| 真实 stop hook 加载 | demo 写死 simulateLint |
| Auto-compact 用真 summary | demo 用 fake summary |
| 多 turn 恢复 | recovery.js 有框架，demo 简化为 1-2 步 |
| Thinking blocks 协议 | 简单剥离 (stripThinkingSignatures 占位) |
| 实际 Circuit Breaker 持久化 | 内存 state，跨 session 会重置 |
| OAuth refresh | 1 行 sleep 500 模拟 |

## ch05 vs ch02/ch03/ch04

| | ch02 | ch03 | ch04 | ch05 |
|---|---|---|---|---|
| 主题 | 5 phase 启动 | 2 tier state | API layer | **Agent loop** |
| 复杂度 | 13 files | 13 files | 12 files | **15 files** |
| 入口 | cli.js | demo.js | demo.js | demo.js |
| 核心抽象 | module-level I/O | 34 行 store | 4 provider | async generator skeleton |
| 数字驱动 | 300ms budget | 80 字段 | p99=4911 | **11 terminal + 7 continue** |
| 防御机制 | trust boundary | sticky latch | watchdog | **death spiral guard 4 件** |
