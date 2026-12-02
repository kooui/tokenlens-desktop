// TokenLens Desktop · 悬浮挂件前端
//
// 职责边界：这里只做「取数 → 画 → 把尺寸报给主进程」。不碰采集、不碰额度计算。
// 所有口径（今日怎么算、余量怎么推）都在 src/widget.mjs 里，前端不再做第二次推断——
// 同一个数字在两个地方各算一遍，早晚会出现两个版本。
//
// 三种形态共用同一份数据，只是排布不同：
//   compact  角落卡片·紧凑      expanded 角落卡片·展开
//   bar      屏幕顶部状态栏（横向一条，宽度由内容决定，主进程负责水平居中贴顶）
'use strict';

const $ = (id) => document.getElementById(id);
const shell = $('shell');
const cardView = $('cardView');
const barView = $('barView');

const PAD = 12;        // 卡片模式给投影留的边距（与 CSS body padding 一致）
const PAD_BAR = 6;     // 状态栏很矮，边距相应收小
const POLL_MS = 30_000;

// 工具色板：按出现顺序分配，保证同一工具每次刷新颜色稳定
const COLORS = ['#5ee6f0', '#a78bfa', '#7dd3fc', '#fcd34d', '#f0abfc'];

const MODES = ['compact', 'expanded', 'bar'];
let mode = initMode();
let busy = false;
let lastData = null;

function initMode() {
  // 卡片内部还分紧凑/展开，这个由 localStorage 记；而「卡片还是状态栏」
  // 由主进程通过 URL 参数下发，避免两处状态打架。
  const lastCard = localStorage.getItem('tl.lastCard')
    || (localStorage.getItem('tl.expanded') === '1' ? 'expanded' : 'compact');

  const q = new URLSearchParams(location.search).get('mode');
  if (q === 'bar') return 'bar';
  if (q === 'card') return lastCard;

  // 没有参数时（例如直接用浏览器打开 widget.html）退回本地记录
  const m = localStorage.getItem('tl.mode');
  if (MODES.includes(m)) return m;
  return lastCard;
}

// ------------------------------------------------------------------ 格式化
/** 拆成「数值 + 单位」，因为单位要小字显示 */
function fmtParts(n) {
  const v = Number(n) || 0;
  if (v >= 1e8) return { num: (v / 1e8).toFixed(v / 1e8 >= 100 ? 0 : 2), unit: '亿' };
  if (v >= 1e4) return { num: (v / 1e4).toFixed(v / 1e4 >= 100 ? 0 : 1), unit: '万' };
  return { num: String(Math.round(v)), unit: '' };
}

function fmt(n) {
  const p = fmtParts(n);
  return p.num + (p.unit ? ' ' + p.unit : '');
}

