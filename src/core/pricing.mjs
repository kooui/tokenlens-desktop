// TokenLens · 牌价换算
// 脚手架刻意不内置任何真实价格：查不到定价的模型只报 Token 数，标注「暂无定价」，不硬算钱。
// 价格文件结构见 references/pricing.md，单位统一为「每 1M tokens」。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './schema.mjs';

export const PRICE_FILE = process.env.TOKENLENS_PRICES || path.join(ROOT, 'references', 'pricing.json');

export function loadPrices() {
  try {
    const j = JSON.parse(fs.readFileSync(PRICE_FILE, 'utf8'));
    return j.models || {};
  } catch {
    return {};
  }
}

// 币种：从牌价文件读取，默认 CNY（国内工具为主）
export function loadCurrency() {
  try {
    const j = JSON.parse(fs.readFileSync(PRICE_FILE, 'utf8'));
    return j._currency || 'CNY';
  } catch {
    return 'CNY';
  }
}

// 去厂商前缀、点号与 p 互转等归一化，命中率需用真实日志实测
export function normalizeModel(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^(anthropic|openai|google|meta|azure|aws|bedrock)[:\/_-]/, '')
    .replace(/\.(\d+)/g, 'p$1')
    .replace(/[-_](latest|preview|exp)$/, '')
    .trim();
}

export function lookup(model, prices) {
  if (prices[model]) return prices[model];
  const n = normalizeModel(model);
  if (prices[n]) return prices[n];
  for (const [k, v] of Object.entries(prices)) {
    if (normalizeModel(k) === n) return v;
  }
  return null;
}

// 四类 token 分别计价（USD）。任一项缺单价即视为未定价。
export function costOf(row, prices, unit = 1_000_000) {
  const p = lookup(row.model, prices);
  if (!p) return null;
  const m = (n, k) => ((n || 0) * (p[k] ?? 0)) / unit;
  return (
    m(row.input, 'input') +
    m(row.output, 'output') +
    m(row.cache_read, 'cache_read') +
    m(row.cache_write, 'cache_write')
  );
}
