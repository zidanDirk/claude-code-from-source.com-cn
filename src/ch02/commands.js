// commands.js — Fast-path 命令处理器
// 对应 ch02 "Phase 0: Fast-Path Dispatch"
//
// 全部是 "单函数 + 退出" 的极简 handler
// 由 cli.js 用 dynamic import 加载，**不进 main.js / init.js / setup.js**

import { c, log } from './utils.js';

export async function printVersion() {
  log('cmd', 'ccfs-ch02-demo v1.0.0', 'green');
}

export async function printHelp() {
  console.log(`
${c.bold}ccfs-ch02-demo${c.reset} — Claude Code 启动流程最小 demo（对应 ch02）

${c.yellow}Fast paths（~5ms 退出，不走 5 phase pipeline）:${c.reset}
  --version              显示版本
  --help                 显示帮助
  mcp list               列出 MCP servers

${c.yellow}完整启动（走 cli → main → init → setup → launcher）:${c.reset}
  -p, --print PROMPT     打印模式 (headless，单次 query)
  --resume               恢复 session
  --continue             继续最近 session
  --pipe                 管道模式

${c.yellow}环境变量:${c.reset}
  CCFS_NO_TRUST=1        跳过 trust 弹窗（demo 用）
  DEBUG=1                显示详细 timing
`);
}

export async function listMcp() {
  log('cmd', 'MCP servers: (demo 里没真的实现)', 'green');
}
