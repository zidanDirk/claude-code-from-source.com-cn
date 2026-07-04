// bootstrap-state.js — Tier 1: process singleton
// 对应 ch03 "3.1 Bootstrap State — The Process Singleton"
//
// 关键设计：
// 1. 进程启动时 module-scope 创建一次 —— React mount 之前就可用
// 2. STATE 从不导出 —— 所有访问通过 getter/setter 函数
// 3. NFC 归一化所有路径（macOS Unicode 兼容）
// 4. DAG 叶子 —— 不 import React / store / 服务模块
// 5. 5 个 sticky latches（单独模块，latches.js）

import { createSignal } from './signals.js';
import { createLatch } from './latches.js';

// ===== 内部 STATE：从不导出 =====
// 真实代码 ~80 字段，demo 里只列代表性的
const STATE = {
  // ----- Identity & paths -----
  sessionId: 'sess-' + Date.now().toString(36),
  originalCwd: process.cwd(),
  projectRoot: process.cwd(),
  cwd: process.cwd(),

  // ----- Cost & metrics -----
  totalCostUSD: 0,
  totalAPIDuration: 0,
  totalLinesAdded: 0,
  totalLinesRemoved: 0,

  // ----- Telemetry handles (null until init) -----
  meter: null,
  sessionCounter: null,
  costCounter: null,
  tokenCounter: null,

  // ----- Model configuration -----
  mainLoopModel: 'claude-sonnet',
  mainLoopModelOverride: null,  // 由 AppState 的 onChange 写

  // ----- Session flags -----
  isInteractive: true,
  sessionTrustAccepted: false,

  // ----- Cache optimization -----
  cachedClaudeMdContent: null,
  promptCache1hEligible: false,
  systemPromptSectionCache: null,
};

// ===== 5 个 sticky latches =====
// 全部 boolean | null 状态
const latches = {
  afk: createLatch('afkModeHeaderLatched'),
  fast: createLatch('fastModeHeaderLatched'),
  cacheEditing: createLatch('cacheEditingHeaderLatched'),
  thinkingClear: createLatch('thinkingClearLatched'),
  postCompaction: createLatch('pendingPostCompaction'),
};

// ===== Signal =====
// bootstrap 不能 import listener（是 DAG 叶子），所以用 signal
export const sessionSwitched = createSignal();

// =====================================================================
// Identity & paths —— 真实代码 NFC normalize 这里做
// =====================================================================
export const getSessionId = () => STATE.sessionId;
export const getCwd = () => STATE.cwd;
export const getProjectRoot = () => STATE.projectRoot;
export const getOriginalCwd = () => STATE.originalCwd;
export function setProjectRoot(dir) {
  // 真实代码：dir.normalize('NFC')
  STATE.projectRoot = dir;
}

// =====================================================================
// Cost
// =====================================================================
export const getTotalCostUSD = () => STATE.totalCostUSD;
export const getTotalAPIDuration = () => STATE.totalAPIDuration;
export function addCost(usd) { STATE.totalCostUSD += usd; }
export function setTotalCostUSD(v) { STATE.totalCostUSD = v; }

// =====================================================================
// Model
// =====================================================================
export const getMainLoopModel = () =>
  STATE.mainLoopModelOverride ?? STATE.mainLoopModel;
export const getMainLoopModelOverride = () => STATE.mainLoopModelOverride;
export function setMainLoopModelOverride(model) {
  STATE.mainLoopModelOverride = model;
  // emit signal —— 让 concurrentSessions.ts 知道要换 PID 文件
  sessionSwitched.emit({ model });
}

// =====================================================================
// Session flags
// =====================================================================
export const getIsInteractive = () => STATE.isInteractive;
export const getSessionTrustAccepted = () => STATE.sessionTrustAccepted;
export function setSessionTrustAccepted(v) { STATE.sessionTrustAccepted = v; }

// =====================================================================
// Caches
// =====================================================================
export const getCachedClaudeMdContent = () => STATE.cachedClaudeMdContent;
export function setCachedClaudeMdContent(v) { STATE.cachedClaudeMdContent = v; }
export const getPromptCache1hEligible = () => STATE.promptCache1hEligible;

// =====================================================================
// 5 个 sticky latch 访问器
// 真实代码里的命名就是 shouldSendXxxBetaHeader(featureActive)
// =====================================================================
export const shouldSendAfkBetaHeader = (active) => latches.afk.check(active);
export const shouldSendFastModeHeader = (active) => latches.fast.check(active);
export const shouldSendCacheEditingHeader = (active) => latches.cacheEditing.check(active);
export const shouldSendThinkingClearHeader = (active) => latches.thinkingClear.check(active);
export const consumePostCompaction = (active) => latches.postCompaction.check(active);

// debug 用：看 5 个 latch 现在的状态
export function _latchSnapshot() {
  return Object.fromEntries(
    Object.entries(latches).map(([k, v]) => [k, v.value])
  );
}

// =====================================================================
// 测试用 —— ch02 启动时就讲过 reset 模式
// =====================================================================
export function resetStateForTests() {
  STATE.sessionId = 'sess-' + Date.now().toString(36);
  STATE.totalCostUSD = 0;
  STATE.mainLoopModelOverride = null;
  STATE.cachedClaudeMdContent = null;
  for (const l of Object.values(latches)) l.reset();
}
