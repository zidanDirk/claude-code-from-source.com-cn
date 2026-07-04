// tools/file-edit.js — FileEditTool: Staleness Detection + Fuzzy Match
// 对应 ch06 "12.2 FileEditTool"
//
// 关键：
// - 检查文件自模型上次读后是否被改（staleness）
// - fuzzy match：规范化 whitespace、quote styles
// - replace_all flag

import { Tool } from '../tool-base.js';
import { log, sleep } from '../utils.js';

export const fileEditTool = new Tool({
  name: 'Edit',
  description: 'Edit a file (with staleness check)',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string' },
      old_string: { type: 'string' },
      new_string: { type: 'string' },
      replace_all: { type: 'boolean' },
    },
    required: ['file_path', 'old_string', 'new_string'],
  },
  maxResultSizeChars: 100_000,
  
  isReadOnly: () => false,  // 写操作
  isDestructive: () => true,
  
  validateInput(input) {
    if (input.old_string === input.new_string) {
      throw new Error('No-op edit: old_string == new_string');
    }
    if (input.replace_all === undefined) {
      // 真实代码：默认 false，但 demo 让它 required
    }
    return true;
  },
  
  async call(input, context) {
    log('Edit', `  edit ${input.file_path}`, 'magenta');
    
    // Staleness check
    const fileState = context.readFileState.get(input.file_path);
    if (fileState && fileState.lastModified > (fileState.lastRead ?? 0)) {
      throw new Error(
        `File ${input.file_path} was modified after you last read it. ` +
        `Please Read it again before editing.`
      );
    }
    
    // fuzzy match 模拟：normalize whitespace
    const normalize = s => s.replace(/\s+/g, ' ').trim();
    if (normalize(input.old_string).length < 3) {
      throw new Error('old_string too short for fuzzy match');
    }
    
    await sleep(20);
    return `File edited: ${input.file_path}\n- ${input.old_string}\n+ ${input.new_string}`;
  },
});
