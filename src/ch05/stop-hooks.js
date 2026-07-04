// stop-hooks.js — Stop Hooks：强迫模型继续
// 对应 ch05 "15. Stop Hooks"
//
// 关键设计：
// - Model 说"我做完"时跑 stop hooks
// - Hooks 评估是不是真做完
// - 返回 blocking error → append 到 messages → loop 继续
// - preventContinuation → 立即 terminal

import { log } from './utils.js';
import { Terminal, Continue } from './terminal.js';

// ----- 跑 stop hooks -----
// 真实代码：跑用户配置的 hook pipeline（lint / typecheck / memory extraction）
// demo 简化：固定跑一个 "lint check"
export async function runStopHooks(state) {
  log('hooks', '跑 stop hooks...');

  // 防止 blocking retry 重跑同一个 hook
  if (state.stopHookActive) {
    log('hooks', '  stop hook 已经在跑，跳过', 'dim');
    return { blocking: null, prevented: false };
  }

  // 模拟 hook：linter 发现 1 个 blocking error
  const blocking = simulateLint(state);
  if (blocking.length > 0) {
    log('hooks', `  ✗ linter 找到 ${blocking.length} 个 blocking errors`, 'red');
    for (const e of blocking) log('hooks', `    - ${e}`, 'red');
    return { blocking, prevented: false };
  }

  log('hooks', '  ✓ lint pass', 'green');
  return { blocking: null, prevented: false };
}

// ----- 模拟 linter -----
// demo：第 3 轮后假装有 linter 错
function simulateLint(state) {
  if (state.turnCount >= 3) {
    return ['unused import (line 1)', 'missing return type (line 42)'];
  }
  return [];
}

// ----- 转换 stop hook 结果成 NextAction -----
export function stopHookToNextAction(result) {
  if (result.prevented) {
    log('hooks', '  preventContinuation → terminal', 'red');
    return Terminal('stop_hook_prevented');
  }
  if (result.blocking) {
    return Continue('stop_hook_blocking', { stopHookActive: true });
  }
  return null;  // 不 continue，让 loop 自然结束
}
