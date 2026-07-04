// context.js — Memoized context builders
// 对应 ch03 "3.5 Context Building"
//
// 关键设计：
// - 3 个 memoized async 函数：git status / user context / advisor
// - 每次 session 只 compute 一次（不是每次 turn）
// - 用 compute-once-cache-forever（不是 TTL）—— re-compute 会 bust server-side prompt cache
// - CLAUDE.md 缓存到 bootstrap state —— 打破 circular dep：
//     auto-mode classifier 需要 CLAUDE.md
//     CLAUDE.md 走文件系统
//     文件系统走 permissions
//     permissions 调 classifier  ← 循环！
//   解决：cache 在 DAG 叶子（bootstrap state），循环就破了

import { setCachedClaudeMdContent } from './bootstrap-state.js';

// 简单 memoize：compute once, cache forever
function memoize(fn) {
  let cached = null;
  let computed = false;
  return async (...args) => {
    if (!computed) {
      cached = await fn(...args);
      computed = true;
    }
    return cached;
  };
}

// ----- 1. git status：5 个 git 命令 Promise.all 并行 -----
// 真实代码用 --no-optional-locks 避免和其他终端的 git 操作冲突
export const getGitStatus = memoize(async () => {
  await new Promise(r => setTimeout(r, 30));  // 模拟
  return {
    branch: 'main',
    defaultBranch: 'main',
    recentCommits: ['abc1234 fix: login flow', 'def5678 feat: add metrics', 'ghi9012 refactor: state'],
    workingTree: { modified: 2, untracked: 1, staged: 0 },
  };
});

// ----- 2. CLAUDE.md 加载 → 缓存到 bootstrap state -----
export const getUserContext = memoize(async () => {
  await new Promise(r => setTimeout(r, 20));
  const content = '# Project Memory\n\nUse pnpm. No semicolons. Tests required for new features.';
  setCachedClaudeMdContent(content);  // 写入 bootstrap state（break circular dep）
  return content;
});

// ----- 3. Advisor / feature flags -----
export const getAdvisorContext = memoize(async () => {
  await new Promise(r => setTimeout(r, 15));
  return { features: { autoMode: true, fastMode: false, cacheEditing: true } };
});

// 三个并行
export async function buildFullContext() {
  return Promise.all([getGitStatus(), getUserContext(), getAdvisorContext()]);
}
