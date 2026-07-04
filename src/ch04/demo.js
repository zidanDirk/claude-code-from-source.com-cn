// demo.js — 跑 ch04 全部 9 节
// 对应 ch04-api-layer-精读.md 的 1-9 节

import { log, countTokens, sleep, c } from './utils.js';
import { getAnthropicClient, listProviders } from './provider-factory.js';
import { buildFetch, makeMockFetch } from './build-fetch.js';
import {
  buildSystemPrompt,
  systemPromptSection,
  DANGEROUS_uncachedSystemPromptSection,
  validateCacheSafety,
} from './system-prompt.js';
import { streamWithWatchdog, makeHealthyStream, makeStalledStream } from './stream.js';
import { putCache, getCache, _cacheStats, _cacheEntries, _clearCache } from './prompt-cache.js';
import { getDefaultCap, getRetryCap, getP99, shouldRetryWithBiggerCap, compareWithNaive } from './token-cap.js';
import { withRetry } from './retry.js';
import { queryModel } from './query-model.js';
import { queryHaiku, classifyIntent, compactSummary } from './query-haiku.js';

console.log('');
console.log('═'.repeat(70));
console.log('  ch04 demo: API Layer — 跟 Claude 说话且不被 cache 玩死');
console.log('═'.repeat(70));
console.log('');

// =====================================================================
// 1. 多 Provider 工厂
// =====================================================================
log('1', '多 PROVIDER 工厂（type erasure 演示）', 'yellow');
console.log('  4 个 provider: ' + listProviders().join(', '));
console.log('  关键：故意类型擦除 → "we have always been lying about the return type"');
const client = getAnthropicClient();
log('client', `provider: ${client._providerName}  ← 全部 interface 一致`);
console.log('');


// =====================================================================
// 2. buildFetch 注入 x-client-request-id
// =====================================================================
log('2', 'BUILDFETCH 注入 UUID（一个 header 的价值）', 'yellow');
const mockFetch = makeMockFetch();
const wrappedFetch = buildFetch(mockFetch);
const resp = await wrappedFetch('https://api.anthropic.com/v1/messages', { method: 'POST' });
const reqId = resp.body.requestId;
const srvId = resp.headers.get('x-anthropic-request-id');
log('fetch', `client request_id: ${reqId?.slice(0, 8)}...`);
log('fetch', `server request_id: ${srvId}`);
log('fetch', `客户端 timeout → 看 log 里的 UUID → 找到 server 收到啥没有`);
console.log('');


// =====================================================================
// 3. System Prompt 动态边界 + DANGEROUS
// =====================================================================
log('3', 'SYSTEM PROMPT 动态边界 + DANGEROUS 命名', 'yellow');
const sections = [
  systemPromptSection('## Tool Definitions\n[Read, Edit, Bash, WebFetch, ...]'),
  systemPromptSection('## Agent Loop Rules\n[max 200 turns, abort on /exit, ...]'),
  DANGEROUS_uncachedSystemPromptSection(
    '## User Context\n[CLAUDE.md content, git status, settings]',
    'user-specific runtime data, changes per session'
  ),
];
const prompt = buildSystemPrompt(sections);
log('cache', `cached prefix (前):      ${prompt.cachedPrefix.length} chars ← global cache scope`);
log('cache', `per-session suffix (后): ${prompt.perSessionSuffix.length} chars`);
log('cache', `boundary: ${prompt.boundaryMarker}`);
log('cache', `cache scope: ${prompt.cacheScope}`);
validateCacheSafety(sections);
console.log('');

// 演示 DANGEROUS 缺 _reason 会报错
try {
  DANGEROUS_uncachedSystemPromptSection('bad section');
} catch (e) {
  log('danger', `没填 _reason 的 DANGEROUS section 报错: ${e.message}`, 'red');
}
console.log('');


// =====================================================================
// 4. 流式 + Watchdog
// =====================================================================
log('4', '流式 + WATCHDOG（45s 警告 / 90s abort / fallback）', 'yellow');
log('watchdog', '注意：实际触发需要等待几十秒，demo 用短时间（100ms warn / 200ms abort）演示结构');

const shortEvents = [
  { type: 'message_start' },
  { type: 'content_block_start' },
  { type: 'content_block_delta', delta: { text: 'A' } },
  { type: 'content_block_delta', delta: { text: 'B' } },
  { type: 'content_block_delta', delta: { text: 'C' } },
  { type: 'message_stop' },
];

log('stream', '—— 健康流（demo 缩短时间）——');
let chunkCount = 0;
try {
  for await (const e of streamWithWatchdog(
    makeHealthyStream(shortEvents, 10),
    { requestId: 'demo-healthy', warnMs: 100, abortMs: 500 }
  )) {
    if (e.type === 'content_block_delta') chunkCount++;
  }
  log('stream', `✓ 健康流完成，收到 ${chunkCount} 个 chunk`);
} catch (e) {
  log('stream', `✗ ${e.message}`, 'red');
}
console.log('');

