// retry.js — 8. Yield-based Retry
// 对应 ch04 "8. 错误处理与 Retry — Yield 不是异常"
//
// 关键设计：
// - retry 包装器是 async generator
// - retry progress (e.g., "Server overloaded, retrying in 5s...") 是流数据，不是异常
// - 调用方把 retry 当 stream 一部分渲染
// - 4 种 retry 策略：529 / model fallback / thinking downgrade / OAuth 401

import { log, sleep } from './utils.js';

const BACKOFF_MS = [1000, 3000, 5000];  // 1s, 3s, 5s

// ----- 4 种 retry 策略 -----
const strategies = {
  // 529: server overloaded → 等 + 重试，可选降级 fast mode
  529: { backoff: true, canRetry: true },
  'overloaded': { backoff: true, canRetry: true },
  // 401: OAuth token expired → 刷新 + 重试一次
  401: { backoff: false, canRetry: true, refreshToken: true },
  // 其他 4xx: 不可重试
  // 5xx (除 529): 等 + 重试
  500: { backoff: true, canRetry: true },
  502: { backoff: true, canRetry: true },
  503: { backoff: true, canRetry: true },
  504: { backoff: true, canRetry: true },
};

export async function* withRetry(streamFactory, options = {}) {
  const { maxRetries = 3, requestId = 'no-id' } = options;
  let attempt = 0;
  let lastError = null;

  while (attempt < maxRetries) {
    try {
      for await (const event of streamFactory()) {
        yield event;
      }
      return;  // 成功
    } catch (err) {
      lastError = err;
      const strategy = strategies[err.code] || strategies[String(err.code)];

      if (!strategy?.canRetry) {
        yield {
          type: 'SystemAPIErrorMessage',
          message: `Unrecoverable: ${err.message} (code: ${err.code})`,
          requestId,
          attempt,
        };
        throw err;
      }

      if (strategy.refreshToken) {
        yield {
          type: 'SystemAPIErrorMessage',
          message: 'Refreshing OAuth token...',
          requestId,
          attempt,
        };
        await sleep(500);  // 模拟 token refresh
      } else if (strategy.backoff) {
        const backoff = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
        yield {
          type: 'SystemAPIErrorMessage',
          message: `Server overloaded (${err.code}), retrying in ${backoff}ms... (attempt ${attempt + 1}/${maxRetries})`,
          requestId,
          attempt,
        };
        await sleep(backoff);
      }

      attempt++;
    }
  }

  yield {
    type: 'SystemAPIErrorMessage',
    message: `Max retries (${maxRetries}) exceeded: ${lastError?.message}`,
    requestId,
    attempt,
  };
  throw lastError;
}
