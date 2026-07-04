// on-change.js — Centralized side effects bridge
// 对应 ch03 "3.4 Side Effects: onChangeAppState"
//
// 关键设计：
// - 任何 setState 都会触发这里的 onChange
// - 通过 diff 决定触发什么 cross-tier 副作用
// - 之前 6/8 的 permission sync 路径都是分散的，导致 drift
//   （Shift+Tab、dialog、slash command、rewind、bridge callback 各管各的）
// - 集中后是「structural coverage」—— 任何 mutation 都会走这里
//
// 关键模式：Observer 模式应用在 state diff 粒度，而不是单个 event 粒度
// 优势：side effect 数量增长慢于 mutation site 数量

import {
  setMainLoopModelOverride,
  setSessionTrustAccepted,
  setCachedClaudeMdContent,
  // 真实代码会 import 很多 bootstrap setter
  // 这里只 demo 几个有代表性的
} from './bootstrap-state.js';

export function onChangeAppState(prev, next) {
  // -------- 1. Model 变化：同步到 bootstrap（API client 用） --------
  if (prev.mainLoopModel !== next.mainLoopModel) {
    console.log(`  [onChange] mainLoopModel: ${prev.mainLoopModel} → ${next.mainLoopModel}`);
    console.log(`             → setMainLoopModelOverride() (bootstrap 同步)`);
    setMainLoopModelOverride(next.mainLoopModel);
    // 真实代码还会：
    //   updateSettingsForSource() // 持久化到 settings.json
    //   通知 CCR (Claude Code Remote) session
  }

  // -------- 2. Session trust 变化：bootstrap 也跟着 --------
  if (prev.sessionTrustAccepted !== next.sessionTrustAccepted) {
    console.log(`  [onChange] sessionTrustAccepted: ${prev.sessionTrustAccepted} → ${next.sessionTrustAccepted}`);
    setSessionTrustAccepted(next.sessionTrustAccepted);
  }

  // -------- 3. Settings 变化：清凭证缓存 --------
  if (prev.settings !== next.settings) {
    console.log(`  [onChange] settings changed, clear credential cache`);
    // 真实代码：clearCredentialCache() / reapplyEnvVars()
  }

  // -------- 4. Verbose 切换：持久化到 global config --------
  if (prev.verbose !== next.verbose) {
    console.log(`  [onChange] verbose: ${prev.verbose} → ${next.verbose}, persist`);
    // persistToGlobalConfig({ verbose: next.verbose })
  }

  // -------- 5. Permission mode 变化：同步到 CCR --------
  // 这是 ch03 重点讲的"之前 6/8 路径 drift"的修复
  if (prev.permissionMode !== next.permissionMode) {
    console.log(`  [onChange] permissionMode: ${prev.permissionMode} → ${next.permissionMode}`);
    console.log(`             → sync to remote (CCR) — single source of truth`);
    // syncPermissionModeToCCR(next.permissionMode)
  }
}
