// TokenLens Desktop · L0 本地额度推算
//
// 这是整个「余量检测」的地基：不需要任何凭据、不发一个字节，纯用本地日志算。
//
// 为什么必须有这一层：官方额度接口只覆盖少数厂商，且大多是内部接口。
// WorkBuddy、豆包、Qoder、TRAE 这些根本没有对外查询接口——想给它们看余量，
// 只有一条路：你自己告诉应用「我这个套餐是多少」，应用拿本地实测用量去减。
//
// 口径提醒：本地能测的是 token / 调用次数 / 估算花费三种量，
// 而订阅套餐的额度有时是「积分」「消息条数」「5 小时窗口内百分比」。
// 所以 unit 必须可选，不能假装 token 就等于额度。
import { lookup } from '../core/pricing.mjs';

const HOUR = 3600_000;
const DAY = 86400_000;

export const WINDOWS = {
  session5h: { label: '滚动 5 小时', kind: 'session5h' },
  day: { label: '今天（UTC）', kind: 'day' },
  week: { label: '滚动 7 天', kind: 'week' },
  month: { label: '滚动 30 天', kind: 'month' },
  custom: { label: '自定义区间', kind: 'custom' },
};

export const UNITS = {
  tokens: { label: 'Token', suffix: '' },
  requests: { label: '调用次数', suffix: '次' },
  currency: { label: '估算花费', suffix: '' },
};

export function windowRange(window, now = Date.now(), plan = {}) {
  if (window === 'custom') {
    const from = plan.from ? Date.parse(plan.from + 'T00:00:00Z') : now - 30 * DAY;
    const to = plan.to ? Date.parse(plan.to + 'T23:59:59Z') : now;
    return { from, to, label: WINDOWS.custom.label };
  }
  if (window === 'day') {
    const d = new Date(now).toISOString().slice(0, 10);
    return { from: Date.parse(d + 'T00:00:00Z'), to: now, label: WINDOWS.day.label };
  }
  if (window === 'session5h') return { from: now - 5 * HOUR, to: now, label: WINDOWS.session5h.label };
  if (window === 'week') return { from: now - 7 * DAY, to: now, label: WINDOWS.week.label };
  return { from: now - 30 * DAY, to: now, label: WINDOWS.month.label };
}

const tokenTotal = (e) =>
  (e.input || 0) + (e.output || 0) + (e.cache_read || 0) + (e.cache_write || 0) + (e.opaque_total || 0);

/**
 * 在给定区间内，按 unit 汇总某个工具（或全部工具）的用量。
 * 返回 { value, events, days }：days 用于算日均速率。
 */
export function sumWindow(events, { tool = null, unit = 'tokens', from, to }) {
  let value = 0;
  let count = 0;
  let priced = 0;
  let unpriced = 0;
  for (const e of events) {
    if (tool && e.tool !== tool) continue;
    const ts = (e.ts || 0) * 1000;
    if (ts < from || ts > to) continue;
    count++;
    if (unit === 'tokens') value += tokenTotal(e);
    else if (unit === 'requests') value += e.requests || 1;
    else {
      // currency：只有四类齐全的事件能计价，会话级总量（total_only）不计入
      if (e.precision === 'total_only') { unpriced++; continue; }
      const p = lookup(e.model, PX);
      if (!p) { unpriced++; continue; }
      value +=
        ((e.input || 0) * (p.input ?? 0) +
          (e.output || 0) * (p.output ?? 0) +
          (e.cache_read || 0) * (p.cache_read ?? 0) +
          (e.cache_write || 0) * (p.cache_write ?? 0)) / 1_000_000;
      priced++;
    }
  }
  return { value, events: count, priced, unpriced, days: Math.max((to - from) / DAY, 1 / 24) };
}

let PX = {};
export function setPrices(p) { PX = p || {}; }

/**
 * 把 config.plans 算成可直接渲染的卡片数据。
 * 每个 plan 的判定只有三种：正常 / 接近上限 / 已超。
 */
export function computePlans(config, events, now = Date.now()) {
  const plans = Array.isArray(config.plans) ? config.plans : [];
  return plans.map((plan) => {
    const range = windowRange(plan.window || 'month', now, plan);
    const unit = plan.unit || 'tokens';
    const s = sumWindow(events, { tool: plan.tool || null, unit, from: range.from, to: range.to });
    const limit = Number(plan.limit) || 0;
    const used = s.value;
    const remaining = Math.max(0, limit - used);
    const usedPct = limit > 0 ? Math.min(999, (used / limit) * 100) : 0;

    // 燃尽速率：按已经过去的时间折算，而不是按整个窗口——否则月初永远「还剩很多」
    const elapsedHours = Math.max(0.15, (now - range.from) / HOUR);
    const perHour = used / elapsedHours;
    const etaHours = perHour > 0.0001 ? remaining / perHour : null;

    // 用官方返回的百分比校准出的等效额度（如果探过）
    const cal = config.calibrations?.[plan.id];

    let status = 'ok';
    if (limit > 0 && used >= limit) status = 'over';
    else if (limit > 0 && usedPct >= (plan.alert_at ?? 80)) status = 'warn';

    return {
      id: plan.id,
      label: plan.label || plan.tool || '未命名额度',
      tool: plan.tool || null,
      unit,
      window: plan.window || 'month',
      windowLabel: range.label,
      from: new Date(range.from).toISOString().slice(0, 10),
      to: new Date(range.to).toISOString().slice(0, 10),
      limit,
      used,
      remaining,
      usedPct,
      perHour,
      perDay: perHour * 24,
      etaHours,
      status,
      events: s.events,
      unpriced: s.unpriced,
      note: plan.note || '',
      calibrated: cal || null,
    };
  });
}

/**
 * 校准：拿官方返回的「已用百分比」反推这个窗口的真实额度。
 * 例子：官方说 5 小时窗口已用 27%，本地这 5 小时记了 540 万 token → 等效额度 ≈ 2000 万。
 *
 * 只在 usedPct >= 3 时做，否则百分比太小，除出来的额度会被误差放大成噪音。
 */
export function calibrate({ events, tool, window, usedPct, now = Date.now() }) {
  if (!(usedPct >= 3)) {
    return { ok: false, reason: `官方回报已用 ${usedPct ?? '?'}%，低于 3% 时反推误差太大，先用一阵再来校准` };
  }
  const range = windowRange(window, now);
  const s = sumWindow(events, { tool, unit: 'tokens', from: range.from, to: range.to });
  if (s.events === 0) {
    return { ok: false, reason: '这个窗口内本地没有采集到该工具的用量，无法反推' };
  }
  const implied = s.value / (usedPct / 100);
  return {
    ok: true,
    implied_limit: Math.round(implied),
    sample_tokens: s.value,
    sample_events: s.events,
    used_pct: usedPct,
    window,
    measured_at: new Date(now).toISOString(),
  };
}

/** 估一个「照当前速度烧，还能撑多久」的人话版 */
export function humanEta(hours) {
  if (hours == null) return null;
  if (hours < 1) return '不到 1 小时';
  if (hours < 24) return `约 ${Math.round(hours)} 小时`;
  const d = hours / 24;
  if (d < 30) return `约 ${d.toFixed(1)} 天`;
  return `约 ${(d / 30).toFixed(1)} 个月`;
}
