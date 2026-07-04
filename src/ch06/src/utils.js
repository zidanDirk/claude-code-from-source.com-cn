// utils.js — 共享工具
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
  console.log(`${codes.gray}T+${String(ms).padStart(4, ' ')}ms${codes.reset} ${codes[color]}[${tag}]${codes.reset} ${msg}`);
}
export function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
export function countTokens(s) { return s ? Math.ceil(s.length / 4) : 0; }