function money(v, currency = 'CNY') {
  if (v == null) return '—';
  const sym = currency === 'USD' ? '$' : '¥';
  const n = Number(v);
  if (n >= 1000) return sym + Math.round(n).toLocaleString('zh-CN');
  if (n >= 1) return sym + n.toFixed(2);
  return sym + n.toFixed(3);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ------------------------------------------------------------------ 形态
function applyMode() {
  const isBar = mode === 'bar';
  shell.classList.toggle('bar-mode', isBar);
  shell.classList.toggle('card-mode', !isBar);
  shell.classList.toggle('expanded', mode === 'expanded');
  document.body.classList.toggle('bar-mode', isBar);
  cardView.hidden = isBar;
  barView.hidden = !isBar;
}

function setMode(next) {
  // 主进程（托盘菜单）只知道「卡片 / 状态栏」，不知道卡片是紧凑还是展开。
  // 收到 'card' 时回到上一次的卡片形态，而不是永远掉回紧凑。
  let m = next;
  if (m === 'card') m = localStorage.getItem('tl.lastCard') || 'compact';
  if (!MODES.includes(m)) m = 'compact';
  if (m !== 'bar') localStorage.setItem('tl.lastCard', m);

  mode = m;
  localStorage.setItem('tl.mode', m);
  // 同时维护旧键，避免回滚到旧版本时状态错乱
  localStorage.setItem('tl.expanded', m === 'expanded' ? '1' : '0');
  applyMode();
  if (lastData) {
    renderCard(lastData);
    renderBar(lastData);
  }
  syncSize();
}

// ------------------------------------------------------------------ 尺寸同步
let sizeRaf = 0;
function syncSize() {
  if (!window.tl) return;
  cancelAnimationFrame(sizeRaf);
  sizeRaf = requestAnimationFrame(() => {
    if (mode === 'bar') {
      // 状态栏量的是内容自然宽度（scrollWidth），不是 shell 的布局宽度：
      // 窗口还没变宽时 shell 会被视口夹住，量 offsetWidth 永远得到旧值。
      const w = barView.scrollWidth + 2 + PAD_BAR * 2;   // +2 = shell 左右边框
      const h = barView.offsetHeight + 2 + PAD_BAR * 2;
      window.tl.resize(w, h, 'bar');
      return;
    }
    const w = shell.offsetWidth + PAD * 2;
    const h = shell.offsetHeight + PAD * 2;
    window.tl.resize(w, h, 'card');
  });
}

// ------------------------------------------------------------------ 曲线
/** Catmull-Rom 转三次贝塞尔，把折线变成平滑曲线 */
function smooth(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0].x},${points[0].y}`;
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

/** 把一串数值映射成 SVG 路径点 */
function pointsOf(series, W, H, max) {
  const n = series.length;
  if (!n) return [];
  const top = 4;
  const bottom = H - 2;
  return series.map((p, i) => ({
    x: n === 1 ? W / 2 : (i / (n - 1)) * W,
    y: bottom - (p.tokens / max) * (bottom - top),
  }));
}

function drawCardSpark(rate) {
  const W = 296;
  const H = 46;
  const series = rate?.series || [];
  if (!series.length) {
    $('sparkLine').setAttribute('d', '');
    $('sparkArea').setAttribute('d', '');
    return;
  }
  const line = smooth(pointsOf(series, W, H, Math.max(1, rate.max)));
  $('sparkLine').setAttribute('d', line);
  $('sparkArea').setAttribute('d', `${line} L${W},${H} L0,${H} Z`);
}

function drawBarSpark(rate) {
  const W = 58;
  const H = 18;
  const series = rate?.series || [];
  if (!series.length) {
    $('bSparkLine').setAttribute('d', '');
    return;
  }
  $('bSparkLine').setAttribute('d', smooth(pointsOf(series, W, H, Math.max(1, rate.max))));
}

// ------------------------------------------------------------------ 环
const R_CARD = 31;
const C_CARD = 2 * Math.PI * R_CARD;
const R_BAR = 7.6;
const C_BAR = 2 * Math.PI * R_BAR;

const STATUS_CLASS = (s) => (s === 'over' ? 'over' : s === 'warn' ? 'warn' : 'ok');
/** 百分比向下取整：99.6% 若显示成 100% 会和「还剩 6.2 万」自相矛盾 */
const shownPct = (p, pct) => (p.status === 'over' ? 100 : Math.min(100, Math.floor(pct)));

function drawCardRing(plan) {
  const box = $('ringBox');
  const arc = $('ringArc');
  box.classList.remove('ok', 'warn', 'over');

  if (!plan) {
    arc.style.strokeDasharray = `0 ${C_CARD}`;
    $('ringPct').textContent = '—';
    $('ringSub').textContent = '无额度';
    return;
  }
  const pct = Math.max(0, Math.min(100, plan.usedPct));
  arc.style.strokeDasharray = `${(pct / 100) * C_CARD} ${C_CARD}`;
  box.classList.add(STATUS_CLASS(plan.status));
  $('ringPct').textContent = `${shownPct(plan, pct)}%`;
  $('ringSub').textContent = '已用';
}

function drawBarRing(plan) {
  const box = $('bRingBox');
  const arc = $('bRingArc');
  box.classList.remove('ok', 'warn', 'over');

  if (!plan) {
    arc.style.strokeDasharray = `0 ${C_BAR}`;
    $('bPct').textContent = '—';
    box.title = '还没有配置额度';
    return;
  }
  const pct = Math.max(0, Math.min(100, plan.usedPct));
  arc.style.strokeDasharray = `${(pct / 100) * C_BAR} ${C_BAR}`;
  box.classList.add(STATUS_CLASS(plan.status));
  $('bPct').textContent = `${shownPct(plan, pct)}%`;
  box.title = `${plan.label}：已用 ${pct.toFixed(1)}%` +
    (plan.limit > 0 ? `，还剩 ${fmt(plan.remaining)}` : '') +
    (plan.etaText ? `，可用${plan.etaText}` : '');
}

// ------------------------------------------------------------------ 渲染：卡片
const STATUS_TAG = {
  ok: { text: '正常', cls: 'ok' },
  warn: { text: '接近上限', cls: 'warn' },
  over: { text: '已超', cls: 'over' },
};

function renderCard(w) {
  const t = w.today || {};
  const tp = fmtParts(t.tokens);
  $('todayTokens').innerHTML = `${esc(tp.num)}${tp.unit ? `<span class="u">${esc(tp.unit)}</span>` : ''}`;
  $('todayDate').textContent = (t.date || '').slice(5) || '—';
  $('todayCost').textContent = w.hasPrices ? money(t.cost, w.currency) : '未配牌价';
  $('todayReq').textContent = `${(t.requests || 0).toLocaleString('zh-CN')} 次`;

  const f = w.focus;
  drawCardRing(f);
  if (f) {
    $('planName').textContent = f.label;
    const tag = STATUS_TAG[f.status] || STATUS_TAG.ok;
    const tagEl = $('planTag');
    tagEl.textContent = tag.text;
    tagEl.className = 'tag ' + tag.cls;

    const parts = [];
    if (f.limit > 0) {
      parts.push(f.status === 'over' ? '额度已用尽' : `还剩 ${fmt(f.remaining)}`);
      // humanEta 的两种形态（"约 4.1 天" / "不到 1 小时"）都能直接接在「可用」后面
      if (f.etaText && f.status !== 'over') parts.push('可用' + f.etaText);
    } else {
      parts.push('未填额度总量，无法推算余量');
    }
    parts.push(f.windowLabel);
    $('planSub').textContent = parts.join(' · ');
  } else {
    $('planName').textContent = '还没有配置额度';
    $('planTag').textContent = '';
    $('planTag').className = 'tag';
    $('planSub').textContent = '托盘右键 → 新增套餐额度，即可推算余量';
  }

  drawCardSpark(w.rate);
  $('sparkLabel').textContent = `近 ${Math.round((w.rate?.windowMin || 120) / 60)} 小时`;
  $('rateLabel').textContent = `近 1 小时 ${fmt(w.rate?.perHour || 0)}`;

  const tools = w.tools || [];
  if (!tools.length) {
    $('tools').innerHTML = '<div class="empty">今日还没有采集到用量</div>';
  } else {
    $('tools').innerHTML = tools.map((x, i) => {
      const pct = Math.max(1.5, x.share * 100);
      return `<div class="tool-row">
        <span class="tool-name">${esc(x.label)}</span>
        <span class="tool-bar"><i class="tool-fill" style="width:${pct.toFixed(1)}%;background:${COLORS[i % COLORS.length]}"></i></span>
        <span class="tool-val">${esc(fmt(x.tokens))}</span>
      </div>`;
    }).join('');
  }

  $('kv5h').innerHTML = `<span>近 5 小时</span><b>${esc(fmt(w.last5h?.tokens || 0))}` +
    (w.hasPrices
      ? `<span style="color:var(--dim2);font-weight:400"> · ${esc(money(w.last5h?.cost, w.currency))}</span>`
      : '') +
    `</b>`;

  const others = (w.plans || []).filter((p) => !f || p.id !== f.id);
  if (!others.length) {
    $('allPlans').innerHTML = (w.plans || []).length ? '<div class="empty">只有一档额度</div>' : '';
  } else {
    $('allPlans').innerHTML = others.map((p) => {
      const pct = Math.max(0, Math.min(100, p.usedPct));
      const color = p.status === 'over' ? 'var(--over)' : p.status === 'warn' ? 'var(--warn)' : 'var(--acc)';
      return `<div class="ap-row">
        <span class="ap-lab">${esc(p.label)}</span>
        <span class="ap-bar"><i class="ap-fill" style="width:${pct.toFixed(1)}%;background:${color}"></i></span>
        <span class="ap-pct">${pct.toFixed(0)}%</span>
      </div>`;
    }).join('');
  }
}

// ------------------------------------------------------------------ 渲染：状态栏
function renderBar(w) {
  const t = w.today || {};
  const tp = fmtParts(t.tokens);
  $('bTokens').textContent = tp.num;
  $('bUnit').textContent = tp.unit;
  $('bCost').textContent = w.hasPrices ? money(t.cost, w.currency) : '—';

  drawBarSpark(w.rate);
  $('bRate').textContent = `近 1h ${fmt(w.rate?.perHour || 0)}`;

  drawBarRing(w.focus);
  $('bPlan').textContent = w.focus ? w.focus.label : '';

  // 工具压成分段色带：用 flex-grow 按占比分配，天然不会溢出（写百分比会，因为有 gap）
  const tools = w.tools || [];
  $('bStack').innerHTML = tools.map((x, i) =>
    `<i style="flex:${Math.max(0.02, x.share)} 1 0;background:${COLORS[i % COLORS.length]}"
        title="${esc(x.label)} ${(x.share * 100).toFixed(0)}% · ${esc(fmt(x.tokens))}"></i>`).join('');
  $('bStack').title = tools.length
    ? tools.map((x) => `${x.label} ${(x.share * 100).toFixed(0)}%`).join('　')
    : '今日还没有采集到用量';
}

// ------------------------------------------------------------------ 渲染入口
function render(w) {
  lastData = w;
  renderCard(w);
  renderBar(w);
  updateFreshness(w.data_at);
  syncSize();
}

/** 新鲜度：数据本身有多新，不是「刚请求过」 */
function updateFreshness(dataAt) {
  const targets = [$('live'), $('bLive')].filter(Boolean);
  const mins = dataAt ? (Date.now() - dataAt) / 60000 : Infinity;

  let cls = '';
  let title;
  if (!dataAt) {
    cls = 'dead';
    title = '还没有采集到任何数据';
  } else if (busy) {
    cls = 'busy';
    title = '正在采集…';
  } else if (mins < 15) {
    // 采集周期是 10 分钟，阈值必须比周期宽，
    // 否则每一轮都会先变黄再变绿，那个点会一直闪
    title = `最新一条记录在 ${Math.max(0, Math.round(mins))} 分钟前`;
  } else if (mins < 90) {
    cls = 'stale';
    title = `最新一条记录在 ${Math.round(mins)} 分钟前`;
  } else {
    cls = 'dead';
    title = `最新一条记录在 ${(mins / 60).toFixed(1)} 小时前`;
  }

  for (const el of targets) {
    el.classList.remove('stale', 'dead', 'busy');
    if (cls) el.classList.add(cls);
    el.title = title;
  }
}

// ------------------------------------------------------------------ 数据
async function load() {
  try {
    const r = await fetch('/api/widget', { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '接口返回失败');
    render(j.widget);
  } catch (e) {
    busy = false;
    updateFreshness(lastData?.data_at);
    if (!lastData) {
      $('planName').textContent = '连不上本地服务';
      $('planSub').textContent = String(e.message || e);
      syncSize();
    }
  }
}

async function doRefresh() {
  if (busy) return;
  busy = true;
  updateFreshness(lastData?.data_at);
  toast('正在采集…');
  try {
    const r = await fetch('/api/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TokenLens': '1' },
      body: '{}',
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '采集失败');
    const s = j.result?.summary;
    toast(s ? `已更新 ${s.requests.toLocaleString('zh-CN')} 次请求` : '已是最新');
    await load();
  } catch (e) {
    toast('采集失败：' + (e.message || e));
  } finally {
    busy = false;
    updateFreshness(lastData?.data_at);
  }
}

// ------------------------------------------------------------------ 交互
document.querySelectorAll('[data-act]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'refresh') return doRefresh();
    if (act === 'expand') return setMode(mode === 'expanded' ? 'compact' : 'expanded');
    if (act === 'mode-bar') return setMode('bar');
    if (act === 'mode-card') return setMode('expanded');
    if (act === 'dashboard') return window.tl?.action('dashboard');
    if (act === 'hide') return window.tl?.action('hide');
  });
});

// 右键 → 交给主进程弹原生菜单（比自绘菜单更贴近系统，也不用维护一套 popup）
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.tl?.action('context-menu');
});

// 双击：状态栏模式下回卡片；卡片模式双击顶栏开完整看板，双击别处展开/收起
document.addEventListener('dblclick', (e) => {
  if (mode === 'bar') return setMode('expanded');
  if (e.target.closest('.hd')) return window.tl?.action('dashboard');
  return setMode(mode === 'expanded' ? 'compact' : 'expanded');
});

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2400);
}

if (window.tl?.onToast) window.tl.onToast(toast);
if (window.tl?.onSetMode) window.tl.onSetMode((m) => setMode(m));

// ------------------------------------------------------------------ 启动
applyMode();
load();
setInterval(load, POLL_MS);
// 窗口尺寸首次确定后，再校准一次（字体加载完成会改变行高）
document.fonts?.ready?.then(syncSize);
window.addEventListener('resize', syncSize);
