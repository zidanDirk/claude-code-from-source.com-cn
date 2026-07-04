// registry.js — getAllBaseTools() + assembleToolPool()
// 对应 ch06 "7. Registry"
//
// 关键设计：sort-then-concatenate 保护 prompt cache
// - 必须把 built-in 整体放在前面
// - cache breakpoint 位置稳定
// - 加 MCP tool 不影响 built-in 段的 hash
//
// 反直觉：flat sort（跨 built-in 和 MCP 一起排）会让加 MCP tool 移动 built-in 位置、bust cache

import { log } from './utils.js';
import { fileReadTool } from './tools/file-read.js';
import { fileEditTool } from './tools/file-edit.js';
import { bashTool } from './tools/bash.js';
import { grepTool } from './tools/grep.js';

// ----- getAllBaseTools()：唯一真理源 -----
// 真实代码：feature flag gating
export function getAllBaseTools() {
  return [
    fileReadTool,
    fileEditTool,
    bashTool,
    grepTool,
  ];
}

// ----- MCP tools（demo 假数据）-----
function getMcpTools() {
  return [
    { name: 'mcp_database_query', description: 'Query the production database' },
    { name: 'mcp_jira_create_ticket', description: 'Create a Jira ticket' },
    { name: 'mcp_send_email', description: 'Send an email' },
  ];
}

// ----- assembleToolPool: sort-then-concatenate (cache 友好) -----
export function assembleToolPool({ enabledOnly = true, denyRules = [] } = {}) {
  log('registry', 'assemble tool pool', 'magenta');
  
  // 1. Get built-ins
  let builtins = getAllBaseTools();
  if (enabledOnly) builtins = builtins.filter(t => t.isEnabled());
  
  // 2. Filter by deny rules
  builtins = builtins.filter(t => !denyRules.includes(t.name));
  
  // 3. Sort each partition alphabetically
  builtins.sort((a, b) => a.name.localeCompare(b.name));
  
  // 4. Get MCP tools + filter
  let mcps = getMcpTools().filter(t => !denyRules.includes(t.name));
  mcps.sort((a, b) => a.name.localeCompare(b.name));
  
  // 5. Concatenate: built-ins (prefix) + MCP (suffix)
  //    **关键：built-in 必须整体在前面** → cache breakpoint 位置稳定
  const pool = [...builtins, ...mcps];
  
  log('registry', `  built-ins: ${builtins.map(t => t.name).join(', ')}`, 'dim');
  log('registry', `  mcp:       ${mcps.map(t => t.name).join(', ')}`, 'dim');
  log('registry', `  → ${pool.length} tools, cache breakpoint: after ${builtins.length} built-ins`, 'magenta');
  
  return pool;
}

// ----- 演示 flat sort 会破坏 cache -----
export function assembleToolPool_FLAT_SORT({ enabledOnly = true, denyRules = [] } = {}) {
  log('registry', 'assemble tool pool (FLAT SORT - 错的)', 'red');
  
  // 错的做法：跨 built-in 和 MCP 一起排
  let pool = [...getAllBaseTools(), ...getMcpTools()];
  if (enabledOnly) pool = pool.filter(t => t.isEnabled ? t.isEnabled() : true);
  pool = pool.filter(t => !denyRules.includes(t.name));
  pool.sort((a, b) => a.name.localeCompare(b.name));
  
  log('registry', `  ⚠ 顺序不稳定: 加 MCP tool 会移动 built-in 位置`, 'red');
  return pool;
}
