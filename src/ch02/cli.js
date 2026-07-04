#!/usr/bin/env node
// cli.js — Phase 0: Fast-Path Dispatch (进程入口)
// 对应 ch02 "Phase 0: Fast-Path Dispatch (cli.tsx)"
//
// 关键设计：
// - 尽可能早地决定"需要走完整流程吗？"
// - fast path: dynamic import 单个 handler → 退出，**main.js / init.js 等都不加载**
// - fall through: dynamic import main.js → 走完整 5 phase pipeline
//
// 5 phase: cli → main → init → setup → launcher → query

import { parseArgs, log, T0 } from './utils.js';

const args = parseArgs(process.argv.slice(2));

log('cli', `argv: ${JSON.stringify(process.argv.slice(2))}`, 'dim');

// ---------------------------------------------------------------------------
// Fast paths
// 每个都是：dynamic import 唯一 handler → 退出
// main.js / init.js / setup.js / launcher.js / query.js 都不会被加载
// ---------------------------------------------------------------------------

if (args.flags.has('version')) {
  const { printVersion } = await import('./commands.js');
  await printVersion();
  process.exit(0);
}

if (args.flags.has('help')) {
  const { printHelp } = await import('./commands.js');
  await printHelp();
  process.exit(0);
}

// `mcp list`：list 是子子命令，也是 bare 词，可能出现在 positional 里
if (args.subcommand === 'mcp' && (args.positional[1] === "list" || args.flags.has('list'))) {
  const { listMcp } = await import('./commands.js');
  await listMcp();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Fall through: 需要完整 bootstrap
// 注意：依然是 dynamic import —— static import 会让 main.js 立刻被求值
// ---------------------------------------------------------------------------
log('cli', '无 fast path 命中，进入完整 bootstrap pipeline', 'yellow');
const { bootstrap } = await import('./main.js');
await bootstrap(args);

// 总结
const total = Date.now() - T0;
console.log('');
log('cli', `总耗时: ${total}ms (ch02 预算 300ms)`, 'green');
if (total < 300) {
  log('cli', `余量: ${300 - total}ms`, 'green');
} else {
  log('cli', `超预算 ${total - 300}ms`, 'red');
}
