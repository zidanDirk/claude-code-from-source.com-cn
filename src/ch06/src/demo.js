// demo.js — ch06 完整 demo：14 步 pipeline + 5 个 Apply This
// 对应 ch06 整章

import { log, c } from './utils.js';
import { makeToolUseContext } from './tool-context.js';
import { ContentReplacementState } from './result-budget.js';
import { assembleToolPool, assembleToolPool_FLAT_SORT, getAllBaseTools } from './registry.js';
import { executeToolPipeline } from './pipeline.js';
import { buildTool, SAFE_DEFAULTS } from './tool-base.js';
import { fileReadTool } from './tools/file-read.js';
import { bashTool } from './tools/bash.js';

console.log('');
console.log('═'.repeat(70));
console.log('  ch06 demo: Tools — 14 步 pipeline');
console.log('═'.repeat(70));
console.log('');

// =====================================================================
// 1. Fail-Closed Defaults
// =====================================================================
log('1', 'FAIL-CLOSED DEFAULTS（5 个 method + SAFE_DEFAULTS）', 'yellow');
console.log('');
log('demo', '—— 演示：忘写 isParallelSafe 的 tool ——', 'cyan');
const forgetfulTool = buildTool({
  name: 'Forgetful',
  description: 'A tool that forgot to declare isParallelSafe',
  inputSchema: { type: 'object', properties: { x: { type: 'string' } } },
  // 故意不写 isParallelSafe / isReadOnly / checkPermissions
  async call(input) { return input; },
});
log('demo', `  isParallelSafe() = ${forgetfulTool.isParallelSafe({ x: 'a' })}  ← 默认 false (串行)`, 'green');
log('demo', `  isReadOnly() = ${forgetfulTool.isReadOnly({ x: 'a' })}  ← 默认 false (当写处理)`, 'green');
log('demo', `  checkPermissions({x:'a'}) = ${JSON.stringify(forgetfulTool.checkPermissions({x:'a'}))}  ← "我没意见"`, 'green');
console.log('');

// =====================================================================
// 2. Input-Dependent Safety (Bash: ls vs rm -rf)
// =====================================================================
log('2', 'INPUT-DEPENDENT SAFETY（同 tool 不同 input 不同安全性）', 'yellow');
console.log('');
const testCommands = [
  'ls -la',
  'cat foo.txt',
  'grep -r "TODO" src/',
  'rm -rf /tmp/build',
  'mv old new',
  'echo hello && ls',
];
for (const cmd of testCommands) {
  const safe = bashTool.isReadOnly({ command: cmd });
  const concurrent = bashTool.isConcurrencySafe({ command: cmd });
  log('demo', `  Bash("${cmd}"): isReadOnly=${safe}  isConcurrencySafe=${concurrent}`, safe ? 'green' : 'red');
}
console.log('');

// =====================================================================
// 3. Sort-then-concatenate 保护 cache
// =====================================================================
log('3', 'REGISTRY: sort-then-concatenate 保护 prompt cache', 'yellow');
console.log('');
log('demo', '—— 正确的做法 (built-ins 在前) ——', 'green');
const pool = assembleToolPool();
console.log('');
log('demo', '—— 错误做法 (flat sort - 加 MCP tool 会移动 built-in 位置) ——', 'red');
const badPool = assembleToolPool_FLAT_SORT();
console.log('');

// =====================================================================
// 4. 14 步 pipeline 演示
// =====================================================================
log('4', '14-STEP PIPELINE 完整 trace', 'yellow');
console.log('');

const context = makeToolUseContext({
  tools: [fileReadTool, bashTool],
  permissionMode: 'default',
});
context.resultBudget = new ContentReplacementState(500_000);

const cases = [
  { name: 'Read', input: { file_path: 'src/auth/validate.ts' } },
  { name: 'Bash', input: { command: 'ls -la' } },
  { name: 'Bash', input: { command: 'rm -rf /tmp/build' } },
];

for (const tc of cases) {
  console.log('');
  log('case', `━━━ ${tc.name}(${JSON.stringify(tc.input).slice(0, 50)}) ━━━`, 'yellow');
  const result = await executeToolPipeline({ id: `tu_${Date.now()}`, ...tc }, context);
  console.log('');
  const preview = typeof result.data === 'string' 
    ? result.data.slice(0, 80).replace(/\n/g, ' ')
    : JSON.stringify(result.data).slice(0, 80);
  log('result', `→ ${preview}${preview.length >= 80 ? '...' : ''}`, 'green');
}
console.log('');

// =====================================================================
// 5. 双重 Result Budget
// =====================================================================
log('5', 'DUAL RESULT BUDGET (per-tool + per-conversation)', 'yellow');
console.log('');

const budget = new ContentReplacementState(10_000);  // 阈值低一点看效果
log('demo', '  budget threshold = 10,000 chars', 'dim');

const largeResults = [
  { tool: 'Bash', data: 'x'.repeat(35_000) },  // 超过 30K per-tool 限制
  { tool: 'Edit', data: 'y'.repeat(80_000) },  // 接近 100K 限制
  { tool: 'Bash', data: 'z'.repeat(5_000) },   // 单个不超，但累积要超
  { tool: 'Grep', data: 'w'.repeat(3_000) },   // 累积触发
];

for (const r of largeResults) {
  const { replaced } = budget.applyBudget(r.tool, r.data);
  const size = typeof r.data === 'string' ? r.data.length : 0;
  log('demo', `  ${r.tool} (${size} chars): ${replaced ? '⚠ replaced' : '✓ inline'}`, replaced ? 'yellow' : 'dim');
}
log('stats', `  ${JSON.stringify(budget.stats())}`, 'magenta');
console.log('');

// =====================================================================
// 6. 5 个 Apply This 速查
// =====================================================================
log('6', '5 个 APPLY THIS 模式', 'yellow');
console.log('');
const patterns = [
  ['1. Fail-Closed Defaults',     '忘写 = 安全行为', 'buildTool 工厂 + SAFE_DEFAULTS'],
  ['2. Input-Dependent Safety',  '同 tool 不同 input 不同', 'Bash 解析 subcommand 分类'],
  ['3. Layer Your Permissions',   '6 层叠加', 'hook → rule → tool → mode → prompt → classifier'],
  ['4. Budget Results',          'per-tool + per-conversation', '防 single + thousand cuts'],
  ['5. Telemetry-Safe Errors',    '永远不 log raw message', 'classify → {kind, errno, name}'],
];
for (const [name, slogan, demo] of patterns) {
  log('pat', `  ${name}: ${slogan}  (${demo})`, 'cyan');
}
console.log('');

log('done', '✓ ch06 全部 6 节跑完', 'green');
console.log('');
log('summary', 'ch06 核心 takeaway:', 'yellow');
console.log(`
  Tool interface 45 个成员只 5 个关键
  buildTool + SAFE_DEFAULTS = 忘写 = 安全
  14 步 pipeline = 4 阶段 (validate / prepare / permission / execute+cleanup)
  sort-then-concatenate 保护 prompt cache
  双重 result budget (per-tool + per-conversation)
`);
