// build-fetch.js — 2. buildFetch 包装器
// 对应 ch04 "2. buildFetch 包装器 — 一个 UUID 的价值"
//
// 唯一的改动：每个请求 inject x-client-request-id (UUID)
//
// 价值：
// - 客户端 timeout → 看 log 里的 UUID → 找到 server 收到啥没有
// - 排查时间从几小时降到几分钟
//
// 限制：
// - 这个 header 只发到 first-party Anthropic endpoint
//   第三方 provider 可能会拒绝未知 header
//   → 真实代码会判断 provider，只对 direct 发

import { randomUUID } from 'crypto';
import { log } from './utils.js';

export function buildFetch(originalFetch, options = {}) {
  const { force = false } = options;
  const provider = process.env.CLAUDE_CODE_USE_BEDROCK ? 'bedrock'
                 : process.env.CLAUDE_CODE_USE_VERTEX ? 'vertex'
                 : process.env.CLAUDE_CODE_USE_FOUNDRY ? 'foundry'
                 : 'direct';

  return async (url, init = {}) => {
    const headers = new Headers(init.headers || {});

    // 关键约束：只 first-party 注入
    if (force || provider === 'direct') {
      headers.set('x-client-request-id', randomUUID());
    }

    return originalFetch(url, { ...init, headers });
  };
}

// ----- Demo 用的 mock fetch -----
// 真实环境没法真打 Anthropic API，demo 用 mock 验证 UUID 注入
export function makeMockFetch(shouldFail = false) {
  return async (url, init = {}) => {
    await new Promise(r => setTimeout(r, 5));
    const headers = init.headers || {};
    const requestId = headers.get ? headers.get('x-client-request-id') : headers['x-client-request-id'];

    if (shouldFail) {
      throw Object.assign(new Error('Network error'), { code: 'NETWORK' });
    }

    return {
      url,
      ok: true,
      status: 200,
      headers: {
        get: (k) => k === 'x-anthropic-request-id' ? 'srv_' + requestId?.slice(0, 8) : null,
      },
      body: { requestId, url },
    };
  };
}
