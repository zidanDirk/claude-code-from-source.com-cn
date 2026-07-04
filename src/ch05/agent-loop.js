// agent-loop.js — The Agent Loop（query() 简化版骨架）
// 对应 ch05 整章 —— query.ts 的 1,730 行简化到 ~200 行骨架
//
// 作者原话：「Start with the skeleton. Add each elaboration only when you hit the problem it solves.」
//
// 骨架：
//   while (true) {
//     context = compress(messages)         // 4 层压缩
//     response = callModel(context)        // streaming
//     if (response.error) { recover or terminal }
//     if (!toolCalls) { stop hooks; return terminal }
//     results = executeTools(toolCalls)    // speculative
//     state = reconstruct({ transition: 'next_turn' })
//   }

import { log } from './utils.js';
import { initState, nextState, describeState } from './state.js';
import { Terminal, Continue, isTerminal, isContinue } from './terminal.js';
import { compressIfNeeded, recordAutoCompactFailure } from './compression.js';
import { recover, canAttemptReactiveCompact, canAttemptAutoCompact, shouldRunStopHooks } from './recovery.js';
import { shouldWithhold, WithheldBuffer } from './withholding.js';
import { runStopHooks, stopHookToNextAction } from './stop-hooks.js';
import { yieldMissingToolResultBlocks } from './orphaned-results.js';
import { executeStreamedTools, TOOLS } from './streaming-executor.js';
import { mockCallModel, ERRORS, stripThinkingSignatures } from './call-model.js';

