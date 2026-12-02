/* TokenLens Desktop · 前端
   纯手写，无框架、无构建、无外链。所有图表都是本地拼出来的 SVG。 */
'use strict';

const S = {
  view: 'overview',
  range: '7d',
  state: null,
  quota: null,
  providers: [],
  sources: [],
  config: null,
  secrets: {},
  system: null,
  trendMode: 'line',
  dtView: 'line',
  dtKey: null,
  polling: 0,
};

const $ = (id) => document.getElementById(id);
const el = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────── 数字格式 ───────── */
const fmt = (n) => {
  n = +n || 0;
  const a = Math.abs(n);
  if (a >= 1e8) return (n / 1e8).toFixed(2) + ' 亿';
  if (a >= 1e4) return (n / 1e4).toFixed(a >= 1e6 ? 0 : 1) + ' 万';
  return String(Math.round(n));
};
const fmtK = (n) => {           // 坐标轴用更短的
  n = +n || 0;
  if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(1) + '亿';
  if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(0) + '万';
  return String(Math.round(n));
};
const money = (n, cur = 'CNY') => (cur === 'USD' ? '$' : '¥') + (+n || 0).toFixed(2);
const pct1 = (n) => (Math.round(n * 10) / 10).toFixed(1) + '%';
const tot = (r) => (r.input || 0) + (r.output || 0) + (r.cache_read || 0) + (r.cache_write || 0) + (r.opaque_total || 0);

const today = () => new Date().toISOString().slice(0, 10);
const shift = (d, n) => {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const COLORS = ['var(--accent)', 'var(--accent2)', 'var(--violet)', 'var(--pink)', 'var(--warn)', 'var(--teal)', 'var(--orange)'];

/* ───────── 接口 ───────── */
async function api(path, body) {
  const opt = body === undefined
    ? { method: 'GET' }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TokenLens': '1' },
        body: JSON.stringify(body),
      };
  const r = await fetch(path, opt);
  let j;
  try { j = await r.json(); } catch { throw new Error('服务返回的不是 JSON（' + r.status + '）'); }
  if (!r.ok || j.ok === false) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

let toastTimer = 0;
function toast(msg, kind = '') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

/* ───────── 取数 ───────── */
async function loadAll() {
  const [stateRes, provRes, cfgRes, sysRes, quotaRes, srcRes] = await Promise.all([
    api('/api/state'), api('/api/providers'), api('/api/config'),
    api('/api/system'), api('/api/quota'), api('/api/sources'),
  ]);
  S.state = stateRes.state;
  S.providers = provRes.providers;
  S.secrets = provRes.secrets || {};
  S.config = cfgRes.config;
  S.system = sysRes;
  S.quota = quotaRes.quota;
  S.sources = srcRes.sources;
  if (sysRes.refreshing) watchRefresh();
}

async function reloadData() {
  const [stateRes, quotaRes] = await Promise.all([api('/api/state'), api('/api/quota')]);
  S.state = stateRes.state;
  S.quota = quotaRes.quota;
}

function watchRefresh() {
  clearInterval(S.polling);
  S.polling = setInterval(async () => {
    try {
      const sys = await api('/api/system');
      S.system = sys;
      if (!sys.refreshing) {
        clearInterval(S.polling);
        await reloadData();
        render();
        toast('数据已更新', 'ok');
      }
    } catch { /* 服务没起来就继续等 */ }
  }, 2500);
}

/* ───────── 切片 ───────── */
function rows() {
  if (!S.state) return [];
  const t = today();
  const from = S.range === 'today' ? t : S.range === '7d' ? shift(t, -6) : S.range === '30d' ? shift(t, -29) : '0000-00-00';
  return S.state.rows.filter((r) => r.date >= from && r.date <= t);
}
function dayCount() {
  return S.range === 'today' ? 1 : S.range === '7d' ? 7 : S.range === '30d' ? 30 : 0;
}
function dayList(rs) {
  const n = dayCount();
  const by = {};
  rs.forEach((r) => { by[r.date] = (by[r.date] || 0) + tot(r); });
  if (!n) {
    const dates = Object.keys(by).sort();
    if (!dates.length) return [];
    const out = [];
    for (let d = dates[0]; d <= dates[dates.length - 1]; d = shift(d, 1)) out.push({ d, v: by[d] || 0 });
    return out.slice(-120);
  }
  const t = today();
  const list = [];
  for (let i = n - 1; i >= 0; i--) { const d = shift(t, -i); list.push({ d, v: by[d] || 0 }); }
  return list;
}
function groupBy(rs, key) {
  const m = new Map();
  rs.forEach((r) => {
    const k = r[key] || 'unknown';
    const o = m.get(k) || { k, v: 0, cost: 0, requests: 0, unpriced: false };
    o.v += tot(r); o.requests += r.requests || 0;
    if (r.cost == null) o.unpriced = true; else o.cost += r.cost;
    m.set(k, o);
  });
  return [...m.values()].sort((a, b) => b.v - a.v);
}

/* ───────── 图表 ───────── */
function lineChart(list, label) {
  if (!list.length || !list.some((x) => x.v > 0)) return '<div class="empty">该范围内没有用量</div>';
  const W = 780, H = 210, padL = 52, padR = 14, padT = 12, padB = 28;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const max = Math.max(...list.map((x) => x.v)) || 1;
  const n = list.length;
  const px = (i) => (n === 1 ? padL + innerW / 2 : padL + (i * innerW) / (n - 1));
  const py = (v) => padT + innerH - (v / max) * innerH;
  const pts = list.map((x, i) => px(i).toFixed(1) + ',' + py(x.v).toFixed(1));
  const area = 'M' + padL + ',' + (padT + innerH) + ' L' + pts.join(' L') + ' L' + px(n - 1).toFixed(1) + ',' + (padT + innerH) + ' Z';
  const grid = [0, 0.5, 1].map((f) => {
    const y = padT + innerH * (1 - f);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--line)" stroke-dasharray="3 4"/>` +
      `<text x="${padL - 7}" y="${y + 4}" fill="var(--dim2)" font-size="10" text-anchor="end">${fmtK(max * f)}</text>`;
  }).join('');
  const dots = list.map((x, i) => `<circle cx="${px(i).toFixed(1)}" cy="${py(x.v).toFixed(1)}" r="${x.v > 0 ? 3.2 : 1.8}" fill="${x.v > 0 ? 'var(--accent)' : 'var(--dim2)'}"><title>${esc(x.d)} · ${fmt(x.v)} Token</title></circle>`).join('');
  const labels = list.map((x, i) => {
    if (n > 12 && i % Math.ceil(n / 8) !== 0 && i !== n - 1) return '';
    return `<text x="${px(i).toFixed(1)}" y="${H - 8}" fill="var(--dim2)" font-size="10" text-anchor="middle">${esc(n === 1 ? x.d : x.d.slice(5))}</text>`;
  }).join('');
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">` +
    `<defs><linearGradient id="gFill" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="var(--accent)" stop-opacity=".30"/>` +
    `<stop offset="100%" stop-color="var(--accent)" stop-opacity=".01"/></linearGradient></defs>` +
    grid + `<path d="${area}" fill="url(#gFill)"/>` +
    `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>` +
    dots + labels + '</svg>';
}

