// provider-factory.js — 1. 多 Provider 工厂
// 对应 ch04 "1. 多 Provider 工厂 — 一个接口对四个云"
//
// 关键设计：
// - 4 个 provider 用 dynamic import —— 用不到的永远不加载
// - "as unknown as Anthropic" 故意类型擦除，codebase 永不按 provider 分支
// - provider 选在 startup，写到 STATE（这里用 cache 变量代替）
// - queryModel 永远不关心 provider 在哪

import { log } from './utils.js';

// ----- Mock SDK clients (真实代码 dynamic import 各家 SDK) -----
// 全部实现相同的 messages.stream / messages.create 接口
function makeMockClient(providerName) {
  return {
    _providerName: providerName,
    messages: {
      stream: async function* (params) {
        yield { type: 'message_start', message: { id: 'msg_' + Date.now() } };
        yield { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } };
        const last = params.messages?.[params.messages.length - 1];
        const text = `[${providerName}] response to: ${typeof last?.content === 'string' ? last.content.slice(0, 30) : '...'}`;
        for (const ch of text) {
          await sleep(8);
          yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ch } };
        }
        yield { type: 'content_block_stop', index: 0 };
        yield { type: 'message_stop' };
      },
      create: async (params) => {
        await sleep(50);
        // 简单的 keyword 路由，让 demo 更有意义
        const prompt = (params.messages?.[0]?.content || '').toString();
        let text;
        if (prompt.includes('Classify')) {
          // classify 任务：返回 category
          if (prompt.match(/React|写|component|code|function/i)) text = 'code';
          else if (prompt.match(/search|find|look|搜/i))        text = 'search';
          else if (prompt.match(/explain|why|how|解释/i))        text = 'explain';
          else                                                   text = 'other';
        } else if (prompt.includes('Summarize')) {
          text = '[summary] AI-assisted coding CLI. ~500 tokens of context.';
        } else if (prompt.includes('memory files')) {
          // memory recall 任务
          const match = prompt.match(/(\d+),\s*(\d+)/);
          text = match ? match[0] : '1';
        } else {
          text = `[${providerName}] non-stream response`;
        }
        return {
          id: 'msg_' + Date.now(),
          content: [{ type: 'text', text }],
        };
      },
    },
  };
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ----- 工厂：env 决定 provider，cache once -----
let cached = null;

export function getAnthropicClient() {
  if (cached) return cached;

  // 真实代码：每家 SDK 都很重，必须 dynamic import
  // 这里用 mock 代替
  if (process.env.CLAUDE_CODE_USE_BEDROCK) {
    log('provider', '使用 AWS Bedrock provider', 'yellow');
    cached = makeMockClient('bedrock');
  } else if (process.env.CLAUDE_CODE_USE_VERTEX) {
    log('provider', '使用 Google Vertex AI provider', 'yellow');
    cached = makeMockClient('vertex');
  } else if (process.env.CLAUDE_CODE_USE_FOUNDRY) {
    log('provider', '使用 Foundry provider', 'yellow');
    cached = makeMockClient('foundry');
  } else {
    log('provider', '使用 Direct Anthropic API (默认)', 'yellow');
    cached = makeMockClient('direct');
  }

  // 关键：「we have always been lying about the return type」
  // 类型擦除的诚实 —— 所有 consumer 看到统一接口
  // 真实代码：return client as unknown as Anthropic
  return cached;
}

// ----- 强制 reload（测试用） -----
export function _resetProvider() {
  cached = null;
}

// ----- 列出所有 provider（demo 用） -----
export function listProviders() {
  return ['direct', 'bedrock', 'vertex', 'foundry'];
}
