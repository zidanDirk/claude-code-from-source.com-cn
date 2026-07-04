// launcher.js — Phase 4: Launch
// 对应 ch02 "Phase 4: Launch (replLauncher.ts)"
//
// 关键设计 —— 7 条 entry path 全部收敛到同一个 query()：
//   interactive REPL / print (-p) / SDK / resume / continue / pipe / headless
//
// 差别只在 presentation（mount 什么 / 怎么输出 / 怎么退出）
// 核心行为完全一致 —— 架构上可测试、可预测

import { log } from './utils.js';
import { query } from './query.js';

export async function launch(config) {
  const path = pickPath(config);
  log('launcher', `选中路径: ${path}`, 'green');

  // mount presentation (差别在这里)
  await mountPresentation(path, config);

  // 不管是哪种 presentation，都跑同一个 query()
  // 关键：async generator 的 terminal return value 要消费完迭代器才能拿到
  // 用 next() 一次一次拉，最后一次 done:true 时 value 就是 Terminal
  const result = await consumeQuery(query(config));

  log('launcher', `query() 返回: ${JSON.stringify(result)}`, 'green');
  return result;
}

function pickPath(config) {
  return config.mode;  // init 阶段已经定好了
}

async function mountPresentation(path, _config) {
  // 真实实现里这里会 mount React/Ink 组件树 / 设 stdout 协议 / ...
  // demo 里只打一行 log
  switch (path) {
    case 'print':
      log('present', 'mount: headless (no React, stream to stdout)', 'dim');
      break;
    case 'interactive-repl':
      log('present', 'mount: React/Ink + terminal event loop', 'dim');
      break;
    case 'resume':
      log('present', 'mount: 加载历史 session 消息', 'dim');
      break;
    case 'continue':
      log('present', 'mount: 续接最近 session', 'dim');
      break;
    case 'pipe':
      log('present', 'mount: 读 stdin 流', 'dim');
      break;
    default:
      log('present', `mount: ${path} presentation`, 'dim');
  }
}

// 消费 async generator 同时拿 terminal return value
// 关键点：await gen.next() 最后一次返回 {value: Terminal, done: true}
async function consumeQuery(gen) {
  let result;
  while (true) {
    const { value, done } = await gen.next();
    if (done) {
      result = value;  // ← 这里就是 query() 里的 return { kind: 'completed', turns }
      break;
    }
    // value 是 yield 出来的 Message (ch01 抽象)
    // 真实 REPL 里会 render；print 模式会写到 stdout
    log('msg', `${value.kind}${value.tool ? `: ${value.tool}` : ''}: ${(value.text || value.result || '').slice(0, 60)}`, 'dim');
  }
  return result;
}
