#!/usr/bin/env node
// TokenLens · 聚合：events.jsonl -> 按 (date, tool, model) 预聚合的轻量 state.json
// state.json 同时是 HTML 看板的数据源与「自动刷新」的轮询目标。
// 口径：total_only（会话级总量）计入总 Token 与趋势，但不参与费用、四类分账、缓存命中率。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readEvents, ensureDirs, STATE_OUT, localDate } from './schema.mjs';
import { loadPrices, loadCurrency, costOf } from './pricing.mjs';

const KEEP_DAYS = 90;

export function aggregate() {
  ensureDirs();
  const events = readEvents();
  // 用 ts 现算本地日，而不是读 e.date：既统一了口径，又让历史数据自动跟随，
  // 不需要因为「UTC 日 → 本地日」的修正去重采日志。
  const cutoffTs = Math.floor((Date.now() - KEEP_DAYS * 86400_000) / 1000);
  const map = new Map();
  const sources = new Set();
  const totalOnlySources = new Set();

  for (const e of events) {
    const ts = e.ts || 0;
    if (ts < cutoffTs) continue;
    sources.add(e.tool);
    if (e.precision === 'total_only') totalOnlySources.add(e.tool);
    const date = localDate(ts * 1000);
    const k = `${date}|${e.tool}|${e.model}`;
    const r = map.get(k) || {
      date, tool: e.tool, model: e.model,
      input: 0, output: 0, cache_read: 0, cache_write: 0,
      opaque_total: 0, requests: 0, precisions: new Set(),
    };
    r.input += e.input || 0; r.output += e.output || 0;
    r.cache_read += e.cache_read || 0; r.cache_write += e.cache_write || 0;
    r.opaque_total += e.opaque_total || 0;
    r.requests += e.requests || 1;
    r.precisions.add(e.precision || 'split');
    map.set(k, r);
  }

  const prices = loadPrices();
  const rows = [...map.values()].map((r) => {
    const precision = r.precisions.has('split') && r.precisions.has('total_only')
      ? 'mixed' : r.precisions.has('total_only') ? 'total_only' : 'split';
    const splitTokens = r.input + r.output + r.cache_read + r.cache_write;
    let cost, cost_reason = null;
    if (splitTokens === 0) {
      // 纯会话级总量：没有可计价的四类字段，绝不当作 0 元
      cost = null;
      cost_reason = 'unallocated';
    } else {
      cost = costOf(r, prices);
      if (cost === null) cost_reason = 'unpriced';
      else if (r.opaque_total > 0) cost_reason = 'partial'; // 同组里混有未分账总量
    }
    const { precisions, ...rest } = r;
    return { ...rest, precision, cost, cost_reason };
  }).sort((a, b) => a.date.localeCompare(b.date));

  const unpriced = [...new Set(rows.filter((r) => r.cost_reason === 'unpriced').map((r) => r.model))];
  const unallocated = rows.reduce((s, r) => s + r.opaque_total, 0);
  const state = {
    generated_at: new Date().toISOString(),
    schema_version: 2,
    keep_days: KEEP_DAYS,
    rows,
    prices,
    currency: loadCurrency(),
    meta: {
      sources: [...sources],
      total_only_sources: [...totalOnlySources],
      unpriced_models: unpriced,
      unallocated_tokens: unallocated,
      event_count: events.length,
      priced: unpriced.length === 0,
      note: '费用为牌价估算，非真实账单；未定价模型与会话级总量（未分账）均不计入费用。',
    },
  };
  fs.writeFileSync(STATE_OUT, JSON.stringify(state));

  // 供 agent 在文字回复里直接引用的一段摘要
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const splitTokens = sum('input') + sum('output') + sum('cache_read') + sum('cache_write');
  const cost = rows.reduce((s, r) => s + (r.cost || 0), 0);
  const summary = {
    tokens: splitTokens + unallocated,
    split_tokens: splitTokens,
    unallocated_tokens: unallocated,
    requests: sum('requests'),
    cost: prices && Object.keys(prices).length ? +cost.toFixed(4) : null,
    currency: loadCurrency(),
    days: new Set(rows.map((r) => r.date)).size,
    tools: [...sources], models: new Set(rows.map((r) => r.model)).size,
    unpriced_models: unpriced,
    total_only_sources: [...totalOnlySources],
  };
  return { state, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { summary } = aggregate();
  console.log('[tokenlens] 摘要 ' + JSON.stringify(summary));
  console.log('[tokenlens] 数据 ' + STATE_OUT);
  if (!Object.keys(loadPrices()).length) {
    console.log('[tokenlens] 未配置牌价 → 看板只显示 Token，不显示费用。按 references/pricing.md 同步价格后重跑。');
  }
  if (summary.unallocated_tokens) {
    console.log(`[tokenlens] 其中 ${summary.unallocated_tokens} Token 为会话级总量（未分账），已计入总数但不参与费用与缓存命中率。`);
  }
}
