// main.js — Phase 1: Module-Level I/O + bootstrap orchestrator
// 对应 ch02 "Phase 1: Module-Level I/O (main.tsx)" —— ch02 性能最关键的一节
//
// 核心思想：
// JS 引擎在求值 module 时 CPU 忙 / I/O 闲
// 顶层 fire 慢操作，让它和 import 树评估同时跑
// 138ms 的 import 评估期间，mdm 和 keychain 在后台跑
// 等真用时（await），早就 resolve 了

import { log, sleep } from './utils.js';
import { STATE } from './state.js';

// ---------------------------------------------------------------------------
// 顶层 side effect：立刻 fire 慢操作
// 在 import 树评估期间（~138ms）这两个 promise 在飞
// ---------------------------------------------------------------------------
STATE.mdmPromise = startMDMSubprocess();
STATE.keychainPromise = readKeychainCredentials();

// ---------------------------------------------------------------------------
// 接下来 dynamic import init / setup / launcher
// 这条 import 链会花时间评估
// 但 mdmPromise / keychainPromise 已经在后台跑了
// ---------------------------------------------------------------------------
const { init } = await import('./init.js');
const { setup } = await import('./setup.js');
const { launch } = await import('./launcher.js');

async function startMDMSubprocess() {
  log('I/O', 'fire: MDM 子进程 (顶层启动，async)', 'green');
  await sleep(80);
  log('I/O', 'done: MDM 子进程', 'green');
  return { mdmEnforced: true, orgId: 'demo-org' };
}

async function readKeychainCredentials() {
  log('I/O', 'fire: keychain 凭证读取 (顶层启动，async)', 'green');
  await sleep(60);
  log('I/O', 'done: keychain', 'green');
  return { token: 'sk-ant-demo-***' };
}

// ---------------------------------------------------------------------------
// bootstrap 入口（被 cli.js dynamic import 后调用）
// ---------------------------------------------------------------------------
export async function bootstrap(args) {
  log('main', 'bootstrap 开始 (走完整 5 phase)', 'green');

  // Phase 2: parse + trust
  const config = await init(args);

  // Phase 3: 并行注册
  await setup(config);

  // Phase 4: launch (7 paths → 1 query)
  await launch(config);

  log('main', 'bootstrap 结束', 'green');
}
