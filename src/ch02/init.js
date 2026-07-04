// init.js — Phase 2: Parse and Trust
// 对应 ch02 "Phase 2: Parse and Trust (init.ts)"
//
// 三个关键属性：
// 1. memoize —— 多次调用结果一致（多个 entry point 都可能调）
// 2. 信任前只做 safe 操作
// 3. 信任后才读 trust-sensitive 的环境变量

import { log, sleep, isDebug } from './utils.js';
import { STATE } from './state.js';
import { askForTrust } from './trust.js';
import { runMigrations } from './migration.js';

// ----- memoize cache -----
let memoized = null;

export async function init(args) {
  if (memoized) {
    log('init', '返回 memoized config (跳过重跑)', 'dim');
    return memoized;
  }

  log('init', '开始 (第一次调用)', 'blue');

  // -------- Step 1: safe 操作 (信任前) --------
  log('init', '[safe] 解析命令行 (Commander 等价)', 'blue');
  await sleep(2);

  log('init', '[safe] TLS 配置', 'blue');
  await sleep(2);

  log('init', '[safe] 主题偏好', 'blue');
  await sleep(1);

  log('init', '[safe] telemetry opt-out', 'blue');
  await sleep(1);

  // schema migration —— 读 ~/.claude/ 下文件，相对安全
  await runMigrations();

  // -------- Step 2: Trust Boundary (唯一能拦住用户的地方) --------
  const trusted = await askForTrust(STATE.cwd);
  STATE.trusted = trusted;
  if (!trusted) {
    log('init', '用户拒绝信任，退出', 'red');
    process.exit(1);
  }

  // -------- Step 3: trust 之后做危险操作 --------
  log('init', '[trusted] 读 PATH / LD_PRELOAD / NODE_OPTIONS', 'yellow');
  await sleep(2);

  log('init', '[trusted] 读 env config', 'yellow');
  await sleep(1);

  // -------- Step 4: 收集 Phase 1 顶层 fire 的 I/O 结果 --------
  // await 时通常已经 resolve 了（138ms 的 import 评估期间它们在后台跑）
  log('init', 'await Phase 1 fire 的 I/O (mdm + keychain)', 'blue');
  const [mdm, keychain] = await Promise.all([
    STATE.mdmPromise,
    STATE.keychainPromise,
  ]);

  // 决定 mode (7 paths 之一)
  const mode = pickMode(args);

  STATE.mode = mode;

  const config = {
    mode,
    prompt: args.positional.join(' ')
         || args.keyValue.p || args.keyValue.print
         || null,
    cwd: STATE.cwd,
    mdm,
    keychain,
    isDebug,
  };

  memoized = config;
  log('init', `完成 (mode=${mode}, prompt="${config.prompt ?? '(none)'}")`, 'blue');
  return config;
}

function pickMode(args) {
  if (args.flags.has('p') || args.flags.has('print'))  return 'print';
  if (args.flags.has('resume'))                       return 'resume';
  if (args.flags.has('continue'))                     return 'continue';
  if (args.flags.has('pipe'))                         return 'pipe';
  return 'interactive-repl';
}
