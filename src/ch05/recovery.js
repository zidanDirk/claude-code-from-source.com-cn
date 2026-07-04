// recovery.js — 5 类错误的 Escalation Ladder
// 对应 ch05 "12. Error Recovery: Escalation Ladder" + "12.2 Death Spiral Guard"
//
// 5 类错误 + 4 个保险（每个都来自生产事故）：
//   - max output 8K hit → escalate 64K → multi-turn recovery (max 3) → terminal
//   - prompt too long 413 → collapse drain → reactive compact → terminal
//   - auto-compact 连续失败 ≥ 3 → circuit breaker
//   - 各类 model error → model fallback
//   - OAuth 401 → refresh + retry once

import { log } from './utils.js';
import { Terminal, Continue } from './terminal.js';
import { stripThinkingSignatures, shouldFallback } from './call-model.js';
import {
  compressIfNeeded,
  recordAutoCompactFailure,
  recordAutoCompactSuccess,
  shouldStopAutoCompact,
} from './compression.js';

const MAX_OUTPUT_RECOVERY = 3;

// ----- 5 类错误的 Escalation Ladder -----
// 每个返回一个 NextAction（Terminal 或 Continue），由 agent loop 决定怎么走
export async function recover(err, state) {
  switch (err.category) {
    case 'max_output':
      return recoverMaxOutput(err, state);
    case 'prompt_too_long':
      return recoverPromptTooLong(err, state);
    case 'overloaded':
      // 简单 backoff（ch04 讲了 yield-based retry）
      return Continue('next_turn', { backoff: 1000 });
    case 'oauth':
      // OAuth refresh (简化)
      log('recovery', 'refreshing OAuth token...', 'yellow');
      return Continue('next_turn');
    case 'model_error':
      return recoverModelError(err, state);
    case 'image_error':
      return Terminal('image_error');
    default:
      return Terminal('model_error', { error: err.message });
  }
}

// ----- max output recovery -----
async function recoverMaxOutput(err, state) {
  // 1. 升级到 64K（一次性）
  if (!state.maxOutputTokensOverride) {
    log('recovery', 'max output hit → escalate to 64K', 'yellow');
    return Continue('max_output_tokens_escalate', {
      maxOutputTokensOverride: 64_000,
    });
  }
  // 2. multi-turn recovery（最多 3 次）
  if (state.maxOutputTokensRecoveryCount < MAX_OUTPUT_RECOVERY) {
    const next = state.maxOutputTokensRecoveryCount + 1;
    log('recovery', `64K 还 hit → multi-turn recovery (${next}/${MAX_OUTPUT_RECOVERY})`, 'yellow');
    return Continue('max_output_tokens_recovery', {
      maxOutputTokensRecoveryCount: next,
      maxOutputTokensOverride: undefined,  // 清掉
    });
  }
  // 3. 终止
  log('recovery', 'max output recovery 用尽 → terminal', 'red');
  return Terminal('completed', { reason: 'max_output_tokens_exhausted' });
}

// ----- prompt too long recovery -----
async function recoverPromptTooLong(err, state) {
  // 1. collapse drain（永远试一次）
  log('recovery', 'prompt too long → collapse drain retry', 'yellow');
  return Continue('collapse_drain_retry');
}

// ----- model error recovery -----
function recoverModelError(err, state) {
  if (shouldFallback(err, 'claude-sonnet')) {
    log('recovery', `model error → fallback to sonnet`, 'yellow');
    return Continue('next_turn', { fallbackModel: 'claude-sonnet' });
  }
  return Terminal('model_error', { error: err.message });
}

// ----- 4 个 Death Spiral Guard -----
// 1. hasAttemptedReactiveCompact: one-shot flag
// 2. MAX_OUTPUT_RECOVERY = 3: 硬上限
// 3. Circuit breaker on auto-compact: 3 次连续失败
// 4. No stop hooks on error responses: 显式 return
export const DEATH_SPIRAL_GUARDS = {
  ONE_SHOT_REACTIVE_COMPACT: 'hasAttemptedReactiveCompact',
  MAX_OUTPUT_RECOVERY: 3,
  MAX_AUTOCOMPACT_FAILURES: 3,
  SKIP_STOP_HOOKS_ON_ERROR: true,
};

// ----- Check: 这一轮 error response 该不该跑 stop hooks? -----
export function shouldRunStopHooks(err) {
  // 关键 guard #4：error response 不跑 stop hooks
  // 否则 error → hook blocking → retry → error → ... 指数爆炸
  if (!DEATH_SPIRAL_GUARDS.SKIP_STOP_HOOKS_ON_ERROR) return true;
  if (err) return false;
  return true;
}

// ----- Check: reactive compact 还能试吗? -----
export function canAttemptReactiveCompact(state) {
  return !state.hasAttemptedReactiveCompact;
}

// ----- Check: auto-compact circuit breaker -----
export function canAttemptAutoCompact(state) {
  return !shouldStopAutoCompact(state.autoCompactTracking);
}

export { MAX_OUTPUT_RECOVERY };
