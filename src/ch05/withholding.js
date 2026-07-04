// withholding.js — Withholding Pattern
// 对应 ch05 "11. Withholding Pattern（可恢复错误先压住）"
//
// 关键洞察：
// - SDK consumer (Cowork / desktop app) 遇到 error field 就断连
// - 如果 yield 一个 413 然后 reactive compact 成功 → consumer 断了没人听
// - 恢复成功也白烧钱
//
// 修法：可恢复错误压住到内部 buffer，让 recovery 跑
// 所有 recovery 失败才 surface 这个 error

import { log } from './utils.js';

// ----- 哪些 error 应该 withhold -----
const WITHHOLDABLE_CATEGORIES = new Set([
  'prompt_too_long',
  'max_output',
  'image_error',
]);

export function shouldWithhold(err) {
  if (!err) return false;
  if (!err.recoverable) return false;
  return WITHHOLDABLE_CATEGORIES.has(err.category);
}

// ----- 压住 error 到内部 buffer -----
// agent loop 用这个数组收集 withheld 错误
export class WithheldBuffer {
  constructor() {
    this.errors = [];
  }
  add(err) {
    this.errors.push(err);
    log('withhold', `压住 ${err.category} 错误 (共 ${this.errors.length} 个 withheld)`, 'yellow');
  }
  flush() {
    if (this.errors.length === 0) return null;
    // 把所有压住的错误 surface 出去
    const flushed = this.errors;
    this.errors = [];
    return flushed;
  }
  get count() { return this.errors.length; }
}
