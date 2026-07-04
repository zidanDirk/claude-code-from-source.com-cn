// app-state.js — Tier 2: reactive store (the 34-line implementation)
// 对应 ch03 "3.2 AppState — The Reactive Store"
//
// Zustand without the library.
// 4 个动作：getState / setState (updater only) / subscribe / onTransition
//
// 关键设计：
// - updater function pattern：setState(prev => next)，不是 setState(newValue)
// - Object.is 检查：引用相同就 no-op，subscriber 不触发
// - onTransition 在 subscriber 之前触发 —— 用于 cross-tier side effect
// - 同步 listener 通知
//
// 34 行的意义：在 state management bug 能亏钱的系统里，透明度 > 库

export function makeStore(initial, onTransition) {
  let current = initial;
  const subs = new Set();

  return {
    getState: () => current,

    setState: (updater) => {
      const next = updater(current);
      // Object.is 检查：相同引用就跳过整个 pipeline
      if (Object.is(next, current)) return;

      const prev = current;
      current = next;

      // onTransition 在 subscriber 之前触发
      // 这就是 onChangeAppState hook 接入的位置（见 on-change.js）
      if (onTransition) onTransition(prev, next);

      for (const cb of subs) cb(next, prev);
    },

    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}
