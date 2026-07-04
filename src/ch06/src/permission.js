// permission.js — 6 层 Permission Resolution
// 对应 ch06 "9. Permission System"
//
// 6 层解析链：
// 1. PreToolUse hook 决定（最高优先级）
// 2. Rule matching（3 rule sets）
// 3. Tool-specific checkPermissions
// 4. Mode-based default（plan / bypass / dontAsk / acceptEdits）
// 5. Interactive prompt（人工）
// 6. Auto-mode classifier（AI 决定）
//
// Bubble mode：sub-agent 升级到父 agent / 用户
// Parse 失败时 fail-safe：让后续 hook 决定，不是"宽松处理"

import { log } from './utils.js';

const PERMISSION_MODES = {
  default:           { allow: null, deny: null, ask: 'all mutations' },
  acceptEdits:       { allow: 'Edit', deny: null, ask: 'other mutations' },
  plan:              { allow: 'Read-only', deny: 'all writes', ask: null },
  dontAsk:           { allow: null, deny: 'all prompts', ask: null },
  bypassPermissions: { allow: 'all', deny: null, ask: null },
  auto:              { allow: null, deny: null, ask: 'via classifier' },
  bubble:            { allow: 'inherit from parent', deny: 'inherit', ask: 'propagate up' },
};

// 6 层 resolution
export async function resolvePermission(tool, input, context) {
  log('perm', `resolving ${tool.name} (mode=${context.permissionMode})`, 'yellow');
  
  // 1. PreToolUse hook
  const hookResult = await runPreToolUseHook(tool, input, context);
  if (hookResult?.behavior === 'allow') return { allow: true, source: 'hook' };
  if (hookResult?.behavior === 'deny')  return { deny: true, source: 'hook', reason: hookResult.reason };
  
  // 2. Rule matching
  const ruleMatch = matchRules(tool, input, context.rules ?? []);
  if (ruleMatch === 'allow') return { allow: true, source: 'rule' };
  if (ruleMatch === 'deny')  return { deny: true, source: 'rule' };
  
  // 3. Tool-specific checkPermissions
  const toolCheck = tool.checkPermissions(input);
  if (toolCheck.behavior === 'deny') {
    return { deny: true, source: 'tool', reason: toolCheck.reason };
  }
  // 默认 allow = "我对通用决策没意见"
  
  // 4. Mode-based default
  const mode = PERMISSION_MODES[context.permissionMode ?? 'default'];
  if (mode?.allow === 'all') return { allow: true, source: 'mode:bypass' };
  if (mode?.deny === 'all writes' && tool.isReadOnly && !tool.isReadOnly(input)) {
    return { deny: true, source: 'mode:plan', reason: 'plan mode blocks writes' };
  }
  
  // 5. Bubble mode: 升级到父
  if (context.permissionMode === 'bubble') {
    log('perm', '  bubble mode: propagating to parent', 'yellow');
    return { ask: 'propagate to parent', source: 'bubble' };
  }
  
  // 6. Auto classifier
  if (context.permissionMode === 'auto') {
    const classifierResult = await runAutoClassifier(tool, input, context);
    if (classifierResult?.allow) return { allow: true, source: 'classifier' };
    if (classifierResult?.deny)  return { deny: true, source: 'classifier' };
  }
  
  // 7. Interactive prompt
  if (context.permissionMode === 'default' || mode?.ask) {
    const userApproved = await context.requestPrompt(`${tool.name}(${JSON.stringify(input).slice(0, 50)})?`);
    if (userApproved) return { allow: true, source: 'user' };
    return { deny: true, source: 'user' };
  }
  
  return { deny: true, source: 'fallback' };
}

// 辅助：PreToolUse hook（demo 简化）
async function runPreToolUseHook(tool, input, context) {
  // demo：无 hook 配置
  return null;
}

function matchRules(tool, input, rules) {
  // demo 简化
  return null;
}

async function runAutoClassifier(tool, input, context) {
  // demo 简化
  if (tool.isReadOnly?.(input)) return { allow: true };
  return { allow: false };
}
