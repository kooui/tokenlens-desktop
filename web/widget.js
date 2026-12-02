// TokenLens Desktop · 悬浮挂件前端
//
// 职责边界：这里只做「取数 → 画 → 把尺寸报给主进程」。不碰采集、不碰额度计算。
// 所有口径（今日怎么算、余量怎么推）都在 src/widget.mjs 里，前端不再做第二次推断——
// 同一个数字在两个地方各算一遍，早晚会出现两个版本。
'use strict';

const $ = (id) => document.getElementById(id);
const shell = $('shell');
const PAD = 12;          // 与 CSS 的 body padding 保持一致
const POLL_MS = 30_000;

// 工具色板：按出现顺序分配，保证同一工具每次刷新颜色稳定
const COLORS = ['#5ee6f0', '#a78bfa', '#7dd3fc', '#fcd34d', '#f0abfc'];

let expanded = localStorage.getItem('tl.expanded') === '1';
let busy = false;
let lastData = null;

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

// ------------------------------------------------------------------ 尺寸同步
let sizeRaf = 0;
function syncSize() {
  if (!window.tl) return;
  cancelAnimationFrame(sizeRaf);
  sizeRaf = requestAnimationFrame(() => {
    const w = shell.offsetWidth + PAD * 2;
    const h = shell.offsetHeight + PAD * 2;
    window.tl.resize(w, h);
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

function drawSpark(rate) {
  const W = 296;
  const H = 46;
  const series = rate?.series || [];
  if (!series.length) {
    $('sparkLine').setAttribute('d', '');
    $('sparkArea').setAttribute('d', '');
    return;
  }
  const max = Math.max(1, rate.max);
  const n = series.length;
  const pts = series.map((p, i) => ({
    x: n === 1 ? W / 2 : (i / (n - 1)) * W,
    y: H - 4 - (p.tokens / max) * (H - 12),
  }));

  const line = smooth(pts);
  $('sparkLine').setAttribute('d', line);
  $('sparkArea').setAttribute(
    'd',
    `${line} L${W},${H} L0,${H} Z`,
  );
}

// ------------------------------------------------------------------ 环
const R = 31;
const C = 2 * Math.PI * R;

function drawRing(plan) {
  const box = $('ringBox');
  const arc = $('ringArc');
  box.classList.remove('ok', 'warn', 'over');

  if (!plan) {
    arc.style.strokeDasharray = `0 ${C}`;
    $('ringPct').textContent = '—';
    $('ringSub').textContent = '无额度';
    return;
  }

  const pct = Math.max(0, Math.min(100, plan.usedPct));
  arc.style.strokeDasharray = `${(pct / 100) * C} ${C}`;
  box.classList.add(plan.status === 'over' ? 'over' : plan.status === 'warn' ? 'warn' : 'ok');
  // 向下取整，不用四舍五入：99.6% 若显示成 100% 会和「还剩 6.2 万」自相矛盾。
  // 已超时环已经满格，直接给 100%。
  const shown = plan.status === 'over' ? 100 : Math.min(100, Math.floor(pct));
  $('ringPct').textContent = `${shown}%`;
  $('ringSub').textContent = '已用';
}

// ------------------------------------------------------------------ 渲染
const STATUS_TAG = {
  ok: { text: '正常', cls: 'ok' },
  warn: { text: '接近上限', cls: 'warn' },
  over: { text: '已超', cls: 'over' },
};

function render(w) {
  lastData = w;

  // 今日
  const t = w.today || {};
  const tp = fmtParts(t.tokens);
  $('todayTokens').innerHTML = `${esc(tp.num)}${tp.unit ? `<span class="u">${esc(tp.unit)}</span>` : ''}`;
  $('todayDate').textContent = (t.date || '').slice(5) || '—';
  $('todayCost').textContent = w.hasPrices ? money(t.cost, w.currency) : '未配牌价';
  $('todayReq').textContent = `${(t.requests || 0).toLocaleString('zh-CN')} 次`;

  // 焦点额度
  const f = w.focus;
  drawRing(f);
  if (f) {
    $('planName').textContent = f.label;
    const tag = STATUS_TAG[f.status] || STATUS_TAG.ok;
    const tagEl = $('planTag');
    tagEl.textContent = tag.text;
    tagEl.className = 'tag ' + tag.cls;

    const parts = [];
    if (f.limit > 0) {
      parts.push(f.status === 'over' ? '额度已用尽' : `还剩 ${fmt(f.remaining)}`);
      // humanEta 的两种形态（"约 4.1 天" / "不到 1 小时"）都能直接接在「可用」后面，
      // 所以这里不做任何前缀加工 —— 之前加了「约可用」会拼成「约可用 不到 1 小时」。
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

  // 燃烧曲线
  drawSpark(w.rate);
  $('sparkLabel').textContent = `近 ${Math.round((w.rate?.windowMin || 120) / 60)} 小时`;
  $('rateLabel').textContent = `近 1 小时 ${fmt(w.rate?.perHour || 0)}`;

  // 工具条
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

  // 展开区
  $('kv5h').innerHTML = `<span>近 5 小时</span><b>${esc(fmt(w.last5h?.tokens || 0))}` +
    (w.hasPrices
      ? `<span style="color:var(--dim2);font-weight:400"> · ${esc(money(w.last5h?.cost, w.currency))}</span>`
      : '') +
    `</b>`;

  const others = (w.plans || []).filter((p) => !f || p.id !== f.id);
  if (!others.length) {
    $('allPlans').innerHTML = (w.plans || []).length
      ? '<div class="empty">只有一档额度</div>'
      : '';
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

  updateFreshness(w.data_at);
  syncSize();
}

/** 新鲜度：数据本身有多新，不是「刚请求过」 */
function updateFreshness(dataAt) {
  const el = $('live');
  el.classList.remove('stale', 'dead', 'busy');
  if (!dataAt) {
    el.classList.add('dead');
    el.title = '还没有采集到任何数据';
    return;
  }
  const mins = (Date.now() - dataAt) / 60000;
  if (busy) {
    el.classList.add('busy');
    el.title = '正在采集…';
    return;
  }
  // 采集周期是 10 分钟，所以「15 分钟内」算正常——阈值得比采集周期宽，
  // 否则每一轮都会先变黄再变绿，那个点会一直闪。
  if (mins < 15) {
    el.title = `最新一条记录在 ${Math.max(0, Math.round(mins))} 分钟前`;
  } else if (mins < 90) {
    el.classList.add('stale');
    el.title = `最新一条记录在 ${Math.round(mins)} 分钟前`;
  } else {
    el.classList.add('dead');
    el.title = `最新一条记录在 ${(mins / 60).toFixed(1)} 小时前`;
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
    $('live').classList.remove('busy');
    $('live').classList.add('dead');
    $('live').title = '连不上本地服务';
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
function setExpanded(v) {
  expanded = v;
  shell.classList.toggle('expanded', v);
  localStorage.setItem('tl.expanded', v ? '1' : '0');
  syncSize();
}

document.querySelectorAll('[data-act]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'refresh') return doRefresh();
    if (act === 'expand') return setExpanded(!expanded);
    if (act === 'dashboard') return window.tl?.action('dashboard');
    if (act === 'hide') return window.tl?.action('hide');
  });
});

// 右键 → 交给主进程弹原生菜单（比自绘菜单更贴近系统，也不用维护一套 popup）
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.tl?.action('context-menu');
});

// 双击空白处展开/收起；双击顶栏则打开完整看板
document.addEventListener('dblclick', (e) => {
  if (e.target.closest('.hd')) window.tl?.action('dashboard');
  else setExpanded(!expanded);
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

// ------------------------------------------------------------------ 启动
shell.classList.toggle('expanded', expanded);
load();
setInterval(load, POLL_MS);
// 窗口尺寸首次确定后，再校准一次（字体加载完成会改变行高）
document.fonts?.ready?.then(syncSize);
window.addEventListener('resize', () => {
  // 用户改显示器缩放或主进程调整尺寸后重算
  syncSize();
});
