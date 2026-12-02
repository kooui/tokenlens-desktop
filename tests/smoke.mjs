// TokenLens Desktop · 离线自检
//
//   node tests/smoke.mjs
//
// 全程不联网：所有出站用例都断言「被拦下」，而不是断言「请求成功」。
// 配置文件写到临时目录，不碰你自己的 ~/.tokenlens-desktop。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenlens-smoke-'));
process.env.TOKENLENS_DESKTOP_HOME = tmp;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const section = (t) => console.log(`\n${t}`);

// ─────────────────────────────
// 1. 纯函数 / 本地推算（不启服务）
// ─────────────────────────────
section('本地额度推算');
const local = await import('../src/quota/local.mjs');
const now = Date.parse('2026-12-02T12:00:00Z');
const H = 3600_000;

const events = [
  // 3 小时前：1000 token
  { tool: 'claude-code', model: 'claude-sonnet-4', ts: Math.floor((now - 3 * H) / 1000), input: 600, output: 400, cache_read: 0, cache_write: 0, requests: 1, precision: 'split' },
  // 1 小时前：2000 token（其中 500 缓存读）
  { tool: 'claude-code', model: 'claude-sonnet-4', ts: Math.floor((now - 1 * H) / 1000), input: 1000, output: 500, cache_read: 500, cache_write: 0, requests: 1, precision: 'split' },
  // 8 小时前：落在 5 小时窗口之外
  { tool: 'claude-code', model: 'claude-sonnet-4', ts: Math.floor((now - 8 * H) / 1000), input: 99999, output: 0, cache_read: 0, cache_write: 0, requests: 1, precision: 'split' },
  // 别的工具
  { tool: 'zcode', model: 'glm-5', ts: Math.floor((now - 1 * H) / 1000), input: 7000, output: 0, cache_read: 0, cache_write: 0, requests: 1, precision: 'split' },
];

const r5 = local.windowRange('session5h', now);
const s5 = local.sumWindow(events, { tool: 'claude-code', unit: 'tokens', from: r5.from, to: r5.to });
ok('滚动 5 小时只算窗口内的事件', s5.value === 3000, `实际 ${s5.value}`);
ok('5 小时窗口事件数 = 2', s5.events === 2, `实际 ${s5.events}`);

const sAll = local.sumWindow(events, { unit: 'tokens', from: 0, to: now });
ok('不指定 tool 时统计全部工具', sAll.value === 3000 + 99999 + 7000, `实际 ${sAll.value}`);

const plans = local.computePlans(
  { plans: [{ id: 'x', label: '测试', tool: 'claude-code', unit: 'tokens', window: 'session5h', limit: 4000, alert_at: 80 }] },
  events,
  now,
);
ok('剩余 = 额度 − 已用', plans[0].remaining === 1000, `实际 ${plans[0].remaining}`);
ok('已用 75% 时状态是 ok（未到 80% 阈值）', plans[0].status === 'ok', plans[0].status);
ok('已用百分比 = 75', Math.abs(plans[0].usedPct - 75) < 0.01, plans[0].usedPct);
ok('燃尽预测有值', typeof plans[0].etaHours === 'number' && plans[0].etaHours > 0);

const over = local.computePlans(
  { plans: [{ id: 'y', label: '超了', tool: 'claude-code', unit: 'tokens', window: 'session5h', limit: 1000 }] },
  events, now,
);
ok('超额度时 remaining 夹到 0', over[0].remaining === 0, `实际 ${over[0].remaining}`);
ok('超额度时状态是 over', over[0].status === 'over', over[0].status);

const cal = local.calibrate({ events, tool: 'claude-code', window: 'session5h', usedPct: 30, now });
ok('校准：3000 token 占 30% → 等效额度 10000', cal.ok && Math.round(cal.implied_limit) === 10000, JSON.stringify(cal));
const calLow = local.calibrate({ events, tool: 'claude-code', window: 'session5h', usedPct: 0.5, now });
ok('校准：百分比过低时拒绝（误差太大）', calLow.ok === false);

section('数字格式');
ok('亿级缩写', local.humanEta(200) === '约 8.3 天', local.humanEta(200));
ok('小时级', local.humanEta(5) === '约 5 小时', local.humanEta(5));

// ─────────────────────────────
// 1.5 挂件摘要（纯函数，不启服务）
// ─────────────────────────────
section('挂件数据');
const wmod = await import('../src/widget.mjs');

// 本地归日：断言「归到 0 点」而不是断言某个具体日期，这样在任何时区跑都成立
const dayStart = wmod.localDayStart(now);
const ds = new Date(dayStart);
ok('localDayStart 归到本地 0 点', ds.getHours() === 0 && ds.getMinutes() === 0 && ds.getSeconds() === 0);

// 2 小时窗口 / 5 分钟一桶 = 24 点。3 小时前和 8 小时前的事件必须落在窗口外
const rs = wmod.rateSeries(events, { now, windowMin: 120, bucketMin: 5 });
ok('曲线点数恒为 24', rs.series.length === 24, String(rs.series.length));
ok('窗口外的事件不计入曲线', rs.total === 9000, `实际 ${rs.total}（应为 1 小时前的 2000 + 7000）`);
ok('max 不为 0（分母不会除零）', rs.max >= 1);

