// prompt-cache.js — 5. Prompt Cache 3 层
// 对应 ch04 "5. Prompt Cache 的 3 层"
//
// 3 层 cache：
// - ephemeral: ~5 分钟，per-session
// - 1h: 1 小时，per-session（sticky latch 锁住）
// - global: 长 TTL，跨 session 跨组织
//   关键规则：有 MCP tools 时禁用 global —— MCP 定义是用户特定的，会切碎 cache

import { log } from './utils.js';

const EPHEMERAL_TTL_MS = 5 * 60 * 1000;     // 5 分钟
const ONE_HOUR_TTL_MS  = 60 * 60 * 1000;     // 1 小时
// global 是长 TTL —— demo 用 1 小时代替

const cache = new Map();

// ----- 写入 cache -----
export function putCache(key, value, scope = 'ephemeral', hasMcpTools = false) {
  let ttl;
  let actualScope = scope;

  switch (scope) {
    case 'ephemeral': ttl = EPHEMERAL_TTL_MS; break;
    case '1h':        ttl = ONE_HOUR_TTL_MS;  break;
    case 'global':
      // 关键：MCP tools 出现时禁用 global
      if (hasMcpTools) {
        log('cache', `global scope disabled (MCP tools present) → 降级到 ephemeral`, 'red');
        ttl = EPHEMERAL_TTL_MS;
        actualScope = 'ephemeral';
      } else {
        ttl = ONE_HOUR_TTL_MS;  // demo 简化：global 也用 1h
      }
      break;
    default:
      throw new Error(`Unknown cache scope: ${scope}`);
  }

  const entry = {
    value,
    scope: actualScope,
    requestedScope: scope,
    createdAt: Date.now(),
    expiresAt: Date.now() + ttl,
    hasMcpTools,
  };
  cache.set(key, entry);
  return entry;
}

// ----- 读 cache -----
export function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

// ----- 统计 -----
export function _cacheStats() {
  const stats = { ephemeral: 0, '1h': 0, global: 0, total: cache.size };
  for (const entry of cache.values()) {
    stats[entry.scope]++;
  }
  return stats;
}

export function _cacheEntries() {
  return Array.from(cache.entries()).map(([k, v]) => ({
    key: k.slice(0, 20),
    scope: v.scope,
    ttlLeft: Math.max(0, v.expiresAt - Date.now()),
  }));
}

export function _clearCache() {
  cache.clear();
}
