// cost.js — Cost tracking with reservoir sampling
// 对应 ch03 "3.6 Cost Tracking"
//
// 关键设计：
// - 每次 API response 调 addToTotalSessionCost
// - 用 Reservoir Sampling (Algorithm R) 保留延迟分布
// - 1024 个样本就能算出 p50/p95/p99
// - 为什么不用 running average？average 隐藏分布形状
//   95% 调用 200ms + 5% 调用 10s 平均 690ms，
//   但和全部 690ms 的体验完全不同
//
// Reservoir Sampling (Algorithm R)：
//   保留 capacity 个样本；新样本以 capacity/seen 概率替换
//   第 n 个样本被保留的概率 = capacity/n（数学上能证）

function createReservoir(capacity = 1024) {
  const samples = [];
  let seen = 0;

  return {
    add(value) {
      seen++;
      if (samples.length < capacity) {
        samples.push(value);
      } else {
        // Algorithm R
        const i = Math.floor(Math.random() * seen);
        if (i < capacity) samples[i] = value;
      }
    },
    snapshot: () => [...samples],
    percentile(p) {
      if (samples.length === 0) return 0;
      const sorted = [...samples].sort((a, b) => a - b);
      const idx = Math.floor((p / 100) * sorted.length);
      return sorted[Math.min(idx, sorted.length - 1)];
    },
    count: () => seen,
  };
}

// ----- Per-model cost tracking -----
const perModel = new Map();

export function addToTotalSessionCost({ model, costUSD, durationMs }) {
  if (!perModel.has(model)) {
    perModel.set(model, { cost: 0, reservoir: createReservoir(1024) });
  }
  const entry = perModel.get(model);
  entry.cost += costUSD;
  entry.reservoir.add(durationMs);
}

export function getCostSummary() {
  const result = {};
  for (const [model, { cost, reservoir }] of perModel) {
    result[model] = {
      costUSD: cost.toFixed(4),
      calls: reservoir.count(),
      p50_ms: reservoir.percentile(50),
      p95_ms: reservoir.percentile(95),
      p99_ms: reservoir.percentile(99),
    };
  }
  return result;
}

export function _resetCost() {
  perModel.clear();
}
