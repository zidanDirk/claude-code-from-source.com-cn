// result-budget.js — 双重 Result Budget
// 对应 ch06 "11. Result Budgeting —— 双重预算"
//
// 两层预算：
// - Per-tool: 防单 tool 爆炸
// - Per-conversation: 防 thousand cuts（多个 tool 累积）
//
// FileReadTool 是唯一 Infinity —— 因为持久化 = circular Read loop

import { log, countTokens } from './utils.js';

// Per-tool 限制
const PER_TOOL_LIMITS = {
  Bash: 30_000,
  Edit: 100_000,
  Grep: 100_000,
  Read: Infinity,  // 关键例外
};

export function getToolLimit(toolName) {
  return PER_TOOL_LIMITS[toolName] ?? 30_000;
}

// Per-conversation 聚合 budget
export class ContentReplacementState {
  constructor(threshold = 200_000) {
    this.aggregate = 0;
    this.threshold = threshold;
    this.replacements = [];
  }
  
  // 检查 + 替换超大结果
  applyBudget(toolName, data) {
    const perToolLimit = getToolLimit(toolName);
    let result = data;
    let replaced = false;
    
    // 1. Per-tool 限制
    if (typeof data === 'string' && data.length > perToolLimit) {
      result = `<persisted-output>\n  Tool: ${toolName}\n  Original size: ${data.length} chars\n  Preview: ${data.slice(0, 500)}...\n</persisted-output>`;
      replaced = true;
      log('budget', `per-tool limit hit: ${toolName} (${data.length} > ${perToolLimit})`, 'yellow');
    }
    
    // 2. Per-conversation 限制
    const size = typeof result === 'string' ? result.length : JSON.stringify(result).length;
    this.aggregate += size;
    if (this.aggregate > this.threshold) {
      log('budget', `aggregate limit hit: ${this.aggregate} > ${this.threshold}`, 'red');
      // 真实代码：把结果写到 ~/.claude/tool-results/{hash}.txt
      // demo 简化：直接 replace
      if (!replaced) {
        result = `<persisted-output-aggregate>\n  Total: ${this.aggregate} chars\n  Preview: ${String(result).slice(0, 300)}...\n</persisted-output-aggregate>`;
        replaced = true;
      }
    }
    
    if (replaced) {
      this.replacements.push({ toolName, originalSize: data.length });
    }
    
    return { data: result, replaced };
  }
  
  stats() {
    return {
      aggregate: this.aggregate,
      replacements: this.replacements.length,
      toolsReplaced: this.replacements.map(r => r.toolName),
    };
  }
}
