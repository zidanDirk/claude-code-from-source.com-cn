// token-cap.js — 7. Output Token Cap (数据驱动)
// 对应 ch04 "7. Output Token Cap — 一个数据驱动的优化"
//
// 关键数据：
// - p99 输出 4,911 tokens
// - 默认 cap = 8,000 (p99 × 1.6)
// - 标准限制 32K / 64K → 8-16x 过度预留
// - 超 cap 占比 < 1%
// - retry 时升到 64K（一次干净重试）

import { countTokens, log } from './utils.js';

const DEFAULT_CAP = 8_000;
const RETRY_CAP = 64_000;
const P99 = 4_911;

export function getDefaultCap() { return DEFAULT_CAP; }
export function getRetryCap() { return RETRY_CAP; }
export function getP99() { return P99; }

// ----- 检查输出是否超 cap -----
export function shouldRetryWithBiggerCap(outputText) {
  const tokens = countTokens(outputText);
  if (tokens >= DEFAULT_CAP) {
    log('cap', `output ${tokens} tokens ≥ ${DEFAULT_CAP} (default cap) → retry with ${RETRY_CAP}`, 'yellow');
    return true;
  }
  return false;
}

// ----- 节省对比 -----
export function compareWithNaive() {
  // 假设每个请求都预留 32K（naive cap）
  const naiveOverReserve = 32_000 - DEFAULT_CAP;  // 24K 多余预留
  const naiveRatio = 32_000 / P99;                 // 6.5x
  const claudeCodeRatio = DEFAULT_CAP / P99;       // 1.6x
  return {
    naive_overreserve_tokens: naiveOverReserve,
    naive_to_p99_ratio: naiveRatio.toFixed(1) + 'x',
    claude_code_to_p99_ratio: claudeCodeRatio.toFixed(1) + 'x',
    savings_per_request: naiveOverReserve,
  };
}
