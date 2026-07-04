// demo.js — ch05 完整 demo：4 个场景演示 agent loop
// 对应 ch05 整章

import { log, c } from './utils.js';
import { agentLoop } from './agent-loop.js';
import { makeParams, QUERY_SOURCES } from './query-params.js';

console.log('');
console.log('═'.repeat(70));
console.log('  ch05 demo: The Agent Loop');
console.log('═'.repeat(70));
console.log('');

// helper: 消费整个 generator 并返回 final Terminal
async function runToEnd(gen) {
  while (true) {
    const { value, done } = await gen.next();
    if (done) return value;
    if (value?.kind === 'assistant_text') {
      console.log(`    ${c.dim}> ${value.text}${c.reset}`);
    }
  }
}

// =====================================================================
// Scenario 1: Worked Example
// =====================================================================
async function scenarioWorked() {
  console.log('');
  log('═══', 'SCENARIO 1: Worked Example — Fix the null pointer bug', 'yellow');
  console.log('');

  const params = makeParams({
    prompt: 'Fix the null pointer bug in src/auth/validate.ts',
    querySource: QUERY_SOURCES.REPL_MAIN,
    maxTurns: 10,
  });

  const streamPlan = [
    [{ type: 'text', text: 'Let me look at the file first.' },
     { type: 'tool_use', id: 'tu_1', name: 'Read', input: { path: 'src/auth/validate.ts' } }],
    [{ type: 'text', text: 'I see the bug on line 2. Let me fix it.' },
     { type: 'tool_use', id: 'tu_2', name: 'Edit', input: {
       path: 'src/auth/validate.ts',
       oldString: 'if (!token) return null;',
       newString: 'if (!token) throw new Error("missing token");',
     }}],
    [{ type: 'text', text: 'Fixed. The null pointer bug is gone.' }],
  ];

  const final = await runToEnd(agentLoop(params, { streamPlan }));
  console.log('');
  log('final', `Terminal: ${JSON.stringify(final)}`, 'green');
}

// =====================================================================
// Scenario 2: Recovery from 413 (failOnce = true)
// =====================================================================
async function scenarioRecovery() {
  console.log('');
  log('═══', 'SCENARIO 2: Recovery from 413 (withhold + reactive compact)', 'yellow');
  console.log('');

  const params = makeParams({ prompt: 'Continue the work', maxTurns: 10 });
  const streamPlan = [
    [{ type: 'text', text: 'Working on it.' },
     { type: 'tool_use', id: 'tu_1', name: 'Read', input: { path: 'foo.ts' } }],
    [{ type: 'text', text: 'OK after compaction.' }],
    [{ type: 'text', text: 'All done.' }],
  ];

  const final = await runToEnd(agentLoop(params, {
    streamPlan,
    failOnTurn: 1,
    failOnce: true,  // ← 关键：只 fail 一次
    failWith: { code: 413, message: 'prompt_too_long', recoverable: true, category: 'prompt_too_long' },
  }));
  console.log('');
  log('final', `Terminal: ${JSON.stringify(final)}`, 'green');
}

// =====================================================================
// Scenario 3: Circuit Breaker (alwaysFail = true)
// =====================================================================
async function scenarioCircuitBreaker() {
  console.log('');
  log('═══', 'SCENARIO 3: Circuit Breaker (always fail, watch circuit open)', 'yellow');
  console.log('');

  const params = makeParams({ prompt: 'Try to compact repeatedly', maxTurns: 10 });
  const streamPlan = [
    [{ type: 'text', text: 'Attempt 1...' }],
    [{ type: 'text', text: 'Attempt 2...' }],
    [{ type: 'text', text: 'Attempt 3...' }],
  ];

  const final = await runToEnd(agentLoop(params, {
    streamPlan,
    alwaysFail: true,  // ← 关键：每轮都 fail
    failWith: { code: 413, message: 'prompt_too_long', recoverable: true, category: 'prompt_too_long' },
  }));
  console.log('');
  log('final', `Terminal: ${JSON.stringify(final)}`, 'red');
}

// =====================================================================
// Scenario 4: 7 Continue reasons
// =====================================================================
async function scenarioState() {
  console.log('');
  log('═══', 'SCENARIO 4: 7 个 Continue reason 状态机', 'yellow');
  console.log('');
  const reasons = [
    'next_turn', 'collapse_drain_retry', 'reactive_compact_retry',
    'max_output_tokens_escalate', 'max_output_tokens_recovery',
    'stop_hook_blocking', 'token_budget_continuation',
  ];
  for (const r of reasons) log('continue', `  ${r}`, 'cyan');
  console.log('');
  log('note', '每个 continue reason 在 agent-loop.js 里通过 state.transition 字段记录', 'dim');
}

// =====================================================================
(async () => {
  await scenarioWorked();
  await scenarioRecovery();
  await scenarioCircuitBreaker();
  await scenarioState();

  console.log('');
  log('done', '✓ ch05 全部 4 个场景跑完', 'green');
  console.log('');
  log('summary', 'ch05 核心 takeaway:', 'yellow');
  console.log(`
  query() = 1 个 async generator, 1 个 while(true), 1 套 state transition 状态机
  11 terminal reasons + 7 continue reasons 编码每次退出/迭代
  4 层 context 压缩按轻→重排, collapse 必须在 auto-compact 之前
  Withholding: 可恢复错误压住别 yield, 等所有 recovery 失败才 surface
  Death spiral guard 4 件套: 每次生产事故后加一个
`);
})();
