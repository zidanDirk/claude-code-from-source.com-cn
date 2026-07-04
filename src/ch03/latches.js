// latches.js — Sticky latch
// 对应 ch03 "The Five Sticky Latches"
//
// 三态类型：null = "not evaluated", true = "latched on"
// 一旦 latched 到 true，永远不再变
//
// 目的：保持 prompt cache key 稳定
//   - Claude API 服务端有 prompt cache
//   - cache key 包含 HTTP headers 和 request body 字段
//   - 如果 beta header 在 request N 出现、N+1 消失，cache 失效
//   - 对于 50000+ token 的 system prompt，cache miss 很贵
//   - 所以一旦 latched 到 true，永远保持

export function createLatch(name) {
  let latched = null;  // null | true

  return {
    // 关键：check(featureActive) 是核心接口
    // - 已 latched: 永远 true
    // - 第一次激活: latched = true, return true
    // - 否则 return false
    check(featureActive) {
      if (latched === true) return true;     // 已 latched，永远 true
      if (featureActive) {
        latched = true;                       // 第一次激活，latch 住
        return true;
      }
      return false;                            // 还没激活
    },
    reset() {
      latched = null;
    },
    get value() { return latched; },           // debug 用
    name,                                       // debug 用
  };
}
