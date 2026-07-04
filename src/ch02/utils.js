// utils.js — 共享工具
// 计时、颜色、参数解析、sleep 模拟

// 进程启动时刻，所有 phase 的日志都相对这个时间打点
export const T0 = Date.now();

export const isDebug = process.env.DEBUG === '1';

// ANSI 颜色（让输出有视觉层次）
const codes = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m',
  gray: '\x1b[90m',
};
export const c = codes;

// 打一个时间戳标签，毫秒精度
function ts() {
  const ms = Date.now() - T0;
  return codes.gray + `T+${String(ms).padStart(4, ' ')}ms` + codes.reset;
}

// 统一日志格式：[时间] [tag] msg
export function log(tag, msg, color = 'cyan') {
  console.log(`${ts()} ${codes[color]}[${tag}]${codes.reset} ${msg}`);
}

// 模拟 I/O 等待
export function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// 极简 argv 解析
// 返回 { flags: Set, positional: [], subcommand, keyValue: {} }
export function parseArgs(argv) {
  const flags = new Set();
  const positional = [];
  const keyValue = {};
  let subcommand = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        keyValue[name] = argv[++i];
      } else {
        flags.add(name);
      }
    } else if (a.startsWith('-') && a.length > 1) {
      flags.add(a.slice(1));
    } else {
      if (!subcommand) subcommand = a;
      positional.push(a);
    }
  }
  return { flags, positional, subcommand, keyValue };
}
