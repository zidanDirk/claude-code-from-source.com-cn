// demo-latch.js — 单独演示 sticky latch
// 对应 ch03 "The Five Sticky Latches"

import { log } from './utils.js';
import {
  shouldSendAfkBetaHeader,
  shouldSendFastModeHeader,
  shouldSendCacheEditingHeader,
  shouldSendThinkingClearHeader,
  consumePostCompaction,
  _latchSnapshot,
  resetStateForTests,
} from './bootstrap-state.js';

console.log('\n========== Sticky Latch 演示 ==========\n');

resetStateForTests();
log('init', `5 latches: ${JSON.stringify(_latchSnapshot())}`);
console.log('');

const latches = [
  ['AFK mode',       shouldSendAfkBetaHeader],
  ['Fast mode',      shouldSendFastModeHeader],
  ['Cache editing',  shouldSendCacheEditingHeader],
  ['Thinking clear', shouldSendThinkingClearHeader],
  ['Post-compact',   consumePostCompaction],
];

for (const [name, check] of latches) {
  log('demo', `测试: ${name}`, 'yellow');
  log('chk', `  active=false → ${check(false)}`);
  log('chk', `  active=false → ${check(false)}`);
  log('chk', `  active=true  → ${check(true)}   ← 激活`);
  log('chk', `  active=false → ${check(false)}  ← latched，永久 true`);
  log('chk', `  active=false → ${check(false)}  ← 不会回到 false`);
  console.log('');
}

log('final', `5 latches 状态: ${JSON.stringify(_latchSnapshot())}`, 'green');
log('note', '提示：把 resetStateForTests() 注释掉再跑，看 latch 怎么跨 session 保留', 'dim');
