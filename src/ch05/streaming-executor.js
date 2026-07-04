// streaming-executor.js — StreamingToolExecutor
// 对应 ch05 "10. Model Streaming 与 Fallback" + ch01 "Speculative Execution"
//
// 关键：tool_use 一到就开始执行（不等 response 结束）
// 但 tool_use 必须等响应结束才能 dispatch（防止 race）

import { log, sleep } from './utils.js';

// 工具声明
const TOOLS = {
  Read: {
    concurrencySafe: true,   // 只读
    execute: async ({ path }) => ({
      ok: true,
      content: `[mock content of ${path}]\n  1: function validate(token) {\n  2:   if (!token) return null;\n  ...`,
    }),
  },
  Edit: {
    concurrencySafe: false,  // 写
    execute: async ({ path, oldString, newString }) => ({
      ok: true,
      diff: `--- ${path}\n-${oldString}\n+${newString}`,
    }),
  },
  Bash: {
    concurrencySafe: false,  // 副作用
    execute: async ({ cmd }) => ({ ok: true, stdout: `mock stdout of: ${cmd}` }),
  },
};

// ----- Streaming executor -----
// 边 stream 边收集 tool_use block
// 收完后跑：concurrency-safe 并发 / 非 safe 串行
export async function executeStreamedTools(toolUses) {
  log('tools', `收到 ${toolUses.length} 个 tool_use block`);

  // 阶段 1: speculative — 立刻开始执行 concurrency-safe 的
  const speculative = toolUses.filter(t => TOOLS[t.name]?.concurrencySafe);
  const serialized  = toolUses.filter(t => !TOOLS[t.name]?.concurrencySafe);

  if (speculative.length > 0) {
    log('tools', `  speculative: 并发跑 ${speculative.length} 个 concurrency-safe`);
    await Promise.all(speculative.map(t => runOne(t, 'speculative')));
  }
  if (serialized.length > 0) {
    log('tools', `  serialized:  串行跑 ${serialized.length} 个 concurrency-unsafe`);
    for (const t of serialized) await runOne(t, 'serialized');
  }
}

async function runOne(toolUse, mode) {
  const tool = TOOLS[toolUse.name];
  if (!tool) {
    log('tools', `  ✗ ${toolUse.name} not found`, 'red');
    return;
  }
  log('tools', `  ${mode === 'speculative' ? '↗' : '↓'} ${toolUse.name} (${mode})`, 'cyan');
  const result = await tool.execute(toolUse.input);
  return { toolUseId: toolUse.id, ...result };
}

export { TOOLS };