// GitHub 风格热力图：列=周，行=星期。必须按真实星期对齐，否则星期标签与日期对不上。
function heatmap(list) {
  if (!list.length || !list.some((x) => x.v > 0)) return '<div class="empty">该范围内没有用量</div>';
  const cell = 13, gap = 3, padL = 26, padT = 20;
  const max = Math.max(...list.map((x) => x.v)) || 1;
  const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
  const dow = (d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0=周一
  const lead = dow(list[0].d);
  const slots = [];
  for (let i = 0; i < lead; i++) slots.push(null);
  list.forEach((x) => slots.push(x));
  const weeks = Math.ceil(slots.length / 7);
  const W = padL + weeks * (cell + gap) + 8, H = padT + 7 * (cell + gap) + 4;
  const rects = slots.map((x, i) => {
    if (!x) return '';
    const col = Math.floor(i / 7), row = i % 7;
    const op = x.v > 0 ? 0.16 + (x.v / max) * 0.84 : 0.08;
    const fill = x.v > 0 ? 'var(--accent)' : 'var(--panel3)';
    return `<rect x="${padL + col * (cell + gap)}" y="${padT + row * (cell + gap)}" width="${cell}" height="${cell}" rx="3" fill="${fill}" opacity="${op.toFixed(2)}"><title>${esc(x.d)}（周${WEEK[row]}）· ${fmt(x.v)} Token</title></rect>`;
  }).join('');
  const wd = WEEK.map((s, i) => `<text x="${padL - 6}" y="${padT + i * (cell + gap) + cell - 2}" fill="var(--dim2)" font-size="9" text-anchor="end">${s}</text>`).join('');
  const legend = `<text x="${padL}" y="10" fill="var(--dim2)" font-size="9.5">少</text>` +
    [0.18, 0.42, 0.68, 1].map((op, i) => `<rect x="${padL + 15 + i * 14}" y="2" width="10" height="10" rx="2" fill="var(--accent)" opacity="${op}"/>`).join('') +
    `<text x="${padL + 15 + 4 * 14 + 3}" y="10" fill="var(--dim2)" font-size="9.5">多</text>`;
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="每日用量热力图">${legend}${wd}${rects}</svg>`;
}

function pieChart(groups, unitLabel = 'Token') {
  if (!groups.length) return '<div class="empty">无数据</div>';
  const g = groups.slice(0, 6);
  const rest = groups.slice(6).reduce((s, x) => s + x.v, 0);
  if (rest > 0) g.push({ k: '其他', v: rest });
  const total = g.reduce((s, x) => s + x.v, 0) || 1;
  const cx = 66, cy = 66, r = 56, ir = 35;
  let acc = -Math.PI / 2;
  const arcs = g.map((x, i) => {
    const ang = (x.v / total) * Math.PI * 2;
    const s0 = acc, s1 = acc + ang; acc = s1;
    const large = ang > Math.PI ? 1 : 0;
    const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`;
    const d = `M${p(r, s0)} A${r},${r} 0 ${large} 1 ${p(r, s1)} L${p(ir, s1)} A${ir},${ir} 0 ${large} 0 ${p(ir, s0)} Z`;
    return `<path d="${d}" fill="${COLORS[i % COLORS.length]}" opacity=".88"><title>${esc(x.k)} · ${pct1((x.v / total) * 100)} · ${fmt(x.v)} ${unitLabel}</title></path>`;
  }).join('');
  const center = `<text x="${cx}" y="${cy + 1}" fill="var(--fg)" font-size="13" font-weight="700" text-anchor="middle">${fmtK(total)}</text>` +
    `<text x="${cx}" y="${cy + 15}" fill="var(--dim2)" font-size="9" text-anchor="middle">${unitLabel}</text>`;
  const legend = g.map((x, i) =>
    `<div class="row"><i style="background:${COLORS[i % COLORS.length]}"></i>` +
    `<span class="nm" title="${esc(x.k)}">${esc(x.k)}</span>` +
    `<span class="vl">${pct1((x.v / total) * 100)}</span></div>`).join('');
  return `<div class="pie-wrap"><svg viewBox="0 0 132 132" role="img" aria-label="占比饼图">${arcs}${center}</svg>` +
    `<div class="pie-legend">${legend}</div></div>`;
}

