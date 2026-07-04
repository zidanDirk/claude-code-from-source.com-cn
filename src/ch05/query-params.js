// query-params.js — LoopParams（caller 提供什么）
// 对应 ch05 "3. 调用方提供什么（LoopParams）"

import { randomUUID } from 'crypto';

// ----- LoopParams 类型（运行时用普通 object 表达）-----
// 真实代码：
//   type LoopParams = {
//     messages: Message[]
//     prompt: SystemPrompt
//     permissionCheck: CanUseToolFn
//     context: ToolUseContext
//     source: QuerySource
//     maxTurns?: number
//     budget?: { total: number }
//     deps?: LoopDeps
//   }

export const QUERY_SOURCES = {
  REPL_MAIN: 'repl_main_thread',
  SDK: 'sdk',
  AGENT_GENERAL: 'agent:general',
  COMPACT: 'compact',         // 关键：compact agent 自己的 source
  SESSION_MEMORY: 'session_memory',
};

// 构造 LoopParams 的工厂
export function makeParams({
  prompt = '',
  querySource = QUERY_SOURCES.REPL_MAIN,
  messages = [],
  tools = [],
  maxTurns = 50,
  budget = { total: 500_000 },
  deps = null,  // null 表示用 productionDeps()
} = {}) {
  return {
    prompt,
    querySource,
    messages,
    tools,
    maxTurns,
    budget,
    deps: deps || makeProductionDeps(),
  };
}

// ----- 默认 deps（4 个，故意很窄）-----
export function makeProductionDeps() {
  return {
    callModel: null,       // 由 call-model.js 提供
    compact: null,
    microcompact: null,
    uuid: randomUUID,
  };
}
