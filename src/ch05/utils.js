// utils.js — 共享工具：计时 / 颜色 / token 计数

const T0 = Date.now();

const codes = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m',
  gray: '\x1b[90m',
};
export const c = codes;

export function log(tag, msg, color = 'cyan') {
  const ms = Date.now() - T0;
  const ts = codes.gray + `T+${String(ms).padStart(4, ' ')}ms` + codes.reset;
  console.log(`${ts} ${codes[color]}[${tag}]${codes.reset} ${msg}`);
}

export function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// 粗略 token 计数：4 chars ≈ 1 token
export function countTokens(text) {
  if (!text) return 0;
  return Math.ceil((text.length || 0) / 4);
}
