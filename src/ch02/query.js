// query.js — The Agent Loop (mini version)
// 对应 ch01 "Query Loop" 抽象 + ch02 "all 7 paths converge to query()"
//
// 这是 ch01 Query Loop 的最简化版本：
// - async generator 吐 Message
// - typed Terminal return 编码"为啥停"
// - 整个 ch02 启动流程的最终归宿 —— REPL/print/SDK/resume/... 都进这里

import { log, sleep } from './utils.js';

export async function* query(config) {
  log('query', `开始循环: "${config.prompt ?? '(no prompt)'}"`, 'cyan');

  let turn = 0;
  const maxTurns = 3;

  while (turn < maxTurns) {
    turn++;
    log('query', `turn ${turn}`, 'cyan');

    // 模拟模型响应
    const response = await fakeModelCall(config.prompt, turn);

    yield { kind: 'assistant_text', text: response.text };

    if (response.toolCalls && response.toolCalls.length > 0) {
      for (const tc of response.toolCalls) {
        const result = await fakeToolCall(tc);
        yield { kind: 'tool_result', tool: tc.name, result };
      }
    } else {
      // 模型说"做完了" -> 自然退出
      break;
    }
  }

  // typed Terminal return —— ch01 的核心设计
  return { kind: 'completed', turns: turn };
}

async function fakeModelCall(prompt, turn) {
  await sleep(15); // 模拟模型延迟
  if (turn === 1) {
    return {
      text: `I can help with: "${prompt}". Let me read the file first.`,
      toolCalls: [{ name: 'Read', input: { path: 'src/main.js' } }],
    };
  }
  if (turn === 2) {
    return {
      text: 'I have enough context. Task complete.',
      toolCalls: null,
    };
  }
  return { text: '', toolCalls: null };
}

async function fakeToolCall(tc) {
  await sleep(5);
  return `mock result for ${tc.name}`;
}
