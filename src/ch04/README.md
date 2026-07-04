# ccfs-ch04-demo

> 对应 https://claude-code-from-source.com/ch04-api-layer/ 的最小可运行示例
> 配套精读笔记：`../ch04-api-layer-精读.md`

## 是什么

ch04 解决"跟 Claude 说话且不被 cache 玩死"。13 个 JS 文件复现，注释里都标 "对应 ch04 xxx"。

## 核心概念 → 文件映射

| ch04 章节 | 文件 | 关键概念 |
|---|---|---|
| 1. 多 Provider 工厂 | `provider-factory.js` | type erasure + dynamic import |
| 2. buildFetch 包装器 | `build-fetch.js` | x-client-request-id UUID |
| 3. System Prompt 边界 | `system-prompt.js` | 动态边界 + DANGEROUS + 2^N |
| 4. 流式 + Watchdog | `stream.js` | 45s warn / 90s abort / fallback |
| 5. Prompt Cache 3 层 | `prompt-cache.js` | ephemeral / 1h / global + MCP 禁用 global |
| 6. queryModel 6 步 | `query-model.js` | 6 步固定顺序编排 |
| 7. Output Token Cap | `token-cap.js` | 8K default / 64K retry / p99 驱动 |
| 8. Yield-based Retry | `retry.js` | 4 种策略 + 流式 retry progress |
| 9. queryHaiku fast path | `query-haiku.js` | 内部操作简化接口 |

## 文件结构

```
src/ch04/
├── package.json
├── README.md
├── utils.js                  # 计时 / 颜色 / token 计数
├── provider-factory.js       # 1. 多 provider 工厂
├── build-fetch.js            # 2. UUID 注入
├── system-prompt.js          # 3. 边界 + DANGEROUS
├── stream.js                 # 4. 流式 + watchdog
├── prompt-cache.js           # 5. 3 层 cache
├── token-cap.js              # 7. output cap
├── retry.js                  # 8. yield-based retry
├── query-model.js            # 6. queryModel 6 步
├── query-haiku.js            # 9. 内部 fast path
└── demo.js                   # 跑全部 9 节
```

## 怎么跑

```bash
cd /Users/zidanzhang/work/hy/claude-code-from-source/src/ch04

# 主 demo
npm start
# 或
node demo.js

# 用其他 provider 跑（演示多 provider 透明）
CLAUDE_CODE_USE_BEDROCK=1 node demo.js
CLAUDE_CODE_USE_VERTEX=1 node demo.js
```

## 跑出来会看到什么

主 demo (`npm start`) 跑 9 节，重点观察：

### 2^N 约束（节 3）

```
cached prefix (前):      60 chars ← global cache scope
per-session suffix (后): 50 chars
boundary: <<<DYNAMIC_BOUNDARY>>>
cache scope: global
```

### 流式 watchdog（节 4，demo 缩短时间）

demo 用 100ms warn / 500ms abort 代替真 45s/90s。看 watchdog 状态机怎么 reset 计时。

### Cache 3 层 + MCP 禁用 global（节 5）

```
stats: {"ephemeral":1,"1h":1,"global":1,"total":3}
—— 关键规则：有 MCP tools 时禁用 global ——
global scope disabled (MCP tools present) → 降级到 ephemeral
stats: {"ephemeral":2,"1h":1,"global":1,"total":4}
```

### Token cap 节省（节 7）

```
default cap:  8000
retry cap:    64000
p99 observed: 4911
naive (32K) → Claude Code (8K): 节省 24000 tokens/请求
naive ratio:  6.5x   |   Claude Code ratio: 1.6x
```

### Yield-based retry（节 8）

```
[retry] Server overloaded (529), retrying in 1000ms... (attempt 1/3)
[retry] Server overloaded (529), retrying in 3000ms... (attempt 2/3)
[result] OK after retries
```

retry progress 是 stream 一部分，不是异常。

## 5 个 Apply This 模式 — 在代码里的位置

| 模式 | 在哪个文件 | 看哪里 |
|---|---|---|
| Cache as architecture constraint | `system-prompt.js` | `buildSystemPrompt` + DANGEROUS 命名 |
| DANGEROUS naming convention | `system-prompt.js` | `DANGEROUS_uncachedSystemPromptSection` |
| Streaming with watchdog | `stream.js` | `streamWithWatchdog` 整体 |
| Yield-based retry | `retry.js` | `withRetry` generator |
| Separate fast path from full | `query-haiku.js` | vs `query-model.js` 对比 |

## 跟前面章节的关系

| 章节 | 跟 ch04 的关系 |
|---|---|
| ch01 六大抽象 | queryModel 是「Tool System 之外的第二大对外交互」 |
| ch02 启动流程 | provider 选择在 setup 阶段写进 STATE |
| ch03 两层 state | getMainLoopModel() 决定 queryModel 调哪个 model |
| ch05 即将 | queryModel 是 query() 的核心，ch05 讲怎么用 stream |

## 没实现的部分

| 没做 | 真代码里是什么 |
|---|---|
| 真的 4 个 SDK | demo 用 `makeMockClient()` 模拟，interface 一致 |
| 真的 SSE | demo 用 async generator 模拟 stream events |
| 真的 tool use 解析 | demo 跳过 input_json_delta 的 O(n²) 问题（但 stream.js 有 `JsonAccumulator` 占位） |
| 真的 prompt cache | demo 用内存 Map + TTL，真实是 Anthropic 服务端 |
| 真的 kill switch | demo 跳过 |
| 真的 OAuth refresh | demo sleep 500ms 代替 |
| 真的 MCP tools 检查 | demo 接受 `hasMcpTools` 参数手工传 |
| 真的 NFC normalize | 跟 ch03 一样，真实代码 `s.normalize('NFC')` |

## ch04 跟 ch02/ch03 的风格差异

| | ch02 启动 | ch03 两层 state | ch04 API Layer |
|---|---|---|---|
| 主题 | 5 phase 启动 | 2 tier state | 9 个 API 概念 |
| 入口 | cli.js fall through | demo.js 顺序 | demo.js 顺序 |
| 关注点 | 时序 + 并行 | 数据归属 + 同步 | 省 cache 钱 + watchdog + retry |
| 副作用演示 | trust 弹窗 / I/O overlap | onChange bridge | retry yield / MCP 禁用 global |
| 数字驱动 | 300ms budget | 80 字段 / 34 行 | p99 = 4911 / 8K cap |
