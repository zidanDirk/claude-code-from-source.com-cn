// tools/grep.js — GrepTool: pagination via head_limit
// 对应 ch06 "12.4 GrepTool"
//
// 关键设计：
// - default head_limit = 250（够用 + 不爆 context）
// - truncation 时 response 里加 appliedLimit 告诉模型翻页
// - 自动排除 6 个 VCS 目录

import { Tool } from '../tool-base.js';
import { log, sleep } from '../utils.js';

const VCS_DIRS = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'];

export const grepTool = new Tool({
  name: 'Grep',
  description: 'Search file contents',
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string' },
      path: { type: 'string' },
      head_limit: { type: 'number' },
    },
    required: ['pattern'],
  },
  maxResultSizeChars: 100_000,
  
  isReadOnly: () => true,
  
  async call(input, context) {
    log('Grep', `  grep "${input.pattern}" in ${input.path ?? '.'}`, 'magenta');
    await sleep(20);
    
    const headLimit = input.head_limit ?? 250;
    // mock 找到 50 个匹配
    const matches = Array.from({ length: 50 }, (_, i) => `src/file${i}.ts:${i + 1}: ${input.pattern}`);
    const truncated = matches.length > headLimit;
    const result = matches.slice(0, headLimit);
    
    return {
      matches: result,
      totalMatches: matches.length,
      appliedLimit: truncated ? headLimit : null,  // 告诉模型翻页
      truncated,
    };
  },
});
