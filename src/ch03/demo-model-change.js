// demo-model-change.js — 单独演示 /model 命令的 5 步数据流
// 对应 ch03 "How the Two Tiers Relate" + "Side Effects"

import { log } from './utils.js';
import * as BS from './bootstrap-state.js';
import { makeStore } from './app-state.js';
import { getDefaultAppState } from './app-state-defaults.js';
import { onChangeAppState } from './on-change.js';

console.log('\n========== /model 命令 5 步数据流 ==========\n');

// 1. 初始状态
log('init', '创建 store，初始 model:');
const store = makeStore(getDefaultAppState(), onChangeAppState);
log('app', `  AppState.mainLoopModel:    ${store.getState().mainLoopModel}`);
log('bs',  `  Bootstrap.getMainLoopModel: ${BS.getMainLoopModel()}`);
console.log('');

// 2. 订阅 React 模拟
store.subscribe((next) => {
  log('react', `  → React re-render: 显示 ${next.mainLoopModel}`, 'magenta');
});
log('setup', '已订阅 store（模拟 React）', 'dim');
console.log('');

// 3. 用户敲 /model
log('user', '用户敲: /model claude-sonnet-4', 'yellow');
console.log('');

// 4. 5 步数据流
log('flow', '5 步数据流:');
console.log('  ① command handler:');
console.log('     store.setState(prev => ({...prev, mainLoopModel: "claude-sonnet-4"}))');
console.log('');
console.log('  ② Object.is 检查:');
console.log('     检测到 "claude-sonnet" !== "claude-sonnet-4" → 继续');
console.log('');
console.log('  ③ onChangeAppState(prev, next) 触发:');
store.setState(prev => ({ ...prev, mainLoopModel: 'claude-sonnet-4' }));
console.log('');
console.log('  ④ subscribers 触发:');
console.log('     (上面 [react] 日志就是这一步)');
console.log('');
console.log('  ⑤ 下次 API call:');
log('check', `  API client 读 BS.getMainLoopModel() = ${BS.getMainLoopModel()}`);
console.log('');

// 5. 关键 takeaway
log('takeaway', '关键: UI store 是 "用户选择" 的真值；bootstrap 是 "API client 使用" 的真值', 'green');
log('takeaway', '两者通过 onChangeAppState 同步，不共享引用，不互相 import', 'green');
