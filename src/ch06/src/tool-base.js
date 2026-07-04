// tool-base.js — Tool interface + buildTool() with fail-closed defaults
// 对应 ch06 "2. Tool Interface" + "3. buildTool() — Fail-Closed Defaults"
//
// 关键设计：
// - 5 个关键 method（45 个成员里最重要的）
// - buildTool() factory：SAFE_DEFAULTS + user definition
// - 忘写 = 安全行为
//   - isParallelSafe 默认 false → 串行
//   - isReadOnly 默认 false → 当写处理
//   - checkPermissions 默认 allow（"我对通用决策没意见"，不是"放行所有"）

import { log } from './utils.js';

// 5 个关键 method
export const TOOL_KEY_METHODS = [
  'call',                  // 执行
  'inputSchema',           // 验证 + 解析
  'isConcurrencySafe',     // 能不能并发？
  'checkPermissions',      // 允许吗？
  'validateInput',         // 语义对吗？
];

// Fail-closed SAFE_DEFAULTS
// 反直觉：checkPermissions 默认 allow —— 不是"放行所有"
//   真实流程：通用权限系统先评估（rules/hooks/mode）→ 再问 tool
//   tool 返回 allow = "我对通用决策没意见"
//   tool 返回 deny = "这个具体调用我有意见"
export const SAFE_DEFAULTS = {
  isEnabled: () => true,
  isParallelSafe: () => false,    // Fail-closed: 忘写 = 串行
  isReadOnly: () => false,        // Fail-closed: 忘写 = 当写
  isDestructive: () => false,
  maxResultSizeChars: 30_000,
  shouldDefer: false,
  checkPermissions: (input) => ({ behavior: 'allow', updatedInput: input }),
};

// ----- buildTool() factory -----
// 定义覆盖默认
export function buildTool(definition) {
  const tool = {
    ...SAFE_DEFAULTS,
    ...definition,
  };
  
  // 演示 fail-closed 行为
  if (definition.isParallelSafe === undefined) {
    log('tool', `${tool.name}: isParallelSafe 没写 → 默认 false (串行)`, 'yellow');
  }
  if (definition.isReadOnly === undefined) {
    log('tool', `${tool.name}: isReadOnly 没写 → 默认 false (当写处理)`, 'yellow');
  }
  
  return tool;
}

// ----- Tool 完整接口（demo 简化版） -----
export class Tool {
  constructor(definition) {
    Object.assign(this, buildTool(definition));
  }
  
  // 5 个关键 method 必须实现
  async call(input, context) {
    throw new Error(`${this.name}: call() not implemented`);
  }
  
  validateInput(input) {
    if (!this.inputSchema) throw new Error(`${this.name}: missing inputSchema`);
    return true;
  }
  
  checkPermissions(input) {
    return { behavior: 'allow', updatedInput: input };
  }
  
  isConcurrencySafe(input) {
    return false;  // Fail-closed default
  }
  
  isReadOnly(input) {
    return false;  // Fail-closed default
  }
}
