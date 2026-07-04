# ccfs-ch02-demo

> 对应 https://claude-code-from-source.com/ch02-bootstrap/ 的最小可运行示例
> 配套精读笔记：`../ch02-bootstrap-精读.md`

## 是什么

把 ch02 "启动流程" 拆成 5 个 phase，用 11 个 JS 文件复现。每个文件直接对应文章一节，**注释里都标了「对应 ch02 xxx」**，方便对照原文看。

## 文件结构（一一对应 ch02 的 5 phase）

```
src/ch02/
├── package.json     # npm scripts
├── utils.js         # 共享：计时 / 颜色 / argv 解析
├── state.js         # STATE 单例（ch01 基础设施层）
│
├── cli.js           # ─ Phase 0: Fast-Path Dispatch
│                       argv 早退 + dynamic import
│
├── main.js          # ─ Phase 1: Module-Level I/O
│                       顶层 fire MDM / keychain + bootstrap 编排
│
├── init.js          # ─ Phase 2: Parse and Trust
├── trust.js         #     └ trust boundary 弹窗
├── migration.js     #     └ schema migration
│
├── setup.js         # ─ Phase 3: Setup
├── hooks.js         #     └ hook snapshot (frozen)
│
├── launcher.js      # ─ Phase 4: Launch
├── query.js         #     └ 7 paths 收敛的 query() 抽象
│
└── commands.js      # fast-path handlers (version / help / mcp list)
```

## 怎么跑

```bash
cd /Users/zidanzhang/work/hy/claude-code-from-source/src/ch02

# Fast path：~5ms 退出，不进 main.js
node cli.js --version
node cli.js --help
node cli.js mcp list

# 完整 pipeline：5 phase 全跑
CCFS_NO_TRUST=1 node cli.js -p "fix the bug"

# 详细 timing
DEBUG=1 CCFS_NO_TRUST=1 node cli.js -p "fix the bug"

# 用 npm script（cd 进 ch02 后）
npm run version
npm run help
npm run demo      # = CCFS_NO_TRUST=1 node cli.js -p 'fix the bug'
npm run repl      # = CCFS_NO_TRUST=1 node cli.js
```

## 跑出来会看到什么

**Fast path** (`--version` / `--help` / `mcp list`)：

```
T+   0ms [cli] argv: [ '--version' ]
T+   2ms [cmd] ccfs-ch02-demo v1.0.0
（~5ms 退出，main.js 根本没加载）
```

**完整 pipeline** (`npm run demo`)：

```
T+   0ms [cli] argv: ["-p","fix the bug"]
T+   2ms [cli] 无 fast path 命中，进入完整 bootstrap pipeline
T+   3ms [I/O] fire: MDM 子进程 (顶层启动，async)        ← Phase 1: 顶层 fire
T+   3ms [I/O] fire: keychain 凭证读取 (顶层启动，async)  ← Phase 1: 顶层 fire
T+   7ms [main] bootstrap 开始 (走完整 5 phase)
T+   7ms [init] 开始 (第一次调用)                         ← Phase 2
T+   7ms [init] [safe] 解析命令行 (Commander 等价)
T+  ~9ms [init] [safe] TLS 配置
T+ ~12ms [init] [safe] 主题偏好
T+ ~13ms [init] [safe] telemetry opt-out
T+ ~15ms [mig] no pending migrations
T+ ~15ms [trust] 跳过弹窗 (CCFS_NO_TRUST)               ← Trust Boundary
T+ ~15ms [init] [trusted] 读 PATH / LD_PRELOAD / NODE_OPTIONS
T+ ~17ms [init] [trusted] 读 env config
T+ ~18ms [init] await Phase 1 fire 的 I/O                ← 这里 I/O 已 resolve
T+ ~64ms [I/O] done: keychain
T+ ~84ms [I/O] done: MDM 子进程
T+ ~84ms [init] 完成 (mode=print, prompt="fix the bug")
T+ ~85ms [setup] 开始并行注册                            ← Phase 3
T+ ~93ms [hooks] frozen (2 entries, immutable)
T+ ~95ms [setup] 完成: 5 cmds, 3 agts, 2 hooks, 0 plugins
T+ ~95ms [launcher] 选中路径: print                       ← Phase 4
T+ ~95ms [present] mount: headless
T+ ~95ms [query] 开始循环: "fix the bug"
T+ ~95ms [query] turn 1
T+ ~111ms [msg] assistant_text: I can help with: ...
T+ ~117ms [msg] tool_result: Read: ...
T+ ~117ms [query] turn 2
T+ ~133ms [msg] assistant_text: I have enough context.
T+ ~133ms [launcher] query() 返回: {"kind":"completed","turns":2}
T+ ~133ms [main] bootstrap 结束
T+ ~133ms [cli] 总耗时: 133ms (ch02 预算 300ms)
T+ ~133ms [cli] 余量: 167ms
```

**重点观察**：
- MDM 和 keychain 在 init 跑到那里时（~18ms）**早就 resolve 了**（实际在 ~64ms/~84ms 才打 done，但 await 之前已经完成）
- 关键：init.js 在 ~18ms 触发了 `await Promise.all([mdm, keychain])`，此时两个 promise 都已处于「飞行中」状态，await 几乎瞬间返回
- setup 里 4 个事并行，约 35ms 而不是 4 倍
- 总耗时 ~133ms 远低于 300ms 预算

## 5 个 Apply This 模式 — 在代码里的位置

| 模式 | 在哪个文件 | 看哪里 |
|---|---|---|
| Overlap I/O with init | `main.js` | 顶层 `STATE.mdmPromise = startMDMSubprocess()` |
| Narrow scope early | `cli.js` | 顶部 fast path 三个 if |
| Trust boundary | `trust.js` + `init.js` | `askForTrust()` 在 init 第 2 步 |
| Memoize init | `init.js` | 顶部 `let memoized = null` |
| Capture early input | `cli.js` | `process.argv.slice(2)` 在 dynamic import 之前 |

## 跟 ch02 章节的对应

| ch02 小节 | 对应代码 |
|---|---|
| "The Shape of the Pipeline" | 整个 src/ch02/ 的 5 phase 拆分 |
| "Phase 0: Fast-Path Dispatch" | `cli.js` |
| "Phase 1: Module-Level I/O" | `main.js` 顶层 fire |
| "Phase 2: Parse and Trust" | `init.js` + `trust.js` |
| "The Trust Boundary" | `trust.js` 的弹窗 |
| "The preAction Hook" | `init.js` 的 memoize + 单一调用点 |
| "Phase 3: Setup" | `setup.js` 的 Promise.all |
| "Phase 4: Launch" | `launcher.js` 的 7 paths |
| "The Migration System" | `migration.js` |
| "5 个 Apply This" | 见上表 |

## 没实现的部分（明确标注）

为了「简单易懂」，下面这些没真做，标注下避免误解：

| 没做 | 真代码里是什么 |
|---|---|
| 真读 keychain | 实际调 macOS Keychain API |
| 真启动 MDM | 实际调 `mdmclient` 子进程 |
| 真读 hook 文件 | 实际 `fs.readFileSync('~/.claude/hooks.json')` |
| 真调模型 | demo 里是固定 fake 响应 |
| 真执行 tool | demo 里是固定 mock 结果 |
| 7 条 path 都跑 | demo 只 demo `print` 和默认 `interactive-repl` |
| 真实 ESLint 配置 | 真实代码为了放开顶层 side effect 自定义了 rule |

整体逻辑和性能模式是真的，可以直接对照原文读。