function multiLine(dates, series) {
  if (!series.length) return '<div class="empty">该筛选条件下没有用量</div>';
  const W = 780, H = 240, padL = 52, padR = 14, padT = 14, padB = 30;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  let max = 0;
  series.forEach((s) => s.values.forEach((v) => { if (v > max) max = v; }));
  max = max || 1;
  const n = dates.length;
  const px = (i) => (n === 1 ? padL + innerW / 2 : padL + (i * innerW) / (n - 1));
  const py = (v) => padT + innerH - (v / max) * innerH;
  const grid = [0, 0.5, 1].map((f) => {
    const y = padT + innerH * (1 - f);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--line)" stroke-dasharray="3 4"/>` +
      `<text x="${padL - 7}" y="${y + 4}" fill="var(--dim2)" font-size="10" text-anchor="end">${fmtK(max * f)}</text>`;
  }).join('');
  const labels = dates.map((d, i) => {
    if (n > 12 && i % Math.ceil(n / 8) !== 0 && i !== n - 1) return '';
    return `<text x="${px(i).toFixed(1)}" y="${H - 8}" fill="var(--dim2)" font-size="10" text-anchor="middle">${esc(n === 1 ? d : d.slice(5))}</text>`;
  }).join('');
  const lines = series.map((s) => {
    const pts = s.values.map((v, i) => px(i).toFixed(1) + ',' + py(v).toFixed(1)).join(' ');
    const dots = s.values.map((v, i) => (v > 0 ? `<circle cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="2.4" fill="${s.color}"/>` : '')).join('');
    return `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><title>${esc(s.name)}</title></polyline>` + dots;
  }).join('');
  const legend = `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="多序列趋势">${grid}${lines}${labels}</svg>` + legend;
}

/* ───────── 总览 ───────── */
function renderKPIs(rs) {
  let tokens = 0, req = 0, cin = 0, cr = 0, cw = 0, cost = 0, opaque = 0, unpriced = false, partial = false;
  rs.forEach((r) => {
    tokens += tot(r); req += r.requests || 0;
    cin += r.input || 0; cr += r.cache_read || 0; cw += r.cache_write || 0;
    opaque += r.opaque_total || 0;
    if (r.cost == null) { if (r.cost_reason === 'unpriced') unpriced = true; } else cost += r.cost;
    if (r.cost_reason === 'partial') partial = true;
  });
  const priced = S.state.prices && Object.keys(S.state.prices).length > 0;
  const hit = cin + cr + cw > 0 ? pct1((cr / (cin + cr + cw)) * 100) : '—';
  const days = new Set(rs.map((r) => r.date)).size;
  const cards = [
    ['总 TOKEN', fmt(tokens), opaque > 0 ? `含 ${fmt(opaque)} 未分账 · ${days} 天` : `${days} 天 · ${rs.length} 条聚合`, 'var(--accent)'],
    ['估算花费', priced ? money(cost, S.state.currency) : '—', !priced ? '未配置牌价，只报 Token' : unpriced || partial ? '部分模型无定价，未计入' : '按官方牌价估算', 'var(--accent2)'],
    ['请求数', fmt(req), '按消息 ID 去重后的调用次数', 'var(--violet)'],
    ['缓存命中率', hit, opaque > 0 ? '仅按四类分账部分计算' : '缓存读 ÷ (输入+缓存读+缓存写)', 'var(--warn)'],
  ];
  $('kpis').innerHTML = cards.map(([l, v, s, c]) =>
    `<div class="kpi" style="--k:${c}"><div class="label">${esc(l)}</div>` +
    `<div class="value">${esc(v)}</div><div class="sub">${esc(s)}</div></div>`).join('');
}

function renderOverview() {
  const rs = rows();
  renderKPIs(rs);
  const list = dayList(rs);
  $('ovTrend').innerHTML = S.trendMode === 'heat' ? heatmap(list) : lineChart(list, '每日 Token 趋势');
  $('ovPieTool').innerHTML = pieChart(groupBy(rs, 'tool'));
  $('ovPieModel').innerHTML = pieChart(groupBy(rs, 'model'));

  const strip = [];
  (S.quota?.plans || []).forEach((p) => {
    const cls = p.status === 'over' ? 'bad' : p.status === 'warn' ? 'warn' : 'ok';
    const tail = p.status === 'over' ? '额度已用尽'
      : p.etaText ? `还能用 ${p.etaText}`
      : p.remaining > 0 ? '近期没有消耗' : '已无余量';
    strip.push(`<div class="item"><div class="nm">${esc(p.label)}<span class="tag ${cls}">${esc(p.status === 'over' ? '已超' : p.status === 'warn' ? '接近' : '正常')}</span></div>` +
      `<div class="v">${fmt(p.remaining)}<span style="font-size:11px;color:var(--dim2)"> / ${fmt(p.limit)}</span></div>` +
      `<div class="s">${esc(p.windowLabel)} · ${esc(tail)}</div></div>`);
  });
  S.providers.forEach((p) => {
    const l = p.last;
    if (!l || !l.ok) return;
    if (p.kind === 'plan' && l.windows?.length) {
      l.windows.slice(0, 2).forEach((w) => {
        strip.push(`<div class="item"><div class="nm">${esc(p.label)} · ${esc(w.label)}<span class="tag ok">官方</span></div>` +
          `<div class="v">${w.remainingPct == null ? '—' : pct1(w.remainingPct)}</div>` +
          `<div class="s">已用 ${w.usedPct == null ? '—' : pct1(w.usedPct)}</div></div>`);
      });
    } else if (l.balances?.length) {
      const b = l.balances[0];
      strip.push(`<div class="item"><div class="nm">${esc(p.label)}<span class="tag ok">官方</span></div>` +
        `<div class="v">${money(b.amount, b.currency)}</div><div class="s">${esc(b.label || '可用余额')}</div></div>`);
    }
  });
  $('ovQuota').innerHTML = strip.length ? strip.join('')
    : '<div class="empty"><b>还没有任何余量数据</b><span>去「余量」页配置套餐额度，或用官方接口查一次。</span></div>';
}

