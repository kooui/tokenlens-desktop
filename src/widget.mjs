// TokenLens Desktop · 挂件专用数据
//
// 挂件是「一眼看完」的界面，所以这里只算四件事：今日、近 5 小时、燃烧速率、余量焦点。
//
// 与 /api/quota 的分工：那边一页要渲染全部额度卡片和厂商状态，是全量数据；
// 这边砍成摘要级（几 KB），挂件每 30 秒轮询一次也不心疼。
//
// 口径提醒：这里所有「今日」都按**本地时区**归日。用户在中国，UTC 归日会让
// 本地 00:00-08:00 之间看到的「今日」其实是昨天的账。看总览页的口径与这里一致
// （aggregate 也改成本地日），避免同一个人在两个界面看到两个数。
import { computePlans, humanEta, sumWindow, setPrices } from './quota/local.mjs';
import { lookup } from './core/pricing.mjs';
import { SPECS } from './core/registry.mjs';

const MIN = 60_000;
const HOUR = 3600_000;

const tokenTotal = (e) =>
  (e.input || 0) + (e.output || 0) + (e.cache_read || 0) + (e.cache_write || 0) + (e.opaque_total || 0);

/** 本地时区的当天 00:00 */
export function localDayStart(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * 区间内按牌价估算花费。
 * 只算四类齐全（precision=split）且能查到牌价的事件——与 aggregate 的口径完全一致，
 * 绝不把「查不到单价」当成 0 元，也不把会话级总量硬塞进分账。
 */
function costIn(events, { from, to, tool = null, prices }) {
  let cost = 0;
  let priced = 0;
  let unpriced = 0;
  for (const e of events) {
    if (tool && e.tool !== tool) continue;
    const ts = (e.ts || 0) * 1000;
    if (ts < from || ts > to) continue;
    if (e.precision === 'total_only') { unpriced++; continue; }
    const p = lookup(e.model, prices);
    if (!p) { unpriced++; continue; }
    cost +=
      ((e.input || 0) * (p.input ?? 0) +
        (e.output || 0) * (p.output ?? 0) +
        (e.cache_read || 0) * (p.cache_read ?? 0) +
        (e.cache_write || 0) * (p.cache_write ?? 0)) / 1_000_000;
    priced++;
  }
  return { cost, priced, unpriced };
}

/**
 * 最近 windowMin 分钟的燃烧曲线，按 bucketMin 分钟一桶。
 * 用「桶」而不是原始事件，是为了让 sparkline 的点数恒定（挂件宽度固定，
 * 点数随数据量变化会让曲线忽粗忽细）。
 */
export function rateSeries(events, { now = Date.now(), windowMin = 120, bucketMin = 5 } = {}) {
  const span = windowMin * MIN;
  const step = bucketMin * MIN;
  const start = now - span;
  const n = Math.round(span / step);
  const buckets = new Array(n).fill(0);

  for (const e of events) {
    const ts = (e.ts || 0) * 1000;
    if (ts < start || ts > now) continue;
    // 落在最后一格的事件（正好 now）要夹住，否则索引越界
    const i = Math.min(n - 1, Math.floor((ts - start) / step));
    buckets[i] += tokenTotal(e);
  }

  const series = buckets.map((tokens, i) => ({
    at: start + i * step,
    tokens,
  }));
  return {
    series,
    bucketMin,
    windowMin,
    max: Math.max(1, ...buckets),
    total: buckets.reduce((s, v) => s + v, 0),
  };
}

/**
 * 选「最该被看见」的那一档额度。
 * 逻辑：已超 > 接近上限 > 正常；同级别里挑最先耗尽的（etaHours 最小）。
 * 没用 etaHours 做第一排序，是因为「已经用超了」比「预计 3 小时后超」紧急得多，
 * 而前者的 etaHours 恒为 0，混在一起排会把所有已超的都堆在前面反而看不出哪个最急。
 */
function pickFocus(plans) {
  if (!plans.length) return null;
  const rank = { over: 0, warn: 1, ok: 2 };
  return [...plans].sort((a, b) => {
    const d = (rank[a.status] ?? 3) - (rank[b.status] ?? 3);
    if (d !== 0) return d;
    const ea = a.etaHours == null ? Number.POSITIVE_INFINITY : a.etaHours;
    const eb = b.etaHours == null ? Number.POSITIVE_INFINITY : b.etaHours;
    if (ea !== eb) return ea - eb;
    return b.usedPct - a.usedPct;
  })[0];
}

const TOOL_LABEL = new Map(SPECS.map((s) => [s.id, s.label]));

/**
 * 挂件主入口。
 * events 是全量事件（已按 90 天裁剪过），state 是 aggregate 产物（含 prices/currency）。
 */
export function buildWidget({ events = [], state = {}, config = {}, now = Date.now() } = {}) {
  const prices = state.prices || {};
  const currency = state.currency || 'CNY';
  const hasPrices = !!prices && Object.keys(prices).length > 0;
  setPrices(prices); // computePlans 的 currency 单位要用到

  const dayFrom = localDayStart(now);
  const dayTo = now;
  const fiveFrom = now - 5 * HOUR;

  // ---- 今日 ----
  let todayTokens = 0;
  let todayRequests = 0;
  for (const e of events) {
    const ts = (e.ts || 0) * 1000;
    if (ts < dayFrom || ts > dayTo) continue;
    todayTokens += tokenTotal(e);
    todayRequests += e.requests || 1;
  }
  const todayCost = hasPrices ? costIn(events, { from: dayFrom, to: dayTo, prices }) : null;

  // ---- 近 5 小时 ----
  const five = sumWindow(events, { unit: 'tokens', from: fiveFrom, to: dayTo });
  const fiveCost = hasPrices ? costIn(events, { from: fiveFrom, to: dayTo, prices }) : null;

  // ---- 今日按工具分布 ----
  const byTool = new Map();
  for (const e of events) {
    const ts = (e.ts || 0) * 1000;
    if (ts < dayFrom || ts > dayTo) continue;
    byTool.set(e.tool, (byTool.get(e.tool) || 0) + tokenTotal(e));
  }
  const tools = [...byTool.entries()]
    .map(([id, tokens]) => ({
      id,
      label: TOOL_LABEL.get(id) || id,
      tokens,
      share: todayTokens > 0 ? tokens / todayTokens : 0,
    }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 5);

  // ---- 额度 ----
  const plans = computePlans(config, events, now).map((p) => ({
    id: p.id,
    label: p.label,
    tool: p.tool,
    toolLabel: p.tool ? TOOL_LABEL.get(p.tool) || p.tool : '全部工具',
    unit: p.unit,
    window: p.window,
    windowLabel: p.windowLabel,
    limit: p.limit,
    used: p.used,
    remaining: p.remaining,
    usedPct: p.usedPct,
    status: p.status,
    perHour: p.perHour,
    etaHours: p.etaHours,
    etaText: humanEta(p.etaHours),
  }));
  const focus = pickFocus(plans);

  // ---- 燃烧速率 ----
  const rate = rateSeries(events, { now });
  // 近一小时实际速率：比「用整个窗口平均」更贴近「现在正在烧多快」
  const lastHour = sumWindow(events, { unit: 'tokens', from: now - HOUR, to: now }).value;

  // 最新一条事件的时间。「数据新鲜度」必须用它，不能用 generated_at——
  // generated_at 是请求时刻，永远是刚刚，指标会永远显示绿色，等于没做。
  let latestTs = 0;
  for (const e of events) if ((e.ts || 0) > latestTs) latestTs = e.ts;

  return {
    generated_at: new Date(now).toISOString(),
    data_at: latestTs ? latestTs * 1000 : null,
    currency,
    hasPrices,
    today: {
      tokens: todayTokens,
      requests: todayRequests,
      cost: todayCost != null ? +todayCost.cost.toFixed(4) : null,
      unpriced: todayCost?.unpriced ?? 0,
      date: new Date(dayFrom).toLocaleDateString('sv-SE'), // YYYY-MM-DD
    },
    last5h: {
      tokens: five.value,
      requests: five.events,
      cost: fiveCost != null ? +fiveCost.cost.toFixed(4) : null,
    },
    rate: {
      perHour: lastHour,
      bucketMin: rate.bucketMin,
      windowMin: rate.windowMin,
      max: rate.max,
      total: rate.total,
      series: rate.series,
    },
    tools,
    plans,
    focus,
  };
}
