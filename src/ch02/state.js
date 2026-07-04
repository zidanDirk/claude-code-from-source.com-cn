// state.js — STATE 单例
// 对应 ch01 "State — 基础设施层" + ch02 在 init/setup/launch 全程读写它
//
// 关键：
// - 进程级 mutable 对象
// - 启动后基本不变（不是 reactive store，那个是 UI 层 ch03 讲）
// - 多个 phase 共享这个 STATE

import { c } from './utils.js';

export const STATE = {
  sessionId: 'sess-' + Date.now().toString(36),
  cwd: process.cwd(),
  model: 'claude-sonnet',
  cost: 0,
  turns: 0,
  mode: null,          // 由 init 设置: print/repl/resume/...
  trusted: false,      // 由 init 设置
  hookSnapshot: null,  // 由 setup 设置 (frozen)
  capabilities: null,  // 由 setup 设置
};

export function dumpState(label) {
  const compact = {
    sid: STATE.sessionId.slice(-8),
    mode: STATE.mode,
    trusted: STATE.trusted,
    caps: STATE.capabilities
      ? Object.keys(STATE.capabilities).map(k =>
          `${k}=${Array.isArray(STATE.capabilities[k]) ? STATE.capabilities[k].length : '?'}`)
      : null,
  };
  console.log(`${c.dim}  ${label}: ${JSON.stringify(compact)}${c.reset}`);
}
