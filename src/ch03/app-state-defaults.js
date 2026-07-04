// app-state-defaults.js — Default AppState
// 对应 ch03 "3.3 How the Two Tiers Relate" —— bootstrap 流向 AppState
//
// 启动时调用一次：getDefaultAppState() 把 bootstrap state 注入到 AppState

import {
  getMainLoopModel,
  getSessionId,
  getIsInteractive,
  getSessionTrustAccepted,
} from './bootstrap-state.js';

export function getDefaultAppState() {
  return {
    // 从 bootstrap 读的初始值
    sessionId: getSessionId(),
    mainLoopModel: getMainLoopModel(),
    isInteractive: getIsInteractive(),
    sessionTrustAccepted: getSessionTrustAccepted(),

    // UI 自己的初始值
    verbose: false,
    expandedView: false,
    permissionMode: 'default',
    settings: {},
    messages: [],
    inputMode: 'prompt',
    approvalQueue: [],
    progress: null,
  };
}
