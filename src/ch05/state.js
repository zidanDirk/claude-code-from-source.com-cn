// state.js — State 对象（10 字段）+ Immutable Reconstruction
// 对应 ch05 "5. State 对象 —— 10 个字段" + "6. Immutable Transitions in a Mutable Loop"
//
// 关键模式：
// - mutable 变量持有 state
// - 每个 continue 站点构造完整新 state（不是局部 mutate）
// - transition 字段编码"为什么 continue"，是 self-documenting 测试锚点
// - 「啰嗦是 feature」

// ----- 初始 state -----
export function initState(params) {
  return {
    // 1. messages：每轮增长的对话历史
    messages: params.messages || [],

    // 2. toolUseContext：可变 context（tools / abort / agent state / options）
    toolUseContext: {
      tools: params.tools || [],
      abortController: new AbortController(),
      options: {},
    },

    // 3. autoCompactTracking：压缩状态
    autoCompactTracking: {
      turnCounter: 0,
      turnId: 0,
      consecutiveFailures: 0,
      hasCompacted: false,
    },

    // 4. maxOutputTokensRecoveryCount：多 turn 恢复尝试次数（max 3）
    maxOutputTokensRecoveryCount: 0,

    // 5. hasAttemptedReactiveCompact：one-shot guard，防 reactive compact 死循环
    hasAttemptedReactiveCompact: false,

    // 6. maxOutputTokensOverride：升级到 64K 时设
    maxOutputTokensOverride: undefined,

    // 7. pendingToolUseSummary：上一轮 Haiku summary 的 promise
    pendingToolUseSummary: null,

    // 8. stopHookActive：防 blocking retry 重跑 stop hook
    stopHookActive: false,

    // 9. turnCount：单调 counter
    turnCount: 0,

    // 10. transition：上一轮为什么 continue（第一次 undefined）
    transition: undefined,
  };
}

// ----- 不可变 transition（关键模式）-----
// 反例（局部 mutate）：
//   state.messages.push(...); state.turnCount++;
//   → 200 行后没人记得 turnCount 是哪个 transition 涨的
//
// 正例（完整重建）：
//   state = nextState(state, { ...changes, transition: { reason: 'next_turn' } })
export function nextState(state, changes) {
  return {
    ...state,
    ...changes,
    // 自动 bump turn count
    turnCount: (changes.turnCount ?? state.turnCount),
  };
}

// ----- 展示当前 state（debug 用）-----
export function describeState(state) {
  return {
    turn: state.turnCount,
    msgs: state.messages.length,
    transition: state.transition?.reason,
    autoCompactFailures: state.autoCompactTracking.consecutiveFailures,
    hasAttemptedReactiveCompact: state.hasAttemptedReactiveCompact,
    maxOutputRecovery: state.maxOutputTokensRecoveryCount,
    stopHookActive: state.stopHookActive,
  };
}
