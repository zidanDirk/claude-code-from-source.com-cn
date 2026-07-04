// terminal.js — Terminal/Continue reasons 状态机
// 对应 ch05 "16. State Transitions 完整目录"
//
// 11 个 Terminal reasons（loop 退出）：
//   completed / aborted_streaming / max_turns / token_budget
//   blocking_limit / image_error / model_error
//   aborted_tools / hook_stopped / stop_hook_prevented / prompt_too_long
//
// 7 个 Continue reasons（loop 迭代）：
//   next_turn / collapse_drain_retry / reactive_compact_retry
//   max_output_tokens_escalate / max_output_tokens_recovery
//   stop_hook_blocking / token_budget_continuation

// ----- 11 个 Terminal reasons -----
export const TERMINAL_REASONS = [
  'completed',           // 正常完成
  'aborted_streaming',   // 用户在 model streaming 时 abort
  'max_turns',           // 达到 maxTurns 上限
  'token_budget',        // token budget 用尽
  'blocking_limit',      // token 数到 hard limit
  'image_error',         // 不可恢复 media error
  'model_error',         // 不可恢复 API exception
  'aborted_tools',       // 用户在 tool 执行时 abort
  'hook_stopped',        // PreToolUse hook 阻止
  'stop_hook_prevented', // Stop hook 显式 prevent continuation
  'prompt_too_long',     // 全部 recovery 用尽后的 413
];

// ----- 7 个 Continue reasons -----
export const CONTINUE_REASONS = [
  'next_turn',                  // 正常 tool-use 后
  'collapse_drain_retry',       // 413 后 context collapse 排空
  'reactive_compact_retry',     // 413 后 reactive compact 成功
  'max_output_tokens_escalate', // 8K cap hit → 64K
  'max_output_tokens_recovery', // 64K 还 hit → multi-turn recovery
  'stop_hook_blocking',         // Stop hook 返回 blocking error
  'token_budget_continuation',  // Token budget 没满，注入 nudge
];

// ----- Terminal / Continue 构造器 -----
export const Terminal = (reason, extra = {}) => ({ kind: 'terminal', reason, ...extra });
export const Continue = (reason, extra = {}) => ({ kind: 'continue', reason, ...extra });

// ----- 类型判断 helper -----
export const isTerminal = (t) => t?.kind === 'terminal';
export const isContinue = (t) => t?.kind === 'continue';
