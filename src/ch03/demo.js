// demo.js — 跑完整 ch03 demo：两层 state 架构全流程
// 对应 ch03 全部 8 节

import { log } from './utils.js';
import * as BS from './bootstrap-state.js';
import { makeStore } from './app-state.js';
import { getDefaultAppState } from './app-state-defaults.js';
import { onChangeAppState } from './on-change.js';
import { buildFullContext, getGitStatus, getUserContext } from './context.js';
import { addToTotalSessionCost, getCostSummary } from './cost.js';

console.log('');
console.log('═'.repeat(70));
console.log('  ch03 demo: Two-Tier State Architecture');
console.log('═'.repeat(70));
console.log('');

// =====================================================================
// 1. Bootstrap State 初始化
// =====================================================================
log('1', 'BOOTSTRAP STATE 初始化（Tier 1，module-scope 单例）', 'yellow');
log('bs', `sessionId:           ${BS.getSessionId()}`);
log('bs', `cwd:                 ${BS.getCwd()}`);
log('bs', `mainLoopModel:       ${BS.getMainLoopModel()}`);
log('bs', `totalCostUSD:        $${BS.getTotalCostUSD()}`);
log('bs', `sessionTrustAccept:  ${BS.getSessionTrustAccepted()}`);
log('bs', `5 latches 初始:      ${JSON.stringify(BS._latchSnapshot())}`);

// 演示 signal
BS.sessionSwitched.subscribe((payload) => {
  log('sig', `sessionSwitched fired: ${JSON.stringify(payload)}`, 'magenta');
});
console.log('');

// =====================================================================
// 2. AppState 创建（带 onChange 桥接）
// =====================================================================
log('2', 'APPSTATE 创建（Tier 2，34 行 reactive store）', 'yellow');
const store = makeStore(getDefaultAppState(), onChangeAppState);

const s0 = store.getState();
log('app', `mainLoopModel:       ${s0.mainLoopModel}  ← 从 bootstrap 注入`);
log('app', `permissionMode:      ${s0.permissionMode}`);
log('app', `messages.length:     ${s0.messages.length}`);
console.log('');

// =====================================================================
// 3. 订阅 AppState 变化（模拟 React 组件）
// =====================================================================
log('3', '订阅 AppState（模拟 React useSyncExternalStore）', 'yellow');
const unsub = store.subscribe((next, prev) => {
  log('react', `re-render triggered (model: ${prev.mainLoopModel} → ${next.mainLoopModel})`, 'magenta');
});
console.log('');

// =====================================================================
// 4. /model 命令流程：5 步数据流
// =====================================================================
log('4', '用户敲 /model claude-sonnet-4（5 步数据流）', 'yellow');
console.log('  ① command handler: store.setState(prev => ({...prev, mainLoopModel: "claude-sonnet-4"}))');
console.log('  ② Object.is 检查: 检测到变化');
console.log('  ③ onChangeAppState 触发:');
store.setState(prev => ({ ...prev, mainLoopModel: 'claude-sonnet-4' }));
console.log('  ④ React subscribers 触发: 上面 [react] 日志');
console.log('  ⑤ 下次 API call:');
log('bs', `  getMainLoopModel() = ${BS.getMainLoopModel()}  ← bootstrap 才是 API client 读的地方`);
console.log('');

// =====================================================================
// 5. Sticky latch 演示
// =====================================================================
log('5', 'STICKY LATCH 演示（5 步看 latch 怎么"粘住"）', 'yellow');
log('latch', `check(active=false)  → ${BS.shouldSendAfkBetaHeader(false)}  (还没激活)`);
log('latch', `check(active=false)  → ${BS.shouldSendAfkBetaHeader(false)}  (还是没激活)`);
log('latch', `check(active=true)   → ${BS.shouldSendAfkBetaHeader(true)}   (第一次激活 → latched=true)`);
log('latch', `check(active=false)  → ${BS.shouldSendAfkBetaHeader(false)}  (已经 latched → 仍然 true)`);
log('latch', `check(active=false)  → ${BS.shouldSendAfkBetaHeader(false)}  (永远 true)`);
log('latch', `5 latch 状态: ${JSON.stringify(BS._latchSnapshot())}`);
console.log('');

// =====================================================================
// 6. Context memoize 演示
// =====================================================================
log('6', 'CONTEXT MEMOIZE 演示（compute once, cache forever）', 'yellow');
const t1 = Date.now();
await buildFullContext();
log('ctx', `第 1 次 buildFullContext: ${Date.now() - t1}ms`);

const t2 = Date.now();
await buildFullContext();
log('ctx', `第 2 次 buildFullContext: ${Date.now() - t2}ms  ← cached`);

const t3 = Date.now();
await getGitStatus();  // 单个
log('ctx', `单独调 getGitStatus:    ${Date.now() - t3}ms  ← cached`);
console.log('');

// =====================================================================
// 7. Cost tracking + Reservoir sampling
// =====================================================================
log('7', 'COST TRACKING + RESERVOIR SAMPLING 演示', 'yellow');
// 模拟 200 个 API 调用，延迟分布：95% 是 100-300ms，5% 是 1-3s
for (let i = 0; i < 200; i++) {
  const isSlow = Math.random() < 0.05;
  const durationMs = isSlow
    ? 1000 + Math.random() * 2000   // 1-3s
    : 100 + Math.random() * 200;     // 100-300ms
  addToTotalSessionCost({
    model: 'claude-sonnet-4',
    costUSD: 0.005,
    durationMs,
  });
}
const summary = getCostSummary();
for (const [model, s] of Object.entries(summary)) {
  log('cost', `${model}:`);
  log('cost', `  cost: $${s.costUSD}  |  calls: ${s.calls}`);
  log('cost', `  p50: ${s.p50_ms}ms  |  p95: ${s.p95_ms}ms  |  p99: ${s.p99_ms}ms`);
}
console.log('');

// =====================================================================
// 8. 触发 permission mode 变化（演示集中式 side effect）
// =====================================================================
log('8', '集中式 side effect 演示：permission mode 变化', 'yellow');
store.setState(prev => ({ ...prev, permissionMode: 'auto' }));
console.log('');

// =====================================================================
// 9. 总结：两层对比
// =====================================================================
log('9', '两层架构对比（详见 ch03 速查表）', 'yellow');
console.log(`
  Tier 1 (Bootstrap)         │  Tier 2 (AppState)
  ─────────────────────────  │  ─────────────────────────
  Module-scope singleton     │  React context
  Mutable through setters    │  Immutable via updater
  Signal pub/sub             │  useSyncExternalStore
  Import time (before React) │  After provider mounts
  DAG leaf (imports nothing) │  Imports types from codebase
  Reset: resetStateForTests  │  Reset: create new store
  API client / cost tracker  │  React components / side effects
`);

unsub();
console.log('');
log('done', '✓ 全部跑完', 'green');
console.log('');