/* ───────── 趋势 ───────── */
function renderTrend() {
  const rs = rows();
  const list = dayList(rs);
  $('trChart').innerHTML = S.trendMode === 'heat' ? heatmap(list) : lineChart(list, '每日 Token 趋势');
  const by = new Map();
  rs.forEach((r) => {
    const o = by.get(r.date) || { date: r.date, tok: 0, req: 0, cost: 0, unpriced: false, tools: new Set() };
    o.tok += tot(r); o.req += r.requests || 0; o.tools.add(r.tool);
    if (r.cost == null) o.unpriced = true; else o.cost += r.cost;
    by.set(r.date, o);
  });
  const list2 = [...by.values()].sort((a, b) => b.date.localeCompare(a.date));
  const priced = S.state.prices && Object.keys(S.state.prices).length > 0;
  $('trHint').textContent = list2.length + ' 天';
  $('trTable').innerHTML = list2.length
    ? '<table><thead><tr><th class="l">日期</th><th>Token</th><th>请求</th>' +
      (priced ? '<th>估算花费</th>' : '') + '<th class="l">涉及工具</th></tr></thead><tbody>' +
      list2.map((x) => `<tr><td class="l">${esc(x.date)}</td><td>${fmt(x.tok)}</td><td>${fmt(x.req)}</td>` +
        (priced ? `<td>${x.unpriced ? '<span class="tag">部分无价</span>' : money(x.cost, S.state.currency)}</td>` : '') +
        `<td class="l">${[...x.tools].map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}</td></tr>`).join('') +
      '</tbody></table>'
    : '<div class="empty">该范围内没有数据</div>';
}

/* ───────── 明细 ───────── */
function detailSeries(rs) {
  let filt = rs;
  if (S.dtKey) {
    const i = S.dtKey.indexOf(':');
    const k = S.dtKey.slice(0, i), v = S.dtKey.slice(i + 1);
    filt = rs.filter((r) => r[k] === v);
  }
  const dates = dayList(filt).map((x) => x.d);
  const groups = new Map();
  filt.forEach((r) => {
    const name = r.tool + ' · ' + r.model;
    if (!groups.has(name)) groups.set(name, new Map());
    const m = groups.get(name);
    m.set(r.date, (m.get(r.date) || 0) + tot(r));
  });
  const names = [...groups.keys()].sort((a, b) => {
    const sum = (n) => [...groups.get(n).values()].reduce((s, v) => s + v, 0);
    return sum(b) - sum(a);
  }).slice(0, 6);
  return {
    dates,
    series: names.map((n, i) => ({
      name: n, color: COLORS[i % COLORS.length],
      values: dates.map((d) => groups.get(n).get(d) || 0),
    })),
  };
}

function renderDetail() {
  const rs = rows();
  const tools = [...new Set(rs.map((r) => r.tool))];
  const models = [...new Set(rs.map((r) => r.model))];
  let html = `<button class="chip${S.dtKey === null ? ' on' : ''}" data-k="">全部</button>`;
  tools.forEach((t) => { html += `<button class="chip${S.dtKey === 'tool:' + t ? ' on' : ''}" data-k="tool:${esc(t)}">工具 · ${esc(t)}</button>`; });
  if (tools.length > 1) models.slice(0, 14).forEach((m) => { html += `<button class="chip${S.dtKey === 'model:' + m ? ' on' : ''}" data-k="model:${esc(m)}">模型 · ${esc(m)}</button>`; });
  $('dtChips').innerHTML = html;

  if (!rs.length) { $('dtBody').innerHTML = '<div class="empty"><b>还没有采集到数据</b><span>确认本机工具的日志目录存在，或点右上角「重新采集」。</span></div>'; return; }

  if (S.dtView === 'table') {
    const m = new Map();
    rs.forEach((r) => {
      const k = r.tool + '\u0001' + r.model;
      const o = m.get(k) || { tool: r.tool, model: r.model, input: 0, output: 0, cache_read: 0, cache_write: 0, opaque: 0, req: 0, cost: 0, reasons: {} };
      o.input += r.input || 0; o.output += r.output || 0; o.cache_read += r.cache_read || 0;
      o.cache_write += r.cache_write || 0; o.opaque += r.opaque_total || 0; o.req += r.requests || 0;
      if (r.cost == null) o.reasons[r.cost_reason || 'unpriced'] = true; else o.cost += r.cost;
      if (r.cost_reason === 'partial') o.reasons.partial = true;
      m.set(k, o);
    });
    const list = [...m.values()].sort((a, b) => tot(b) - tot(a)).slice(0, 20);
    const priced = S.state.prices && Object.keys(S.state.prices).length > 0;
    $('dtBody').innerHTML = '<table><thead><tr><th class="l">工具</th><th class="l">模型</th><th>请求</th>' +
      '<th>输入</th><th>输出</th><th>缓存读</th><th>缓存写</th><th>合计</th>' + (priced ? '<th>估算</th>' : '') +
      '</tr></thead><tbody>' + list.map((x) => {
        let c = '<span class="tag">未分账</span>';
        if (!x.reasons.unallocated || x.cost > 0) {
          c = x.reasons.unpriced ? '<span class="tag">无定价</span>'
            : x.reasons.partial ? '<span class="tag">部分未分账</span> ' + money(x.cost, S.state.currency)
            : money(x.cost, S.state.currency);
        }
        return `<tr><td class="l"><span class="tag">${esc(x.tool)}</span></td><td class="l">${esc(x.model)}</td>` +
          `<td>${fmt(x.req)}</td><td>${fmt(x.input)}</td><td>${fmt(x.output)}</td>` +
          `<td>${fmt(x.cache_read)}</td><td>${fmt(x.cache_write)}</td><td><b>${fmt(tot(x))}</b></td>` +
          (priced ? `<td>${c}</td>` : '') + '</tr>';
      }).join('') + '</tbody></table>';
    return;
  }

  const d = detailSeries(rs);
  $('dtBody').innerHTML = d.series.length && d.series.some((s) => s.values.some((v) => v > 0))
    ? multiLine(d.dates, d.series)
    : '<div class="empty">该筛选条件下没有用量</div>';
}

