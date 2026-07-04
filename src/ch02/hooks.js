// hooks.js — Hook snapshot
// 对应 ch02 "Phase 3: Setup" 里的 "Hook config frozen at startup"
//
// 关键安全设计：
// - 启动时从磁盘读一次配置
// - structuredClone 深拷贝 + Object.freeze 冻结
// - session 期间不再读磁盘 —— 攻击者改文件也没用

import { log, sleep } from './utils.js';

export async function snapshotHooks() {
  // 真实实现从 ~/.claude/hooks.json 读，demo 里 hardcode
  await sleep(8);
  const fromDisk = readHookConfigFromDisk();

  // 深拷贝 + 冻结
  const snapshot = Object.freeze(structuredClone(fromDisk));

  log('hooks', `frozen (${snapshot.entries.length} entries, immutable)`, 'magenta');
  return snapshot;
}

// 真实实现里这里是 fs.readFileSync('~/.claude/hooks.json', 'utf-8')
function readHookConfigFromDisk() {
  return {
    entries: [
      { event: 'PreToolUse',  action: 'log',  command: 'echo "tool about to run"' },
      { event: 'PostToolUse', action: 'log',  command: 'echo "tool finished"' },
    ],
  };
}
