// tool-result.js — ToolResult return type
// 对应 ch06 "5. ToolResult Return Type"
//
// 3 个字段：
//   data: 主结果
//   newMessages: 注入额外消息（sub-agent transcript, system reminder）
//   contextModifier: 改 ToolUseContext 给后续 tool

export function makeToolResult(data, options = {}) {
  return {
    data,
    newMessages: options.newMessages || [],
    contextModifier: options.contextModifier || null,
  };
}

// contextModifier 的微妙约束：
// - 只对非并发 tool 立即生效
// - 并发 tool 的 modifier 排队到 batch 完成（防两个 tool 改同一个 context 字段）
export function applyContextModifier(ctx, modifier) {
  if (!modifier) return ctx;
  return modifier(ctx);
}
