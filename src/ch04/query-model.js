// query-model.js — 6. queryModel 6 步编排
// 对应 ch04 "6. queryModel Generator — 700 行的编排者"
//
// 真实代码 ~700 行，这里是简化版骨架 + 注释
// 6 步固定顺序，每步的输出是下一步的输入：
//   1. Kill switch 检查（最贵 model 的安全阀）
//   2. Beta header 装配 + sticky latches（ch03）
//   3. Tool schema 构建（Promise.all 并行）
//   4. 消息规范化（修 orphan tool_use/result、剥 excess media、去 stale blocks）
//   5. System prompt 块构造（切动态边界、分配 cache scope）
//   6. Retry-wrapped streaming（withRetry + streamWithWatchdog）

import { randomUUID } from 'crypto';
import { getAnthropicClient } from './provider-factory.js';
import { buildSystemPrompt, systemPromptSection, DANGEROUS_uncachedSystemPromptSection } from './system-prompt.js';
import { streamWithWatchdog } from './stream.js';
import { withRetry } from './retry.js';
import { putCache, getCache } from './prompt-cache.js';
import { getDefaultCap, getRetryCap } from './token-cap.js';
import { log } from './utils.js';

export async function* queryModel(params, options = {}) {
  const requestId = options.requestId || randomUUID();
  const { tools = [], messages = [], hasMcpTools = false } = params;

  log('qm', `[${requestId.slice(0, 8)}] queryModel 6 步开始`, 'yellow');

  // ---- 步 1: Kill switch 检查 ----
  // 真实代码：检查最贵 model 的硬限
  // demo 跳过

  // ---- 步 2: Beta header + sticky latches ----
  // 真实代码：model-specific beta headers，latch 锁住
  // ch03 讲了 latch 模式
  // demo 跳过

  // ---- 步 3: Tool schema 构建（Promise.all 并行）----
  const t3 = Date.now();
  const toolSchemas = await Promise.all(tools.map(t => buildToolSchema(t)));
  log('qm', `  步 3: ${toolSchemas.length} tool schema (${Date.now() - t3}ms)`);

  // ---- 步 4: 消息规范化 ----
  // 真实代码：修 orphan tool_use/result、剥 excess media、删 stale blocks
  const normalized = normalizeMessages(messages);
  log('qm', `  步 4: ${messages.length} → ${normalized.length} messages normalized`);

  // ---- 步 5: System prompt + cache scope ----
  const promptSections = [
    systemPromptSection('## Tool Definitions\n[Read, Edit, Bash, ...]'),
    systemPromptSection('## System Behavior\n[Claude Code agent loop rules]'),
    DANGEROUS_uncachedSystemPromptSection(
      '## User Context\nCLAUDE.md content + git status',
      'user-specific runtime data, changes per session'
    ),
  ];
  const { cachedPrefix, perSessionSuffix, cacheScope } = buildSystemPrompt(promptSections);

  // cache 命中检查
  const cacheKey = 'sys:' + hashOf(cachedPrefix);
  const cached = getCache(cacheKey);
  if (cached) {
    log('qm', `  步 5: cache HIT (${cacheScope} scope, key=${cacheKey.slice(0, 12)}...)`);
  } else {
    log('qm', `  步 5: cache MISS → 写入 ${cacheScope} scope`);
    putCache(cacheKey, cachedPrefix, cacheScope, hasMcpTools);
  }

  // ---- 步 6: Retry-wrapped streaming ----
  const requestParams = {
    system: cachedPrefix + '\n<<<DYNAMIC_BOUNDARY>>>\n' + perSessionSuffix,
    messages: normalized,
    tools: toolSchemas,
    max_tokens: getDefaultCap(),
  };

  // factory 模式：withRetry 每次重试都重新调 factory 拿新 stream
  const streamFactory = () => streamWithWatchdog(
    getAnthropicClient().messages.stream(requestParams),
    { requestId, warnMs: 45_000, abortMs: 90_000 }
  );

  log('qm', `  步 6: retry-wrapped streaming (max_tokens=${getDefaultCap()})`);

  for await (const event of withRetry(streamFactory, { requestId })) {
    yield event;
  }
}

async function buildToolSchema(tool) {
  // 真实代码：去 deferred tools，标准化 schema
  return { name: tool.name, description: tool.description, input_schema: tool.input_schema || {} };
}

function normalizeMessages(messages) {
  // 简化版：去掉空 content、修 orphan tool_use
  return messages.filter(m => m.content || m.role === 'assistant');
}

function hashOf(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}