// ----- 主循环 -----
// options:
//   - streamPlan: 每个 turn 的 plan（mock 流式响应）
//   - failOnTurn: 在哪个 turn 触发错误
//   - failWith: 错误对象
//   - failOnce: true = 只触发一次（演示 recovery 成功）
//   - alwaysFail: true = 每次都触发（演示 circuit breaker）
export async function* agentLoop(params, options = {}) {
  const {
    streamPlan = [],
    failOnTurn = -1,
    failWith = null,
    failOnce = false,
    alwaysFail = false,
    forceAutoCompactOnTurn = -1,
  } = options;
  let state = initState(params);
  const withheld = new WithheldBuffer();
  let failCount = 0;

  log('loop', `start, maxTurns=${params.maxTurns}, source=${params.querySource}`, 'yellow');

  // 计算当前轮是否要 fail
  const shouldFailThisTurn = () => {
    if (alwaysFail) return true;
    if (state.turnCount !== failOnTurn) return false;
    if (failOnce && failCount > 0) return false;
    return true;
  };

  while (true) {
    // -------- 1. 4 层压缩 --------
    const { messages: compressedMessages, log: compressLog } = await compressIfNeeded(
      state.messages,
      { forceAutoCompact: state.turnCount === forceAutoCompactOnTurn }
    );
    if (compressLog.length > 1) {
      log('loop', `  compressed: ${compressLog.map(s => s.layer).join(' → ')}`);
    }

    // -------- 2. 调模型（streaming）--------
    let modelResponse = [];
    let modelError = null;

    if (shouldFailThisTurn()) {
      modelError = failWith || ERRORS.PROMPT_TOO_LONG;
      failCount++;
      log('loop', `  TURN ${state.turnCount} 触发 ${modelError.category} error (fail #${failCount})`, 'red');
    } else {
      try {
        for await (const event of mockCallModel({
          messages: compressedMessages,
          tools: params.tools,
          modelOverride: state.maxOutputTokensOverride === 64_000 ? 'claude-sonnet' : null,
          plan: streamPlan[state.turnCount] || [],
        })) {
          modelResponse.push(event);
        }
      } catch (err) {
        modelError = err;
      }
    }

    // -------- 3. 处理 error --------
    if (modelError) {
      // 3a. Withholding
      if (shouldWithhold(modelError)) {
        withheld.add(modelError);
      } else {
        yield { kind: 'error', error: modelError };
        return Terminal('model_error', { error: modelError.message });
      }

      // 3b. Reactive compact one-shot
      if (modelError.category === 'prompt_too_long' && canAttemptReactiveCompact(state)) {
        log('loop', `  reactive compact 启动 (one-shot)`, 'yellow');
        state = nextState(state, {
          messages: [{ role: 'summary', content: '[reactive-compact] context too long, summarized' }],
          hasAttemptedReactiveCompact: true,
          turnCount: state.turnCount + 1,
          transition: { reason: 'reactive_compact_retry' },
        });
        continue;
      }

      // 3c. Auto-compact circuit breaker
      if (modelError.category === 'prompt_too_long' && !canAttemptAutoCompact(state)) {
        log('loop', `  ✗ circuit breaker OPEN: ${state.autoCompactTracking.consecutiveFailures} failures`, 'red');
        if (withheld.count > 0) {
          yield { kind: 'withheld_errors_flushed', errors: withheld.flush() };
        }
        return Terminal('prompt_too_long');
      }

      // 3d. Recovery ladder
      const next = await recover(modelError, state);
      if (isTerminal(next)) {
        if (withheld.count > 0) {
          yield { kind: 'withheld_errors_flushed', errors: withheld.flush() };
        }
        return next;
      }
      if (isContinue(next)) {
        if (modelError.category === 'prompt_too_long') {
          const updated = recordAutoCompactFailure(state.autoCompactTracking);
          state = nextState(state, {
            autoCompactTracking: updated,
            turnCount: state.turnCount + 1,
            ...next,
            transition: next,
          });
        } else {
          state = nextState(state, {
            ...next,
            transition: next,
          });
        }
        continue;
      }
    }

    // -------- 4. 处理正常响应 --------
    const text = modelResponse.filter(e => e.type === 'text').map(e => e.text).join('');
    const toolUses = modelResponse.filter(e => e.type === 'tool_use');

    if (text) {
      log('model', `turn ${state.turnCount}: ${text.slice(0, 60)}`, 'cyan');
      yield { kind: 'assistant_text', text };
    }

    // -------- 5. 跑 stop hooks --------
    if (toolUses.length === 0) {
      if (!shouldRunStopHooks(null)) continue;

      const result = await runStopHooks(state);
      const next = stopHookToNextAction(result);
      if (next) {
        if (isTerminal(next)) return next;
        if (isContinue(next)) {
          state = nextState(state, {
            messages: [
              ...compressedMessages,
              { role: 'assistant', text: text || '...' },
              { role: 'user', content: `Stop hook blocking errors: ${result.blocking.join('; ')}` },
            ],
            stopHookActive: false,
            transition: next,
          });
          continue;
        }
      }
      const finalTerminal = state.turnCount >= params.maxTurns
        ? Terminal('max_turns', { turns: state.turnCount })
        : Terminal('completed', { turns: state.turnCount });
      log('loop', `done: ${finalTerminal.reason} (${state.turnCount} turns)`, 'green');
      return finalTerminal;
    }

    // -------- 6. 执行 tool --------
    for (const tu of toolUses) {
      log('tool', `  ${tu.name}(${JSON.stringify(tu.input).slice(0, 50)})`, 'magenta');
    }
    await executeStreamedTools(toolUses);

    // -------- 7. State 重建 --------
    const toolResults = toolUses.map(tu => ({
      role: 'tool_result',
      toolUseId: tu.id,
      content: `[mock] ${tu.name} done`,
    }));

    const { messages: safeMessages } = yieldMissingToolResultBlocks([
      ...compressedMessages,
      { role: 'assistant', text, toolUses },
      ...toolResults,
    ]);

    state = nextState(state, {
      messages: safeMessages,
      turnCount: state.turnCount + 1,
      autoCompactTracking: state.autoCompactTracking,
      transition: { reason: 'next_turn' },
    });
    log('loop', `  state: ${JSON.stringify(describeState(state))}`, 'dim');
  }
}

export { TOOLS, ERRORS, initState, nextState, describeState };