/* ───────── 余量 ───────── */
const TIER_CLASS = { official: 't-official', 'official-repo': 't-official-repo', community: 't-community' };

function renderQuota() {
  const q = S.quota;
  if (!q) return;

  // L0
  if (!q.plans.length) {
    $('plans').innerHTML = '<div class="empty"><b>还没有配置任何额度</b><span>点右上「＋ 新增额度」，填上你套餐的总量，剩下的交给本地推算。</span></div>';
  } else {
    $('plans').innerHTML = q.plans.map((p) => {
      const cls = p.status;
      const unit = p.unit === 'requests' ? ' 次' : p.unit === 'currency' ? '' : '';
      const show = (v) => (p.unit === 'currency' ? money(v, S.state.currency) : fmt(v) + unit);
      return `<div class="plan ${cls}">
        <div class="plan-top"><b>${esc(p.label)}</b><span class="win">${esc(p.windowLabel)}</span></div>
        <div class="plan-num"><span class="big">${show(p.remaining)}</span><span class="of">剩余 / 共 ${show(p.limit)}</span></div>
        <div class="bar"><i class="${cls}" style="width:${Math.min(100, p.usedPct).toFixed(1)}%"></i></div>
        <div class="plan-foot">
          <span><span class="k">已用</span> ${pct1(p.usedPct)}</span>
          <span><span class="k">日均</span> ${p.unit === 'currency' ? money(p.perDay, S.state.currency) : fmt(p.perDay)}</span>
          <span><span class="k">预计</span> ${p.status === 'over' ? '已用尽' : p.etaText ? '还能 ' + esc(p.etaText) : '—'}</span>
        </div>
        ${p.calibrated ? `<div class="plan-foot"><span class="tag t-official-repo">已用官方数据校准</span><span>等效额度 ≈ ${fmt(p.calibrated.implied_limit)}</span></div>` : ''}
        <div class="plan-acts">
          <button class="btn sm" data-plan-edit="${esc(p.id)}">编辑</button>
          <button class="btn sm" data-plan-del="${esc(p.id)}">删除</button>
        </div>
      </div>`;
    }).join('');
  }

  // L1 / L2
  const netOn = !!S.config?.network?.enabled;
  $('netHint').innerHTML = netOn
    ? '<span style="color:var(--accent2)">联网总闸已开</span> · 逐家授权后才发请求'
    : '联网总闸关闭 · 只显示本地推算';

  $('providers').innerHTML = S.providers.map((p) => {
    const l = p.last;
    let body = '';

    if (l && l.ok) {
      if (p.kind === 'plan' && l.windows?.length) {
        body += '<div class="win-list">' + l.windows.map((w) => {
          const rem = w.remainingPct;
          const cls = rem == null ? '' : rem <= 10 ? 'over' : rem <= 30 ? 'warn' : '';
          return `<div class="win-row">
            <div class="t"><span class="nm">${esc(w.label)}</span>
              <span class="pc">余 ${rem == null ? '—' : pct1(rem)}</span></div>
            <div class="bar"><i class="${cls}" style="width:${w.usedPct == null ? 0 : Math.min(100, w.usedPct).toFixed(1)}%"></i></div>
            <div class="t"><span class="rs">已用 ${w.usedPct == null ? '—' : pct1(w.usedPct)}${w.count != null ? ' · 额度 ' + esc(w.count) + (w.unit ? ' ' + esc(w.unit) : '') : ''}</span>
              ${w.resetAtMs ? `<span class="rs" style="margin-left:auto">重置于 ${new Date(w.resetAtMs).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>` : ''}</div>
          </div>`;
        }).join('') + '</div>';
      } else if (l.balances?.length) {
        body += l.balances.map((b) => `<div>
          <div class="bal"><span class="amt">${b.amount == null ? '—' : money(b.amount, b.currency)}</span><span class="lab">${esc(b.label || '')}</span></div>
          ${b.parts?.length ? `<div class="bal-parts">${b.parts.map((x) => `<span>${esc(x.label)} ${x.amount == null ? '—' : money(x.amount, b.currency)}</span>`).join('')}</div>` : ''}
        </div>`).join('');
      }
      if (l.extra?.length) {
        body += '<div class="bal-parts">' + l.extra.map((x) => `<span>${esc(x.label)}：${esc(x.text ?? (x.usedPct != null ? pct1(x.usedPct) : '—'))}</span>`).join('') + '</div>';
      }
      body += `<div class="prov-fine" style="border:0;padding:0">更新于 ${new Date(l.at).toLocaleTimeString('zh-CN')} · ${l.ms}ms${l.usedAuth && l.usedAuth !== 'primary' ? ' · 鉴权回退生效' : ''}</div>`;
    } else if (l && !l.ok) {
      body += `<div class="prov-err">${esc(l.error)}${l.hint ? `<span class="hint">${esc(l.hint)}</span>` : ''}</div>`;
    } else if (!p.configured) {
      body += `<div class="prov-fine" style="border:0;padding:0">还没有凭据。${esc(p.credential.hint)}</div>`;
    } else if (!p.allowed) {
      body += `<div class="prov-fine" style="border:0;padding:0">凭据已就绪（${esc(p.credentialFrom)}），但还没在设置里授权这家的请求。</div>`;
    } else {
      body += '<div class="prov-fine" style="border:0;padding:0">就绪，点「查询」发起一次请求。</div>';
    }

    return `<div class="prov">
      <div class="prov-hd">
        <b>${esc(p.label)}</b>
        <span class="tag ${TIER_CLASS[p.tier] || ''}">${esc(p.tierLabel)}</span>
        <span class="tag">${p.kind === 'plan' ? '套餐用量' : '余额'}</span>
        ${p.tested === 'none'
          ? '<span class="tag warn">未验证</span>'
          : `<span class="tag" title="用无效凭据真实请求过一次：端点、鉴权路径、错误解析均已确认；但没拿到过成功响应，字段解析未验证">仅验鉴权</span>`}
        <span class="grow"></span>
      </div>
      ${body}
      <div class="prov-fine">${esc(p.note)}
        <a href="${esc(p.source)}" target="_blank" rel="noreferrer noopener">来源</a>
      </div>
      ${p.measured ? `<div class="prov-fine" style="border:0;padding:0;margin-top:-4px"
        title="${esc(p.measured.observed)}">实测 ${esc(p.measured.at)} · 无效凭据 → HTTP ${esc(p.measured.code)}
        <span style="display:block;opacity:.8;margin-top:1px">${esc(p.measured.observed.slice(0, 92))}${p.measured.observed.length > 92 ? '…' : ''}</span></div>` : ''}
      <div class="prov-acts">
        <button class="btn sm primary" data-probe="${esc(p.id)}" ${!p.configured || !p.allowed || !netOn ? 'disabled' : ''}>查询</button>
        ${p.kind === 'plan' ? `<button class="btn sm" data-calib="${esc(p.id)}" ${!l || !l.ok ? 'disabled' : ''}>用这次结果校准本地额度</button>` : ''}
      </div>
    </div>`;
  }).join('');

  // 未配额度的工具
  const free = (q.tools || []).filter((t) => !t.hasPlan);
  $('freeTools').innerHTML = free.length
    ? '<table><thead><tr><th class="l">工具</th><th>最近 5 小时</th><th>今天</th><th>近 7 天</th><th class="l">官方接口</th><th></th></tr></thead><tbody>' +
      free.map((t) => `<tr>
        <td class="l"><b>${esc(t.label)}</b></td>
        <td>${fmt(t.last5h)}</td><td>${fmt(t.today)}</td><td>${fmt(t.week)}</td>
        <td class="l">${t.providerId ? '<span class="tag ok">可查</span>' : '<span class="tag">无</span>'}</td>
        <td><button class="btn sm" data-plan-new="${esc(t.id)}">配置额度</button></td>
      </tr>`).join('') + '</tbody></table>'
    : '<div class="empty"><b>全部已配置</b><span>已采集的工具都配了额度，没有遗漏。</span></div>';
}

/* ───────── 设置 ───────── */
function renderSettings() {
  const netOn = !!S.config?.network?.enabled;
  $('netEnabled').checked = netOn;

  $('netList').innerHTML = S.providers.map((p) => {
    const on = !!S.config?.network?.allowed?.[p.id];
    return `<div class="rowline">
      <label class="switch" style="padding:0">
        <input type="checkbox" data-allow="${esc(p.id)}" ${on ? 'checked' : ''} ${netOn ? '' : 'disabled'}>
        <span class="track"></span>
      </label>
      <div class="grow"><div class="nm">${esc(p.label)} <span class="tag ${TIER_CLASS[p.tier] || ''}">${esc(p.tierLabel)}</span></div>
        <div class="ds">${esc(p.preview.method)} <code>${esc(p.preview.host)}</code>${p.preview.hasFallbackAuth ? ' · 401 时自动回退鉴权方式' : ''}</div></div>
    </div>`;
  }).join('');

  $('secrets').innerHTML = S.providers.map((p) => {
    const s = S.secrets[p.id];
    const autoFile = (p.credential.autoFiles || []).find((f) => f.exists);
    return `<div class="rowline" style="flex-wrap:wrap">
      <div class="grow" style="min-width:180px">
        <div class="nm">${esc(p.label)}</div>
        <div class="ds">${esc(p.credential.label)}
          ${s ? ` · 已保存 · 末四位 ${esc(s.tail)}` : autoFile ? ' · 检测到本机登录态，可直接用' : ` · 未配置（可设环境变量 ${esc((p.credential.envNames || [])[0] || '')}）`}</div>
      </div>
      <div class="w-act" style="flex:1 1 220px">
        <input type="password" placeholder="粘贴 API Key（仅存本机）" data-key-input="${esc(p.id)}" autocomplete="off" spellcheck="false">
        <button class="btn sm" data-key-save="${esc(p.id)}">保存</button>
        ${s ? `<button class="btn sm" data-key-del="${esc(p.id)}">清除</button>` : ''}
      </div>
    </div>`;
  }).join('');

  const ready = S.sources.filter((s) => s.status === 'ready');
  $('srcHint').textContent = `${ready.length} 个已启用 / 共登记 ${S.sources.length} 个`;
  $('sources').innerHTML = S.sources.map((s) => `<div class="rowline">
    <span class="tag ${s.status === 'ready' ? 'ok' : ''}">${s.status === 'ready' ? '采集' : '待验'}</span>
    <div class="grow"><div class="nm">${esc(s.label)}</div><div class="ds">${esc(s.note || (s.roots.length ? s.roots.join(' · ') : '路径待核对'))}</div></div>
    <span class="tag">${esc(s.region === 'cn' ? '国内' : '海外')}</span>
  </div>`).join('');

  const sys = S.system || {};
  $('sysInfo').innerHTML = [
    ['版本', 'v' + (sys.version || '0.1.0')],
    ['Node', sys.node || '—'],
    ['平台', sys.platform || '—'],
    ['内置 SQLite', sys.sqlite ? '可用' : '不可用（Node < 22.5）'],
    ['事件库', sys.dataDir || '—'],
    ['配置目录', sys.confDir || '—'],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('dataDir').textContent = sys.dataDir || '~/.tokenlens';
}

/* ───────── 额度弹层 ───────── */
const VIEW_META = {
  overview: ['总览', '本机全部 AI 工具的 Token 消耗'],
  trend: ['趋势', '按日看用量起伏，找出异常峰值'],
  detail: ['工具与模型', '谁在烧 token，烧在哪个模型上'],
  quota: ['余量', '套餐还剩多少——官方接口 + 本地推算'],
  settings: ['设置', '联网、凭据、数据源'],
};

function openPlanModal(plan) {
  const tools = (S.quota?.tools || []).map((t) => ({ id: t.id, label: t.label }));
  const p = plan || { label: '', tool: '', unit: 'tokens', window: 'month', limit: '', alert_at: 80, note: '' };
  $('modalTitle').textContent = plan ? '编辑额度' : '新增额度';
  $('modalBody').innerHTML = `
    <div class="field"><label>名称</label>
      <input id="f-label" value="${esc(p.label)}" placeholder="例如：Claude Pro 周额度">
      <span class="tip">只影响显示，随你写。</span></div>
    <div class="field-2">
      <div class="field"><label>工具</label>
        <select id="f-tool"><option value="">全部工具合计</option>
          ${tools.map((t) => `<option value="${esc(t.id)}" ${p.tool === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
        </select><span class="tip">套餐只覆盖某一个工具时，务必选它，否则会被其他工具的用量污染。</span></div>
      <div class="field"><label>计量单位</label>
        <select id="f-unit">
          <option value="tokens" ${p.unit === 'tokens' ? 'selected' : ''}>Token</option>
          <option value="requests" ${p.unit === 'requests' ? 'selected' : ''}>调用次数</option>
          <option value="currency" ${p.unit === 'currency' ? 'selected' : ''}>估算花费</option>
        </select><span class="tip">官方额度是「Token」就选 Token；是「条数」就选调用次数。</span></div>
    </div>
    <div class="field-2">
      <div class="field"><label>额度窗口</label>
        <select id="f-window">
          <option value="session5h" ${p.window === 'session5h' ? 'selected' : ''}>滚动 5 小时</option>
          <option value="day" ${p.window === 'day' ? 'selected' : ''}>今天（UTC）</option>
          <option value="week" ${p.window === 'week' ? 'selected' : ''}>滚动 7 天</option>
          <option value="month" ${p.window === 'month' ? 'selected' : ''}>滚动 30 天</option>
        </select></div>
      <div class="field"><label>额度上限</label>
        <input id="f-limit" type="number" min="0" step="any" value="${p.limit ?? ''}" placeholder="例如 20000000">
        <span class="tip">单位与上面选择一致。</span></div>
    </div>
    <div class="field-2">
      <div class="field"><label>告警阈值（已用 %）</label>
        <input id="f-alert" type="number" min="1" max="100" value="${p.alert_at ?? 80}"></div>
      <div class="field"><label>备注</label><input id="f-note" value="${esc(p.note || '')}" placeholder="可选"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" id="f-cancel">取消</button>
      <button class="btn primary" id="f-save">保存</button>
    </div>`;
  $('modal').hidden = false;
  $('f-label').focus();

  $('f-cancel').onclick = () => { $('modal').hidden = true; };
  $('f-save').onclick = async () => {
    const plans = (S.config.plans || []).slice();
    const next = {
      id: plan?.id || 'p' + Date.now().toString(36),
      label: $('f-label').value.trim() || $('f-tool').selectedOptions[0].textContent,
      tool: $('f-tool').value || null,
      unit: $('f-unit').value,
      window: $('f-window').value,
      limit: Number($('f-limit').value) || 0,
      alert_at: Number($('f-alert').value) || 80,
      note: $('f-note').value.trim(),
    };
    if (!next.limit) { toast('额度上限得填个大于 0 的数', 'bad'); return; }
    const i = plans.findIndex((x) => x.id === next.id);
    if (i >= 0) plans[i] = next; else plans.push(next);
    try {
      await api('/api/plans', { plans });
      S.config = (await api('/api/config')).config;
      await reloadData();
      render();
      $('modal').hidden = true;
      toast('额度已保存', 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  };
}

/* ───────── 渲染调度 ───────── */
function render() {
  if (!S.state) return;
  const [title, sub] = VIEW_META[S.view] || ['', ''];
  $('viewTitle').textContent = title;
  $('viewSub').textContent = sub;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('on', b.dataset.view === S.view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === 'view-' + S.view));

  if (S.view === 'overview') renderOverview();
  if (S.view === 'trend') renderTrend();
  if (S.view === 'detail') renderDetail();
  if (S.view === 'quota') renderQuota();
  if (S.view === 'settings') renderSettings();

  const gen = S.state.generated_at ? new Date(S.state.generated_at).toLocaleTimeString('zh-CN') : '—';
  $('stamp').textContent = '更新 ' + gen;
  const netOn = !!S.config?.network?.enabled;
  $('netDot').className = 'net-dot ' + (netOn ? 'on' : 'off');
  $('netLabel').textContent = netOn ? '联网已开' : '离线';

  const un = S.state.meta?.unallocated_tokens || 0;
  const src = (S.state.meta?.sources || []).join('、') || '无';
  $('footMeta').innerHTML = `数据源：${esc(src)} · 保留近 ${esc(S.state.keep_days || 90)} 天 · schema v${esc(S.state.schema_version || 1)}` +
    (un > 0 ? ` · 其中 ${fmt(un)} token 为会话级总量，已计入总数但不参与费用` : '');

  const warn = (S.quota?.plans || []).filter((p) => p.status !== 'ok').length;
  const badge = $('quotaBadge');
  badge.hidden = warn === 0;
  badge.textContent = warn;
}

/* ───────── 事件 ───────── */
function bind() {
  $('nav').addEventListener('click', (e) => {
    const b = e.target.closest('.nav-item');
    if (!b) return;
    S.view = b.dataset.view;
    render();
  });

  document.body.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { S.view = goto.dataset.goto; render(); return; }
  });

  $('rangeTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    S.range = b.dataset.r;
    [...$('rangeTabs').children].forEach((x) => x.classList.toggle('on', x === b));
    render();
  });

  const segBind = (id, fn) => $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    [...$(id).children].forEach((x) => x.classList.toggle('on', x === b));
    fn(b);
    render();
  });
  segBind('ovTrendTabs', (b) => { S.trendMode = b.dataset.t; });
  segBind('trTabs', (b) => { S.trendMode = b.dataset.t; });
  segBind('dtTabs', (b) => { S.dtView = b.dataset.v; });

  $('dtChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    S.dtKey = b.dataset.k || null;
    render();
  });

  $('refreshBtn').addEventListener('click', async () => {
    const btn = $('refreshBtn');
    btn.disabled = true;
    toast('正在扫描本机日志…');
    try {
      await api('/api/refresh', {});
      await loadAll();
      render();
      toast('采集完成', 'ok');
    } catch (e) { toast('采集失败：' + e.message, 'bad'); }
    btn.disabled = false;
  });

  $('addPlan').addEventListener('click', () => openPlanModal(null));
  $('modalX').addEventListener('click', () => { $('modal').hidden = true; });
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modal').hidden = true; });

  // 余量页的按钮用事件委托（内容是动态渲染的）
  $('view-quota').addEventListener('click', async (e) => {
    const probe = e.target.closest('[data-probe]');
    const calib = e.target.closest('[data-calib]');
    const del = e.target.closest('[data-plan-del]');
    const edit = e.target.closest('[data-plan-edit]');
    const fresh = e.target.closest('[data-plan-new]');

    if (fresh) {
      openPlanModal({ label: (S.quota.tools.find((t) => t.id === fresh.dataset.planNew) || {}).label || '', tool: fresh.dataset.planNew, unit: 'tokens', window: 'month', limit: '', alert_at: 80, note: '' });
      return;
    }
    if (edit) {
      const p = S.quota.plans.find((x) => x.id === edit.dataset.planEdit);
      if (p) openPlanModal({ ...p, limit: p.limit });
      return;
    }
    if (del) {
      const plans = (S.config.plans || []).filter((x) => x.id !== del.dataset.planDel);
      try {
        await api('/api/plans', { plans });
        S.config = (await api('/api/config')).config;
        await reloadData(); render();
        toast('已删除', 'ok');
      } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    if (probe) {
      const id = probe.dataset.probe;
      probe.disabled = true;
      probe.textContent = '查询中…';
      try {
        const r = await api('/api/probe', { id });
        const res = await api('/api/providers');
        S.providers = res.providers;
        render();
        toast(r.ok ? '已拿到最新数据' : '查询失败：' + (r.result?.error || ''), r.ok ? 'ok' : 'bad');
      } catch (err) { toast(err.message, 'bad'); render(); }
      return;
    }
    if (calib) {
      try {
        const r = await api('/api/calibrate', { providerId: calib.dataset.calib, window: 'session5h' });
        S.config = (await api('/api/config')).config;
        await reloadData(); render();
        toast(`校准完成：你这边的等效额度约 ${fmt(r.calibration.implied_limit)} token`, 'ok');
      } catch (err) { toast(err.message, 'bad'); }
    }
  });

  // 设置页
  $('netEnabled').addEventListener('change', async (e) => {
    try {
      S.config = (await api('/api/config', { network: { enabled: e.target.checked } })).config;
      S.providers = (await api('/api/providers')).providers;
      render();
      toast(e.target.checked ? '联网已开启，但还需要逐家授权' : '联网已关闭', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('view-settings').addEventListener('change', async (e) => {
    const allow = e.target.closest('[data-allow]');
    if (!allow) return;
    try {
      S.config = (await api('/api/config', { network: { allowed: { [allow.dataset.allow]: allow.checked } } })).config;
      S.providers = (await api('/api/providers')).providers;
      render();
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('view-settings').addEventListener('click', async (e) => {
    const save = e.target.closest('[data-key-save]');
    const del = e.target.closest('[data-key-del]');
    try {
      if (save) {
        const id = save.dataset.keySave;
        const input = document.querySelector(`[data-key-input="${id}"]`);
        const v = (input?.value || '').trim();
        if (!v) { toast('先粘贴 Key', 'bad'); return; }
        await api('/api/secret', { id, value: v });
        if (input) input.value = '';
        S.providers = (await api('/api/providers')).providers;
        render();
        toast('Key 已保存（仅本机）', 'ok');
      } else if (del) {
        await api('/api/secret', { id: del.dataset.keyDel, value: '' });
        S.providers = (await api('/api/providers')).providers;
        render();
        toast('已清除', 'ok');
      }
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ───────── 启动 ───────── */
(async function boot() {
  bind();
  try {
    await loadAll();
    render();
    if (S.system?.refreshing) toast('首次采集进行中，完成后会自动刷新');
  } catch (e) {
    document.querySelector('.main').innerHTML =
      `<div class="empty" style="margin-top:60px"><b>连不上本地服务</b><span>${esc(e.message)}</span></div>`;
  }
})();
