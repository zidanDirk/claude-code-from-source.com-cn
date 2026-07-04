// signals.js — Minimal pub/sub
// 对应 ch03 "The Signal Pattern"
//
// 为什么用 signal 而不直接 import listener？
// 因为 bootstrap-state 是 DAG 叶子，不能 import 服务模块
// 所以 bootstrap 只能 emit signal，让别人来 subscribe
//
// 真实代码：`sessionSwitched` signal 只有一个订阅者 (concurrentSessions.ts)

export function createSignal() {
  const subs = new Set();
  return {
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);  // 返回 unsubscribe
    },
    emit(payload) {
      for (const cb of subs) cb(payload);
    },
    get size() { return subs.size; },
  };
}
