// tool-context.js — ToolUseContext（God Object，但分组清晰）
// 对应 ch06 "6. ToolUseContext —— 不得不的 God Object"
//
// ~40 个字段。按 concern 分组：
//   Configuration: tool set, model, MCP connections
//   Execution state: abortController, readFileState, messages
//   UI callbacks: setToolJSX, addNotification, requestPrompt
//   Agent context: agentId, renderedSystemPrompt
//
// 子 agent 隔离（每个字段是 share 还是 isolate 都是 lessons learned）

export function makeToolUseContext({ tools = [], agentId = 'main' } = {}) {
  return {
    // ----- Configuration -----
    tools,
    modelName: 'claude-sonnet',
    mcpConnections: new Map(),
    debug: false,
    options: {},

    // ----- Execution state -----
    abortController: new AbortController(),
    readFileState: new Map(),  // LRU cache: file path → { content, lastRead, lastModified }
    messages: [],

    // ----- UI callbacks (demo 简化) -----
    setToolJSX: () => {},
    addNotification: (msg) => log('notify', msg, 'blue'),
    requestPrompt: async (question) => {
      // demo: 默认 yes
      return true;
    },

    // ----- Agent context -----
    agentId,
    renderedSystemPrompt: '',

    // ----- App state callbacks (子 agent 隔离) -----
    setAppState: (fn) => fn(),
  };
}

// 克隆 context 给子 agent
// 真实代码：每个字段是 share 还是 isolate 是 lessons learned
export function cloneContext(ctx, overrides = {}) {
  return {
    ...ctx,
    ...overrides,
    abortController: new AbortController(),  // fresh
    readFileState: new Map(ctx.readFileState),  // shallow clone
    messages: [...ctx.messages],
    setAppState: () => {},  // async agent 不该改父 UI
  };
}

import { log } from './utils.js';
