// call-model.js — 模拟 callModel with fallback (async generator)
// 对应 ch05 "10. Model Streaming 与 Fallback"
//
// 关键设计：
// - StreamingToolExecutor 在 stream 期间就开始执行 tool（不是等结束）
// - Fallback 触发：原 model 失败 → 切到 fallback model → strip signature blocks
// - Thinking signatures 是 model-bound：replay 到不同 model → 400

import { sleep, log } from './utils.js';

// ----- Mock callModel（async generator，直接返回 stream）-----
// 真实代码：await deps.callModel({ messages, systemPrompt, tools, signal })
// demo 里：async function* 直接 yield 事件
export async function* mockCallModel({ messages, tools, signal, modelOverride, failWith = null, plan = [] }) {
  if (failWith) {
    await sleep(20);
    const err = new Error(failWith.message);
    err.code = failWith.code;
    err.recoverable = failWith.recoverable ?? true;
    err.category = failWith.category;
    throw err;
  }

  for (const step of plan) {
    if (signal?.aborted) {
      log('model', 'signal aborted, stopping stream', 'yellow');
      return;
    }
    await sleep(10);
    yield step;
  }
}

// ----- 5 类错误（demo 触发用）-----
export const ERRORS = {
  PROMPT_TOO_LONG:    { code: 413,   message: 'prompt_too_long',    recoverable: true,  category: 'prompt_too_long' },
  OUTPUT_TOO_LONG:    { code: 'max', message: 'max_output_tokens', recoverable: true,  category: 'max_output' },
  SERVER_OVERLOADED:  { code: 529,   message: 'overloaded',         recoverable: true,  category: 'overloaded' },
  MODEL_NOT_FOUND:    { code: 404,   message: 'model not found',    recoverable: false, category: 'model_error' },
  OAUTH_EXPIRED:      { code: 401,   message: 'oauth expired',      recoverable: true,  category: 'oauth' },
  IMAGE_TOO_BIG:      { code: 400,   message: 'image too big',      recoverable: false, category: 'image_error' },
};

// ----- Fallback 机制 -----
// 真实代码：try { for await (msg of callModel(...)) yield msg }
//        catch (FallbackTriggeredError) { currentModel = fallbackModel; continue }
// demo 简化：直接返回 true 表示"fallback 成功"
export function shouldFallback(err, fallbackModel) {
  if (!err.recoverable) return false;
  if (!fallbackModel) return false;
  return err.code === 529 || err.code === 404 || err.code === 'max';
}

export function stripThinkingSignatures(messages) {
  return messages.map(m => {
    if (m.role !== 'assistant' || !m.thinkingBlocks) return m;
    const { thinkingBlocks, ...rest } = m;
    return rest;
  });
}
