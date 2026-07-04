// deps.js — Dependency Injection（4 个 dep，不是 40 个）
// 对应 ch05 "20. Dependency Injection"
//
// 关键设计：
// - 4 个 dep：callModel / compact / microcompact / uuid
// - 故意很窄 → 改实现不会忘改类型
// - 让 refactor 到 pure `step(state, event, config)` reducer 成为可能

import { randomUUID } from 'crypto';

// ----- 默认 production deps -----
export function productionDeps() {
  return {
    callModel: null,     // 由 call-model.js 提供
    compact: null,
    microcompact: null,
    uuid: randomUUID,
  };
}

// ----- Test deps（注入 fake）-----
// 让 demo 可以无网运行
export function makeTestDeps(overrides = {}) {
  return {
    callModel: overrides.callModel || null,
    compact: overrides.compact || null,
    microcompact: overrides.microcompact || null,
    uuid: overrides.uuid || randomUUID,
  };
}
