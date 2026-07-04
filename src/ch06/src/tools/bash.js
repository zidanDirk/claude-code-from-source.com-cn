// tools/bash.js — BashTool: 最复杂的 tool
// 对应 ch06 "12.1 BashTool"
//
// 关键设计：
// - Input-dependent safety: `ls` vs `rm -rf` 完全不同
// - Compound command 解析（demo 简化版）
// - Sed simulation（"所见即所得"）
// - Fail-safe on parse failure：parse 失败 → 不放行（让 hook 决定）

import { Tool } from '../tool-base.js';
import { log, sleep } from '../utils.js';

const BASH_READ_COMMANDS = new Set(['cat', 'head', 'tail', 'less', 'more', 'ls', 'pwd', 'echo', 'printf', 'tree', 'date', 'whoami']);
const BASH_WRITE_COMMANDS = new Set(['rm', 'mv', 'cp', 'mkdir', 'rmdir', 'touch', 'sed', 'awk', 'chmod', 'chown']);
const BASH_SEARCH_COMMANDS = new Set(['grep', 'rg', 'ag', 'find', 'fd']);

// 简单 command 解析
function parseCommand(command) {
  if (!command || typeof command !== 'string') return { subcommands: [], parseFailed: true };
  // demo 简化：只支持 && 链
  const subcommands = command.split('&&').map(s => s.trim()).filter(Boolean);
  if (subcommands.length === 0) return { subcommands: [], parseFailed: true };
  return { subcommands, parseFailed: false };
}

function classifySubcommand(cmd) {
  const firstWord = cmd.split(/\s+/)[0];
  if (BASH_READ_COMMANDS.has(firstWord)) return 'read';
  if (BASH_WRITE_COMMANDS.has(firstWord)) return 'write';
  if (BASH_SEARCH_COMMANDS.has(firstWord)) return 'search';
  return 'unknown';
}

function isReadOnlyCommand(command) {
  const { subcommands, parseFailed } = parseCommand(command);
  if (parseFailed) return false;  // Fail-safe: parse 失败 → 不当 read
  // 所有 non-neutral subcommand 都安全 → read-only
  return subcommands.every(cmd => {
    const cls = classifySubcommand(cmd);
    return cls === 'read' || cls === 'search';
  });
}

export const bashTool = new Tool({
  name: 'Bash',
  description: 'Run a shell command',
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string' },
      description: { type: 'string' },
    },
    required: ['command'],
  },
  maxResultSizeChars: 30_000,
  
  isReadOnly(input) {
    const result = isReadOnlyCommand(input.command);
    log('Bash', `  isReadOnly("${input.command.slice(0, 40)}") = ${result}`, 'dim');
    return result;
  },
  
  // Input-dependent concurrency: ls 可并发，rm 不可
  isConcurrencySafe(input) {
    return isReadOnlyCommand(input.command);
  },
  
  validateInput(input) {
    const { parseFailed } = parseCommand(input.command);
    if (parseFailed) {
      throw new Error('Bash command too complex to validate safely');
    }
    return true;
  },
  
  async call(input, context) {
    log('Bash', `  EXEC: ${input.command.slice(0, 50)}`, 'magenta');
    await sleep(20);
    
    // 特殊：rm 命令演示"危险操作"
    if (input.command.startsWith('rm ')) {
      // 真实代码会真的执行，这里只 mock
      return { stdout: '', stderr: '[demo] rm blocked by permission system', exitCode: 1 };
    }
    
    return {
      stdout: `[mock stdout of: ${input.command}]`,
      stderr: '',
      exitCode: 0,
    };
  },
});
