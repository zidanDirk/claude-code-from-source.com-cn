// tools/file-read.js — FileReadTool：唯一 Infinity 的 tool
// 对应 ch06 "12.3 FileReadTool"
//
// 关键：
// - maxResultSizeChars = Infinity（不能持久化 = circular Read loop）
// - 用 token 估计 + 源处截断
// - 带行号
// - staleness：被改了要重读

import { Tool } from '../tool-base.js';
import { log, sleep, countTokens } from '../utils.js';

export const fileReadTool = new Tool({
  name: 'Read',
  description: 'Read a file with line numbers',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string' },
      offset: { type: 'number' },
      limit: { type: 'number' },
    },
    required: ['file_path'],
  },
  maxResultSizeChars: Infinity,  // 唯一例外
  
  isReadOnly: () => true,  // read 永远是 read
  
  async call(input, context) {
    log('Read', `  read ${input.file_path} (offset=${input.offset ?? 0})`, 'magenta');
    
    // 检查 staleness（demo 简化）
    const fileState = context.readFileState.get(input.file_path);
    if (fileState?.stale) {
      throw new Error(`File ${input.file_path} was modified. Please Read it again.`);
    }
    
    await sleep(20);
    
    // mock 内容
    const content = `// ${input.file_path}\n` +
      `function validate(token) {\n` +
      `  if (!token) return null;  // bug here\n` +
      `  return token.user;\n` +
      `}\n`;
    
    // 记录到 readFileState（防止 staleness edit）
    context.readFileState.set(input.file_path, {
      content,
      lastRead: Date.now(),
      lastModified: Date.now(),
    });
    
    // 带行号
    const lines = content.split('\n');
    const numbered = lines.map((l, i) => `${String(i + 1).padStart(4, ' ')}\t${l}`).join('\n');
    return numbered;
  },
});
