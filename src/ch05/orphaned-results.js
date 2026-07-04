// orphaned-results.js — 协议安全网
// 对应 ch05 "17. Orphaned Tool Results"
//
// 问题：API 协议要求每个 tool_use 后必须有 tool_result
// 流式期间 crash / 异常退出 / 用户中断 → 留下孤儿 tool_use
// 下次 API call 触发协议错误
//
// 修法：为每个孤儿 tool_use 合成一个 error tool_result
// 触发点：外层 error handler / fallback handler / abort handler

import { log } from './utils.js';

// ----- 找孤儿 tool_use -----
export function findOrphanToolUses(messages) {
  const toolUseIds = new Set();
  const toolResultIds = new Set();

  for (const m of messages) {
    if (m.role === 'assistant' && m.toolUses) {
      for (const tu of m.toolUses) toolUseIds.add(tu.id);
    }
    if (m.role === 'tool_result' && m.toolUseId) {
      toolResultIds.add(m.toolUseId);
    }
  }

  const orphans = [];
  for (const id of toolUseIds) {
    if (!toolResultIds.has(id)) orphans.push(id);
  }
  return orphans;
}

// ----- 为孤儿合成 error tool_result -----
export function yieldMissingToolResultBlocks(messages) {
  const orphans = findOrphanToolUses(messages);
  if (orphans.length === 0) return { messages, synthesized: 0 };

  log('orphans', `发现 ${orphans.length} 个孤儿 tool_use, 合成 error tool_result`, 'yellow');

  const synthetic = orphans.map(id => ({
    role: 'tool_result',
    toolUseId: id,
    content: '[synthetic] tool execution was interrupted before completion',
    isSynthetic: true,
  }));

  return { messages: [...messages, ...synthetic], synthesized: orphans.length };
}
