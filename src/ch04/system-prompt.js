// system-prompt.js — 3. System Prompt 动态边界 + DANGEROUS 命名
// 对应 ch04 "3. System Prompt 构造 — Cache 的命门"
//
// 关键设计：
// - 边界前 = global cache（所有用户/所有 session 共享）
// - 边界后 = per-session cache（用户特定）
// - 2^N 约束：运行时条件必须在边界后，否则 hash 分叉爆炸
// - DANGEROUS 命名 + 必填 _reason：让违规可见、强制文档化、加心理摩擦

import { log } from './utils.js';

// ----- safe section：放边界前 -----
export function systemPromptSection(text) {
  return { text, isDangerous: false };
}

// ----- dangerous section：必须放边界后 -----
// 必填 _reason：每个 cache-breaking 段都要有 justification
export function DANGEROUS_uncachedSystemPromptSection(text, _reason) {
  if (!_reason) {
    throw new Error('DANGEROUS section requires _reason (cache impact justification)');
  }
  return { text, isDangerous: true, _reason };
}

// ----- 构造 system prompt：切边界 -----
export function buildSystemPrompt(sections) {
  const before = sections.filter(s => !s.isDangerous);
  const after  = sections.filter(s => s.isDangerous);

  // 真实代码：boundary 标记是字节级分界（特定字符串）
  // 这里用 prefix/suffix 简单示意
  return {
    cachedPrefix:       before.map(s => s.text).join('\n'),  // ← 字节级 cache key
    perSessionSuffix:   after.map(s => s.text).join('\n'),
    boundaryMarker: '<<<DYNAMIC_BOUNDARY>>>',
    cacheScope: 'global',  // 真实代码会算：有没有 MCP tools → 决定能不能用 global
  };
}

// ----- 2^N 约束检查 -----
// 任何边界前的条件 section 都是 cache 杀手
export function validateCacheSafety(sections) {
  const violations = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.isDangerous) continue;
    if (s.isConditional) {
      violations.push({ index: i, text: s.text, reason: 'conditional safe section multiplies cache hash by 2^N' });
    }
  }
  if (violations.length > 0) {
    log('cache', `⚠ 2^N 风险：${violations.length} 个 conditional safe section`, 'red');
  }
  return violations;
}
