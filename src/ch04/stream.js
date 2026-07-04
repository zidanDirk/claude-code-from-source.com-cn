// stream.js — 4. 流式 + Watchdog
// 对应 ch04 "4. 流式 Streaming — 不用 SDK 的高级 API"
//
// 关键设计：
// - 不用 SDK 的 BetaMessageStream（每个 input_json_delta 都 partialParse，O(n²)）
// - 自己累积 chunk → 最后一次 parse
// - Idle watchdog：45s 警告、90s abort、触发非流式 fallback
//   治 TCP 静默死亡：HTTP 200 一到 timeout 就满足，但 body 停了没人管
//
// 真实代码用 fetch + AbortController
// demo 里用 setTimeout 模拟

import { log } from './utils.js';

const IDLE_WARNING_MS = 45_000;
const IDLE_ABORT_MS = 90_000;

// ----- 累积 chunk → 最后一次 parse 的工具 -----
export class JsonAccumulator {
  constructor() {
    this.buffer = '';
    this.parsed = null;
  }
  append(chunk) {
    this.buffer += chunk;
  }
  finalize() {
    // 真实代码：JSON.parse(this.buffer) 一次
    // demo 里简单返回
    this.parsed = this.buffer;
    return this.parsed;
  }
}

// ----- 流式 + Watchdog -----
// options: { requestId, onWarn, onAbort, onFallback, warnMs, abortMs }
export async function* streamWithWatchdog(stream, options = {}) {
  const {
    requestId = 'no-id',
    onWarn,
    onAbort,
    onFallback,
    warnMs = IDLE_WARNING_MS,
    abortMs = IDLE_ABORT_MS,
  } = options;

  let lastChunkTime = Date.now();
  let warnTimer = null;
  let abortTimer = null;
  let aborted = false;

  const resetTimers = () => {
    lastChunkTime = Date.now();
    if (warnTimer) clearTimeout(warnTimer);
    if (abortTimer) clearTimeout(abortTimer);

    warnTimer = setTimeout(() => {
      const idleMs = Date.now() - lastChunkTime;
      log('watchdog', `⚠ stream stalled ${idleMs}ms, requestId=${requestId.slice(0, 8)}`, 'yellow');
      onWarn?.({ idleMs, requestId });
    }, warnMs);

    abortTimer = setTimeout(() => {
      const idleMs = Date.now() - lastChunkTime;
      aborted = true;
      log('watchdog', `✗ stream aborted after ${idleMs}ms idle, requestId=${requestId.slice(0, 8)}`, 'red');
      onAbort?.({ idleMs, requestId });
    }, abortMs);
  };

  resetTimers();

  try {
    for await (const event of stream) {
      if (aborted) break;
      resetTimers();
      yield event;
    }
  } finally {
    if (warnTimer) clearTimeout(warnTimer);
    if (abortTimer) clearTimeout(abortTimer);
  }

  if (aborted) {
    onFallback?.({ requestId });
    throw Object.assign(new Error('Stream aborted by watchdog'), { code: 'WATCHDOG_ABORT' });
  }
}

// ----- 模拟「正常流」「卡住的流」 -----
export function makeHealthyStream(events, delayMs = 10) {
  return (async function* () {
    for (const e of events) {
      await new Promise(r => setTimeout(r, delayMs));
      yield e;
    }
  })();
}

// 模拟「TCP 静默死亡」：开始正常，过段时间不发 chunk
export function makeStalledStream(events, stallAfterMs) {
  return (async function* () {
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      await new Promise(r => setTimeout(r, 10));
      yield e;
    }
    // 之后静默
    await new Promise(r => setTimeout(r, stallAfterMs));
  })();
}
