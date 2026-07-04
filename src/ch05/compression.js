// compression.js — 4 层 Context 压缩
// 对应 ch05 "7. 4 层 Context 压缩（顺序很重要）"
//
// 顺序：budget → snip → microcompact → collapse → auto-compact
// 原则：轻操作先做，重的最后做 —— 保留细节，只在必要时用 monolithic summary
//
// 关键：collapse 必须在 auto-compact 之前 —— 否则会直接吃颗粒度
//
// 阈值：
//   AUTOCOMPACT_BUFFER_TOKENS = 13,000
//   MANUAL_COMPACT_BUFFER_TOKENS = 3,000
//   MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3

import { countTokens, log } from './utils.js';

const AUTOCOMPACT_BUFFER = 13_000;
const MANUAL_COMPACT_BUFFER = 3_000;
const MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3;

// 4 层压缩 layer 标记，用于 demo
const LAYERS = ['L0:budget', 'L1:snip', 'L2:microcompact', 'L3:collapse', 'L4:auto-compact'];

// ----- Layer 0: Tool Result Budget（逐条 size 限制）-----
// 总是跑，per-message 限制
export function applyToolResultBudget(messages, maxTokens = 20_000) {
  return messages.map(m => {
    if (m.role !== 'tool_result') return m;
    const tokens = countTokens(m.content);
    if (tokens <= maxTokens) return m;
    return { ...m, content: m.content.slice(0, maxTokens * 4) + '...[truncated]' };
  });
}

// ----- Layer 1: Snip Compact（物理删除老消息）-----
// 保留最近的 N 条，物理删除旧的
export function snipCompact(messages, keepLast = 20) {
  if (messages.length <= keepLast) return { messages, removed: 0 };
  return { messages: messages.slice(-keepLast), removed: messages.length - keepLast };
}

// ----- Layer 2: Microcompact（按 tool_use_id 删不再需要的 tool_result）-----
// 找 tool_result 引用了哪些 tool_use_id，删没被引用的
export function microcompact(messages) {
  // 简化：找没有被任何 tool_use 引用的 tool_result
  const usedToolIds = new Set();
  for (const m of messages) {
    if (m.role === 'assistant' && m.toolUses) {
      for (const tu of m.toolUses) usedToolIds.add(tu.id);
    }
  }
  let removed = 0;
  const compacted = messages.filter(m => {
    if (m.role !== 'tool_result') return true;
    if (usedToolIds.has(m.toolUseId)) return true;
    removed++;
    return false;
  });
  return { messages: compacted, removed };
}

// ----- Layer 3: Context Collapse（跨度替换为 summary）-----
// 把一段连续消息替换为一个 summary
export function collapse(messages, summary, spanStart, spanEnd) {
  const before = messages.slice(0, spanStart);
  const after = messages.slice(spanEnd);
  return [...before, { role: 'summary', content: summary }, ...after];
}

// ----- Layer 4: Auto-Compact（fork 整个 Claude 会话做总结）-----
// 真实代码：调 callModel 跑一个 summary agent
// demo 用 fake
export async function autoCompact(messages) {
  if (messages.length === 0) return { messages: [], summary: '(empty)' };
  const summary = `[AUTO-COMPACT] ${messages.length} messages summarized`;
  return {
    messages: [{ role: 'summary', content: summary }],
    summary,
  };
}

// ----- 4 层压缩编排（关键：顺序）-----
export async function compressIfNeeded(messages, options = {}) {
  const { forceAutoCompact = false } = options;
  const log_steps = [];

  // Layer 0: 总是
  const l0 = applyToolResultBudget(messages);
  log_steps.push({ layer: LAYERS[0], before: messages.length, after: l0.length });

  let current = l0;
  let totalRemoved = 0;

  // Layer 1-3: 按需
  const totalTokens = current.reduce((s, m) => s + countTokens(m.content), 0);
  if (totalTokens > 50_000 || forceAutoCompact) {
    const l1 = snipCompact(current);
    current = l1.messages;
    totalRemoved += l1.removed;
    log_steps.push({ layer: LAYERS[1], removed: l1.removed });

    const l2 = microcompact(current);
    current = l2.messages;
    totalRemoved += l2.removed;
    log_steps.push({ layer: LAYERS[2], removed: l2.removed });

    const l3 = collapse(current, '[COLLAPSED 30-60]', 2, Math.max(3, current.length - 3));
    current = l3;
    log_steps.push({ layer: LAYERS[3], collapsed: 1 });
  }

  // Layer 4: 实在不行才用
  if (forceAutoCompact) {
    const l4 = await autoCompact(current);
    current = l4.messages;
    log_steps.push({ layer: LAYERS[4], summary: l4.summary.slice(0, 40) });
  }

  return { messages: current, log: log_steps, totalRemoved };
}

// ----- Circuit breaker 检查 -----
export function shouldStopAutoCompact(tracking) {
  return tracking.consecutiveFailures >= MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES;
}

export function recordAutoCompactFailure(tracking) {
  return {
    ...tracking,
    consecutiveFailures: tracking.consecutiveFailures + 1,
  };
}

export function recordAutoCompactSuccess(tracking) {
  return { ...tracking, consecutiveFailures: 0, hasCompacted: true };
}

export { AUTOCOMPACT_BUFFER, MANUAL_COMPACT_BUFFER, MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES, LAYERS };
