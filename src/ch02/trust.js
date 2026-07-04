// trust.js — Trust Boundary 弹窗
// 对应 ch02 "The Trust Boundary" 一节（ch02 最核心的安全概念）
//
// 关键：
// - 不是 "用户信 Claude Code"，是 "Claude Code 信环境"
// - 恶意 .bashrc 可以设 LD_PRELOAD 注入代码到每个子进程
// - 弹窗让用户显式同意在「可能被别人配置过」的目录里跑
//
// 11 个 trust-sensitive 操作分类（ch02 列的 10 个里挑重点）：
//   信任前 OK：TLS 配置 / 主题 / telemetry opt-out
//   信任后才 OK：PATH / LD_PRELOAD / NODE_OPTIONS / git 命令

import readline from 'readline/promises';
import { stdin, stdout } from 'process';
import { log, c } from './utils.js';

export async function askForTrust(cwd) {
  // demo / CI 友好：非 TTY 或环境变量就跳过
  if (process.env.CCFS_NO_TRUST === '1' || !stdin.isTTY) {
    log('trust', `跳过弹窗 (CCFS_NO_TRUST 或非 TTY)，自动信任`, 'yellow');
    return true;
  }

  console.log('');
  log('trust', '┌─────────────────────────────────────────────────────┐', 'yellow');
  log('trust', '│ 信任当前工作目录?                                   │', 'yellow');
  log('trust', `│ cwd: ${cwd}`, 'yellow');
  log('trust', '│ 信任后将读 PATH / LD_PRELOAD / NODE_OPTIONS 等       │', 'yellow');
  log('trust', '│ 这些可能被 .bashrc / .env 等攻击面污染               │', 'yellow');
  log('trust', '└─────────────────────────────────────────────────────┘', 'yellow');

  const rl = readline.createInterface({ input: stdin, output: stdout });
  const answer = await rl.question(`${c.yellow}信任当前目录? (y/n) ${c.reset}`);
  rl.close();

  const trusted = answer.trim().toLowerCase() === 'y';
  log('trust', trusted ? '用户同意' : '用户拒绝', trusted ? 'green' : 'red');
  return trusted;
}
