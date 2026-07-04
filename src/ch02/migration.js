// migration.js — Schema migration
// 对应 ch02 "The Migration System" 一节
//
// 关键设计：
// - 每个 migration = function + 版本号
// - idempotent（跑两次结果一样）
// - fast（操作本地小文件）
// - fail-soft：失败 log + 继续，本地配置 availability > consistency

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { log, sleep } from './utils.js';

const MIGRATIONS = [
  { version: 1, up: () => log('mig', 'v1: 初始化 config schema', 'dim') },
  { version: 2, up: () => log('mig', 'v2: 加 sessions 目录', 'dim') },
  { version: 3, up: () => log('mig', 'v3: 改 telemetry 字段', 'dim') },
];

// 真实实现里这里应该是 ~/.claude/.schema-version
const STATE_FILE = '/tmp/.ccfs-ch02-demo-migration-state';

export async function runMigrations() {
  const current = readCurrentVersion();
  const pending = MIGRATIONS.filter(m => m.version > current);

  for (const m of pending) {
    try {
      m.up();
      await sleep(2);
      writeCurrentVersion(m.version);
    } catch (e) {
      log('mig', `v${m.version} failed: ${e.message} (continue anyway)`, 'yellow');
    }
  }

  if (pending.length === 0) {
    log('mig', 'no pending migrations', 'dim');
  }
}

function readCurrentVersion() {
  try {
    if (!existsSync(STATE_FILE)) return 0;
    return parseInt(readFileSync(STATE_FILE, 'utf-8').trim(), 10) || 0;
  } catch {
    return 0;
  }
}

function writeCurrentVersion(v) {
  try {
    writeFileSync(STATE_FILE, String(v));
  } catch {
    // ignore
  }
}