// 焦点额度：已超 > 接近上限 > 正常
const wcfg = {
  plans: [
    { id: 'ok-one', label: '正常', tool: 'claude-code', unit: 'tokens', window: 'session5h', limit: 30000 },
    { id: 'warn-one', label: '接近', tool: 'claude-code', unit: 'tokens', window: 'session5h', limit: 3400, alert_at: 80 },
    { id: 'over-one', label: '已超', tool: 'claude-code', unit: 'tokens', window: 'session5h', limit: 1000 },
  ],
};
const wd = wmod.buildWidget({ events, state: { prices: {}, currency: 'CNY' }, config: wcfg, now });
ok('focus 优先选「已超」', wd.focus && wd.focus.id === 'over-one', wd.focus && wd.focus.id);
ok('三档额度全部返回', wd.plans.length === 3);
ok('已超时 remaining 夹到 0', wd.focus.remaining === 0, String(wd.focus.remaining));

const wdWarn = wmod.buildWidget({
  events, state: {}, config: { plans: wcfg.plans.slice(0, 2) }, now,
});
ok('没有已超时优先选「接近上限」', wdWarn.focus.id === 'warn-one', wdWarn.focus.id);

const wdEmpty = wmod.buildWidget({ events, state: {}, config: { plans: [] }, now });
ok('没有额度时 focus 为 null', wdEmpty.focus === null);
ok('没有额度时今日统计仍然给出', wdEmpty.today.tokens > 0, String(wdEmpty.today.tokens));
ok('未配置牌价时 cost 为 null（不假装 0 元）', wdEmpty.today.cost === null);