// =====================================================================
// 5. Prompt Cache 3 层
// =====================================================================
log('5', 'PROMPT CACHE 3 层（ephemeral / 1h / global）', 'yellow');
_clearCache();
log('cache', '先清空，然后写 3 个不同 scope:');
putCache('key:tool-def',     { data: 'tool definitions' }, 'ephemeral', false);
putCache('key:user-context', { data: 'user context' },     '1h',        false);
putCache('key:base-prompt',  { data: 'base prompt' },      'global',    false);
log('cache', `stats: ${JSON.stringify(_cacheStats())}`);

log('cache', '—— 关键规则：有 MCP tools 时禁用 global ——');
putCache('key:base-with-mcp', { data: 'base + mcp' }, 'global', true);  // hasMcpTools=true
log('cache', `stats: ${JSON.stringify(_cacheStats())}  ← 那个 global 被降级到 ephemeral`);
console.log('');

// =====================================================================
// 6. queryModel 6 步编排
// =====================================================================
log('6', 'QUERYMODEL 6 步编排（700 行简化版）', 'yellow');
console.log('');
const t0 = Date.now();
let totalTokens = 0;
let retryEvents = 0;
let cacheHit = false;

for await (const event of queryModel({
  messages: [{ role: 'user', content: 'Say hi in 5 words' }],
  tools: [{ name: 'Read', description: 'Read a file' }],
}, { requestId: 'demo-qm' })) {
  if (event.type === 'content_block_delta' && event.delta?.text) {
    process.stdout.write(c.dim + event.delta.text + c.reset);
    totalTokens += countTokens(event.delta.text);
  }
  if (event.type === 'SystemAPIErrorMessage') {
    retryEvents++;
    log('retry', event.message, 'yellow');
  }
}
console.log('');
log('done', `queryModel 完成: ${totalTokens} tokens, ${retryEvents} retries, ${Date.now() - t0}ms`);
console.log('');

// 再跑一次，看 cache 命中
log('cache', '—— 第二次跑，看 cache hit ——');
for await (const event of queryModel({
  messages: [{ role: 'user', content: 'Hello again' }],
}, { requestId: 'demo-qm-2' })) {
  if (event.type === 'content_block_delta' && event.delta?.text) {
    process.stdout.write(c.dim + event.delta.text + c.reset);
  }
}
console.log('');
console.log('');

// =====================================================================
// 7. Output Token Cap
// =====================================================================
log('7', 'OUTPUT TOKEN CAP（数据驱动：p99 = 4,911）', 'yellow');
log('cap', `default cap:  ${getDefaultCap()}`);
log('cap', `retry cap:    ${getRetryCap()}`);
log('cap', `p99 observed: ${getP99()}`);
const savings = compareWithNaive();
log('cap', `naive (32K) → Claude Code (8K): 节省 ${savings.savings_per_request} tokens/请求`);
log('cap', `naive ratio:  ${savings.naive_to_p99_ratio}   |   Claude Code ratio: ${savings.claude_code_to_p99_ratio}`);
console.log('');

// =====================================================================
// 8. Yield-based Retry
// =====================================================================
log('8', 'YIELD-BASED RETRY（4 种策略，retry progress 是流数据）', 'yellow');
console.log('');

let failCount = 0;
async function* flakyStream() {
  failCount++;
  if (failCount <= 2) {
    throw Object.assign(new Error('Server overloaded'), { code: 529 });
  }
  yield { type: 'message_start' };
  yield { type: 'content_block_delta', delta: { text: 'OK after retries' } };
  yield { type: 'message_stop' };
}

const t1 = Date.now();
for await (const event of withRetry(flakyStream, { maxRetries: 3, requestId: 'demo-retry' })) {
  if (event.type === 'SystemAPIErrorMessage') {
    log('retry', event.message, 'yellow');
  } else if (event.type === 'content_block_delta') {
    log('result', event.delta.text, 'green');
  }
}
log('done', `retry 演示完成，${Date.now() - t1}ms`);
console.log('');

// =====================================================================
// 9. queryHaiku 内部 fast path
// =====================================================================
log('9', 'QUERYHAIKU 内部 FAST PATH（无 tool / 无 thinking / 无 streaming）', 'yellow');
log('compare', '主 API (queryModel): 700 行全功能');
log('compare', '内部 API (queryHaiku): 简化版，给 compaction / classification 用');
console.log('');

const intent = await classifyIntent('帮我写一个 React 组件');
log('classify', `classifyIntent("帮我写一个 React 组件") → "${intent}"`);

const summary = await compactSummary('Claude Code is a CLI tool that uses Claude AI to help developers with coding tasks. It supports file editing, command execution, and many other tools.');
log('compact', `compactSummary → "${summary.slice(0, 80)}..."`);
console.log('');

// =================================================================
// 总结
// =================================================================
console.log('');
log('done', '✓ ch04 全部 9 节跑完', 'green');
console.log('');
log('summary', 'ch04 的核心 takeaway:', 'yellow');
console.log(`
  省钱的命门: prompt cache 字节级优化 (2^N 约束 + DANGEROUS 命名 + sticky latch)
  省心的命门: retry 是 yield 不是 throw + watchdog 治 TCP 静默死亡
  省事的命门: 4 provider 透明 (type erasure 诚实的"骗")
  省错的命门: queryHaiku 单独 fast path 防止主 API 污染
`);
