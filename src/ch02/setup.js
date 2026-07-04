// setup.js — Phase 3: Setup
// 对应 ch02 "Phase 3: Setup (setup.ts)"
//
// 关键：
// - 并行注册所有能力：commands / agents / hooks (snapshot) / plugins
// - 全部 Promise.all
// - hook config 在这里 frozen，session 期间不再读磁盘

import { log, sleep } from './utils.js';
import { STATE } from './state.js';
import { snapshotHooks } from './hooks.js';

export async function setup(_config) {
  log('setup', '开始并行注册', 'magenta');

  // 4 件事并行 —— ~35ms 而不是 4 倍时间
  const [commands, agents, hookSnapshot, plugins] = await Promise.all([
    loadCommands(),
    loadAgents(),
    snapshotHooks(),
    loadPlugins(),
  ]);

  STATE.hookSnapshot = hookSnapshot;
  STATE.capabilities = { commands, agents, hookSnapshot, plugins };

  log('setup', `完成: ${commands.length} cmds, ${agents.length} agts, ${hookSnapshot.entries.length} hooks (frozen), ${plugins.length} plugins`, 'magenta');

  return STATE.capabilities;
}

async function loadCommands() {
  await sleep(8);
  return ['help', 'init', 'compact', 'clear', 'config'];
}

async function loadAgents() {
  await sleep(10);
  return ['general-purpose', 'Explore', 'Plan'];
}

async function loadPlugins() {
  await sleep(5);
  return [];
}
