// query-haiku.js — 9. 内部 fast path
// 对应 ch04 "9. queryHaiku — 内部操作的 fast path"
//
// 关键设计：
// - 不是每个 API call 都需要 tool search / advisor / thinking / streaming
// - 内部操作（compaction / classification）给一个简化接口
// - 主 API = 700 行全功能；内部 API = 简化版
// - 防止「在主 API 加个简化模式」污染主 API 代码路径

import { getAnthropicClient } from './provider-factory.js';
import { log } from './utils.js';

export async function queryHaiku(prompt, options = {}) {
  const { maxTokens = 1024 } = options;

  log('haiku', `queryHaiku: "${typeof prompt === 'string' ? prompt.slice(0, 40) : '...'}..."`, 'magenta');

  const client = getAnthropicClient();
  const response = await client.messages.create({
    model: 'claude-haiku-4',
    max_tokens: maxTokens,
    // 关键：没有 tools / 没有 thinking / 没有 streaming
    messages: [{ role: 'user', content: prompt }],
  });

  return response.content[0].text;
}

// ----- 演示 queryHaiku 的典型用途 -----
export async function classifyIntent(userMessage) {
  // 用途 1: 分类用户意图（auto mode classifier）
  const result = await queryHaiku(
    `Classify this user message into one of: [code, search, explain, chat, other]. Respond with only the category name.\n\nMessage: "${userMessage}"`
  );
  return result.trim().toLowerCase();
}

export async function compactSummary(longContext) {
  // 用途 2: 压缩长 context
  const summary = await queryHaiku(
    `Summarize the following in 2 sentences:\n\n${longContext.slice(0, 2000)}`
  );
  return summary;
}

export async function memoryRecall(memoryFiles, currentTopic) {
  // 用途 3: 选相关 memory（ch11 展开）
  const result = await queryHaiku(
    `From these memory files, which are relevant to: "${currentTopic}"?\n\n${memoryFiles.map((m, i) => `${i + 1}. ${m.slice(0, 100)}`).join('\n')}\n\nRespond with the numbers, comma-separated.`
  );
  return result;
}
