// pipeline.js — 14 步 Tool Execution Pipeline
// 对应 ch06 "8. 14-Step Execution Pipeline"
//
// 14 步分 4 阶段：
//   阶段 1: Steps 1-4   Validation
//   阶段 2: Steps 5-6   Preparation
//   阶段 3: Steps 7-9   Permission
//   阶段 4: Steps 10-14 Execution + Cleanup
//
// 每步都有 story 故事，不是"教科书步骤"

import { log } from './utils.js';
import { resolvePermission } from './permission.js';
import { makeToolResult } from './tool-result.js';
import { resolvePermission as _resolve } from './permission.js';

export async function executeToolPipeline(toolUseBlock, context) {
  const { name, input, id } = toolUseBlock;
  log('pipe', `━━━ 14-step pipeline for ${name} ━━━`, 'magenta');
  
  // ============================================================
  // 阶段 1: VALIDATION (Steps 1-4)
  // ============================================================
  
  // Step 1: Tool Lookup
  log('pipe', `  [1/14] Tool Lookup: ${name}`, 'cyan');
  let tool = context.tools.find(t => t.name === name);
  if (!tool) {
    // alias fallback: 老 session 的 tool 被 rename
    tool = context.tools.find(t => t.aliases?.includes(name));
    if (!tool) {
      return makeToolResult({ error: `Unknown tool: ${name}` });
    }
  }
  log('pipe', `         found: ${tool.name}`, 'dim');
  
  // Step 2: Abort Check
  log('pipe', `  [2/14] Abort Check`, 'cyan');
  if (context.abortController.signal.aborted) {
    return makeToolResult({ error: 'Aborted' });
  }
  
  // Step 3: Zod Validation（inputSchema）
  log('pipe', `  [3/14] Zod Validation: inputSchema`, 'cyan');
  try {
    tool.validateInput(input);
  } catch (err) {
    return makeToolResult({ error: `Validation: ${err.message}` });
  }
  
  // Step 4: Semantic Validation
  log('pipe', `  [4/14] Semantic Validation`, 'cyan');
  try {
    tool.validateInput(input);  // demo: 重复，真实代码有独立 semantic check
  } catch (err) {
    return makeToolResult({ error: `Semantic: ${err.message}` });
  }
  
  // ============================================================
  // 阶段 2: PREPARATION (Steps 5-6)
  // ============================================================
  
  // Step 5: Speculative Classifier Start（专为 Bash 加速）
  log('pipe', `  [5/14] Speculative Classifier Start (parallel)`, 'cyan');
  const classifierPromise = startSpeculativeClassifier(tool, input, context);
  
  // Step 6: Input Backfill
  //   `~/foo.txt` → 绝对路径
  //   **关键：保留 original input 给 transcript 稳定**
  log('pipe', `  [6/14] Input Backfill (~/ → /home/user/)`, 'cyan');
  const backfilled = backfillInput(tool, input);
  log('pipe', `         original preserved for transcript`, 'dim');
  
  // ============================================================
  // 阶段 3: PERMISSION (Steps 7-9)
  // ============================================================
  
  // Step 7-8: PreToolUse Hooks + Permission Resolution
  log('pipe', `  [7-8/14] Permission Resolution (6 layers)`, 'cyan');
  const permResult = await resolvePermission(tool, backfilled, context);
  log('pipe', `         result: ${JSON.stringify(permResult)}`, 'dim');
  
  // Step 9: Permission Denied Handling
  if (permResult.deny) {
    log('pipe', `  [9/14] Permission Denied: ${permResult.reason ?? permResult.source}`, 'cyan');
    // 真实代码：调 PermissionDenied hooks
    return makeToolResult({ error: `Permission denied (${permResult.source}): ${permResult.reason ?? ''}` });
  }
  
  // 等 speculative classifier（如果跑完了）
  await classifierPromise;
  
  // ============================================================
  // 阶段 4: EXECUTION + CLEANUP (Steps 10-14)
  // ============================================================
  
  // Step 10: Tool Execution
  //   关键：用 ORIGINAL input，不是 backfilled（保证 transcript 稳定）
  log('pipe', `  [10/14] Tool Execution: ${tool.name}`, 'cyan');
  let result;
  try {
    const data = await tool.call(input, context);  // 用 original input
    result = data;
  } catch (err) {
    return makeToolResult({ error: classifyToolError(err), originalError: err.message });
  }
  
  // Step 11: Result Budgeting
  log('pipe', `  [11/14] Result Budgeting (per-tool + per-conversation)`, 'cyan');
  const { data: budgetedData, replaced } = context.resultBudget.applyBudget(tool.name, result);
  if (replaced) {
    log('pipe', `         ⚠ result replaced by budget`, 'dim');
  }
  
  // Step 12: PostToolUse Hooks
  log('pipe', `  [12/14] PostToolUse Hooks`, 'cyan');
  // 真实代码：跑 post hooks，可以改 MCP output
  
  // Step 13: New Messages
  log('pipe', `  [13/14] New Messages (sub-agent transcript, system reminder)`, 'cyan');
  // demo：result 直接是 data，没有 new messages
  
  // Step 14: Error Handling
  log('pipe', `  [14/14] Error Handling (telemetry-safe classification)`, 'cyan');
  if (typeof budgetedData === 'string' && budgetedData.includes('Error')) {
    log('pipe', `         ⚠ potential error in result`, 'dim');
  }
  
  log('pipe', `━━━ pipeline done ✓ ━━━`, 'magenta');
  return makeToolResult(budgetedData);
}

// ----- 辅助函数 -----

function backfillInput(tool, input) {
  // demo 简化：~/foo.txt → /home/user/foo.txt
  const out = { ...input };
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === 'string' && v.startsWith('~/')) {
      out[k] = '/home/user/' + v.slice(2);
    }
  }
  return out;
}

async function startSpeculativeClassifier(tool, input, context) {
  // demo：跑得很快
  await new Promise(r => setTimeout(r, 5));
  return null;
}

// classifyToolError：提取 telemetry-safe 信息
//   关键：永远不 log 原始 error message（可能含 PII/路径/secrets）
function classifyToolError(err) {
  // 真实代码：根据 errno / error.name / error.code 分类
  if (err.code === 'ENOENT') return 'ENOENT';
  if (err.code === 'EACCES') return 'EACCES';
  if (err.code === 'E2BIG')  return 'E2BIG';
  // fallback
  return err.name || 'UnknownError';
}