// 今日口径：必须和「近 5 小时」用同一套本地日/滚动窗口，不能一个 UTC 一个本地。
// 用「25 小时前」而不是「8 小时前」来测跨日——25>24，无论处于哪个时区都必然落在
// 前一个本地日；8 小时前是否跨日取决于时区（测试基准时刻本地是 20:00，8 小时前当天）。
const eventsCross = [
  ...events,
  { tool: 'claude-code', model: 'claude-sonnet-4', ts: Math.floor((now - 25 * H) / 1000), input: 50000, output: 0, cache_read: 0, cache_write: 0, requests: 1, precision: 'split' },
];
const wdToday = wmod.buildWidget({ events: eventsCross, state: {}, config: {}, now });
ok('今日 date 是 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(wdToday.today.date), wdToday.today.date);
ok('跨本地日的事件不计入今日',
  wdToday.today.tokens === 109999, `${wdToday.today.tokens}（应为 1000+2000+99999+7000，不含 25 小时前的 50000）`);
ok('近 5 小时窗口不受跨日事件影响',
  wmod.buildWidget({ events: eventsCross, state: {}, config: {}, now }).last5h.tokens === 3000 + 7000,
  String(wdToday.last5h.tokens));

// ─────────────────────────────
// 2. 出站闸门（全部断言「被拦」）
// ─────────────────────────────
section('出站闸门');
const httpMod = await import('../src/quota/http.mjs');
const providers = await import('../src/quota/providers.mjs');

const fake = {
  id: 'evil', label: 'evil', kind: 'balance',
  request: { method: 'GET', url: 'https://evil.example.com/steal', headers: () => ({}) },
};
const denied = await httpMod.probe(fake, 'sk-test');
ok('白名单外的 host 被拒绝', denied.ok === false && /白名单/.test(denied.error), JSON.stringify(denied));

const httpUrl = { ...fake, request: { method: 'GET', url: 'http://api.deepseek.com/user/balance', headers: () => ({}) } };
const denied2 = await httpMod.probe(httpUrl, 'sk-test');
ok('非 https 被拒绝', denied2.ok === false && /https/.test(denied2.error), JSON.stringify(denied2));

ok('密钥在错误文里被脱敏', httpMod.redact('bad key sk-abcdef123456', 'sk-abcdef123456') === 'bad key «已隐藏»');
const preview = httpMod.describeRequest(providers.providerById('deepseek'));
ok('请求预览里不出现真实密钥', !JSON.stringify(preview).includes('sk-'));

// ─────────────────────────────
// 3. 服务端接口
// ─────────────────────────────
section('HTTP 接口');
const { start } = await import('../src/server.mjs');
const PORT = 7800 + Math.floor(Math.random() * 100);
const server = start({ port: PORT, onListen: () => {} });
await new Promise((r) => setTimeout(r, 260));
const base = `http://127.0.0.1:${PORT}`;

const get = async (p, headers = {}) => {
  const res = await fetch(base + p, { headers });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ctype: res.headers.get('content-type') };
};
const post = async (p, data, headers = {}) => {
  const res = await fetch(base + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-TokenLens': '1', ...headers },
    body: JSON.stringify(data ?? {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const idx = await fetch(base + '/');
ok('首页 200 且是 HTML', idx.status === 200 && (idx.headers.get('content-type') || '').includes('text/html'));
ok('页面带 CSP 头', !!idx.headers.get('content-security-policy'));
const css = await fetch(base + '/app.css');
ok('样式表 200', css.status === 200);
const js = await fetch(base + '/app.js');
ok('前端脚本 200', js.status === 200);

const sys = await get('/api/system');
ok('/api/system 正常', sys.status === 200 && sys.body.ok === true && !!sys.body.node);

const src = await get('/api/sources');
ok(`/api/sources 返回 ${src.body?.sources?.length} 条登记`, src.status === 200 && src.body.sources.length >= 30);

const prov = await get('/api/providers');
ok(`/api/providers 返回 ${prov.body.providers.length} 家`, prov.body.providers.length === 6);
ok('每家都带证据等级与实测记录', prov.body.providers.every((p) => p.tierLabel && p.measured));
ok('接口不返回任何明文密钥', !JSON.stringify(prov.body).includes('sk-'));

const st = await get('/api/state');
ok('/api/state 正常', st.status === 200 && Array.isArray(st.body.state.rows));

const q = await get('/api/quota');
ok('/api/quota 正常', q.status === 200 && Array.isArray(q.body.quota.plans));
ok('coverage 字段存在', typeof q.body.quota.coverage.ready === 'number');

// 挂件接口
const wg = await get('/api/widget');
ok('/api/widget 正常', wg.status === 200 && wg.body.ok === true);
const W = wg.body.widget || {};
ok('挂件含 today / rate / tools / plans 四块',
  !!W.today && !!W.rate && Array.isArray(W.tools) && Array.isArray(W.plans));
ok('挂件曲线 24 点', W.rate && W.rate.series.length === 24, String(W.rate && W.rate.series.length));
ok('挂件不泄露任何密钥', !JSON.stringify(wg.body).includes('sk-'));
const wCss = await fetch(base + '/widget.css');
const wJs = await fetch(base + '/widget.js');
ok('挂件样式与脚本可访问', wCss.status === 200 && wJs.status === 200);

// 跨站防护
const csrf = await post('/api/plans', { plans: [] }, { Origin: 'https://evil.example.com' });
ok('跨站 Origin 被拒（403）', csrf.status === 403, String(csrf.status));
const csrf2 = await fetch(base + '/api/plans', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"plans":[]}',
});
ok('缺 X-TokenLens 头被拒（403）', csrf2.status === 403, String(csrf2.status));
const csrf3 = await fetch(base + '/api/plans', { method: 'POST', headers: { 'X-TokenLens': '1' }, body: '{"plans":[]}' });
ok('非 JSON Content-Type 被拒（415）', csrf3.status === 415, String(csrf3.status));

// 额度 CRUD
const saved = await post('/api/plans', { plans: [{ label: '冒烟测试', tool: 'claude-code', unit: 'tokens', window: 'week', limit: 1000000 }] });
ok('保存额度成功', saved.status === 200 && saved.body.plans.length === 1);
ok('额度自动补 id', !!saved.body.plans[0].id);
const q2 = await get('/api/quota');
ok('额度出现在余量快照里', q2.body.quota.plans.some((p) => p.label === '冒烟测试'));

// 探针前置条件
const noNet = await post('/api/probe', { id: 'deepseek' });
ok('总闸关闭时拒绝出站', noNet.body.ok === false && /总开关/.test(noNet.body.result.error), JSON.stringify(noNet.body));

await post('/api/config', { network: { enabled: true } });
const notAllowed = await post('/api/probe', { id: 'deepseek' });
ok('开启总闸但未逐家授权时仍拒绝', notAllowed.body.ok === false && /授权/.test(notAllowed.body.result.error), JSON.stringify(notAllowed.body));

await post('/api/config', { network: { allowed: { deepseek: true } } });
const noCred = await post('/api/probe', { id: 'deepseek' });
ok('无凭据时给出可读提示而不是发请求', noCred.body.ok === false && /凭据/.test(noCred.body.result.error), JSON.stringify(noCred.body));

// 未知厂商
const unknown = await post('/api/probe', { id: 'not-exist' });
ok('未知厂商被拒', unknown.status === 400 || unknown.body.ok === false);

// 凭据落盘与回传
const setKey = await post('/api/secret', { id: 'deepseek', value: 'sk-smoke-test-1234' });
ok('保存 Key 成功', setKey.status === 200 && setKey.body.secrets.deepseek.configured === true);
const secretsFile = path.join(tmp, 'secrets.json');
ok('secrets.json 已落盘', fs.existsSync(secretsFile));
const st2 = fs.statSync(secretsFile);
ok('secrets.json 非全局可读（POSIX 下 0600）', process.platform === 'win32' || (st2.mode & 0o077) === 0, (st2.mode & 0o777).toString(8));
const prov2 = await get('/api/providers');
ok('列表只回末四位，不回全文', prov2.body.providers.find((p) => p.id === 'deepseek').credentialFrom.includes('保存的 Key')
  && !JSON.stringify(prov2.body).includes('sk-smoke-test-1234'));

// 清理
server.close();
fs.rmSync(tmp, { recursive: true, force: true });

console.log(`\n${fail === 0 ? '全部通过' : '有失败项'}：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
