// TokenLens Desktop · 本地 HTTP 服务
//
// 只绑 127.0.0.1。这不是「顺便」的选择——本服务能读到你的用量日志、能代你向厂商发起
// 带凭据的请求，一旦绑到 0.0.0.0，同局域网任何人都能点。
//
// 另加两道跨站闸门（防「你浏览的某个网页偷偷 POST 到 127.0.0.1」）：
//   1. 拒绝 Sec-Fetch-Site: cross-site
//   2. 有 Origin 时必须等于本站 origin
//   3. 一切写操作必须带 X-TokenLens: 1 且 Content-Type 为 JSON（触发预检，跨站发不出来）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './core/collect.mjs';
import { aggregate } from './core/aggregate.mjs';
import { readEvents, DATA_DIR } from './core/schema.mjs';
import { loadPrices } from './core/pricing.mjs';
import { sqliteAvailable } from './core/sqlite.mjs';
import * as store from './store.mjs';
import { listProviders, runProbe, snapshot, calibrateFor } from './quota/index.mjs';
import { SPECS } from './core/registry.mjs';
import { HOME } from './core/schema.mjs';
import { buildWidget } from './widget.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
})();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const CACHE_MS = 8000;
let cache = { at: 0, state: null };

function buildState(force = false) {
  if (!force && cache.state && Date.now() - cache.at < CACHE_MS) return cache.state;
  const { state } = aggregate();
  cache = { at: Date.now(), state };
  return state;
}

let refreshing = false;
let lastRefresh = null;

export async function refresh() {
  if (refreshing) return { skipped: true };
  refreshing = true;
  try {
    const c = collect();
    cache.at = 0;
    const { summary } = aggregate();
    lastRefresh = { at: new Date().toISOString(), collect: c, summary };
    return lastRefresh;
  } finally {
    refreshing = false;
  }
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(
    typeof body === 'string' ? body : JSON.stringify(body),
    'utf8',
  );
  res.writeHead(code, {
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    // 页面只允许加载本站资源；style 放开 inline 是因为图表里用了内联背景色
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
  });
  res.end(buf);
}

const bad = (res, code, msg, extra = {}) => send(res, code, { ok: false, error: msg, ...extra });

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function crossSite(req, selfOrigin) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return `Sec-Fetch-Site=${site}`;
  const origin = req.headers.origin;
  if (origin && origin !== selfOrigin && origin !== selfOrigin.replace('127.0.0.1', 'localhost')) {
    return `Origin=${origin}`;
  }
  return null;
}

export function start({ port = 7331, onListen = () => {} } = {}) {
  const server = http.createServer(async (req, res) => {
    const selfOrigin = `http://127.0.0.1:${port}`;
    const url = new URL(req.url || '/', selfOrigin);
    const route = url.pathname;
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';

    // ---- 跨站闸门 ----
    const cs = crossSite(req, selfOrigin);
    if (cs) return bad(res, 403, `已拒绝跨站请求（${cs}）`);
    if (isWrite) {
      if (req.headers['x-tokenlens'] !== '1') return bad(res, 403, '缺少 X-TokenLens 请求头');
      const ct = String(req.headers['content-type'] || '');
      if (!ct.includes('application/json')) return bad(res, 415, '只接受 application/json');
    }

    try {
      // ---- 静态资源 ----
      if (!route.startsWith('/api/')) {
        const rel = route === '/' ? 'index.html' : route.slice(1);
        const file = path.join(WEB, rel);
        if (!file.startsWith(WEB) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
        }
        return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
      }

      // ---- 只读接口 ----
      if (req.method === 'GET' && route === '/api/system') {
        return send(res, 200, {
          ok: true,
          version: VERSION,
          node: process.version,
          platform: `${process.platform}/${process.arch}`,
          sqlite: sqliteAvailable(),
          dataDir: DATA_DIR,
          confDir: store.CONF_DIR,
          configFile: store.configPath(),
          secretsFile: store.secretsPath(),
          webDir: WEB,
          refreshing,
          lastRefresh,
        });
      }

      if (req.method === 'GET' && route === '/api/sources') {
        // 数据源清单来自登记表本身，与采集逻辑同一份真相
        const sources = SPECS.map((s) => ({
          id: s.id,
          label: s.label,
          region: s.region,
          status: s.status,
          format: s.format,
          note: s.note || '',
          roots: (s.roots || []).map((r) => (r.startsWith(HOME) ? '~' + r.slice(HOME.length) : r)),
        }));
        return send(res, 200, { ok: true, sources });
      }

      if (req.method === 'GET' && route === '/api/state') {
        const state = buildState();
        return send(res, 200, { ok: true, refreshing, state });
      }

      if (req.method === 'GET' && route === '/api/quota') {
        const state = buildState();
        const events = readEvents();
        return send(res, 200, { ok: true, quota: snapshot(events, state.prices) });
      }

      // 挂件专用：一个几 KB 的摘要。挂件 30 秒轮询一次，不能让它去拉 /api/state
      // 那种按 (date,tool,model) 展开的全量数据。
      if (req.method === 'GET' && route === '/api/widget') {
        const state = buildState();
        const events = readEvents();
        return send(res, 200, {
          ok: true,
          refreshing,
          widget: buildWidget({ events, state, config: store.readConfig() }),
        });
      }

      if (req.method === 'GET' && route === '/api/providers') {
        return send(res, 200, { ok: true, providers: listProviders(), secrets: store.secretMeta() });
      }

      if (req.method === 'GET' && route === '/api/config') {
        const c = store.readConfig();
        return send(res, 200, { ok: true, config: c, secrets: store.secretMeta() });
      }

      // ---- 写接口 ----
      if (req.method === 'POST' && route === '/api/refresh') {
        const r = await refresh();
        return send(res, 200, { ok: true, result: r });
      }

      if (req.method === 'POST' && route === '/api/probe') {
        const body = await readBody(req);
        if (!body.id) return bad(res, 400, '缺少 id');
        const r = await runProbe(String(body.id));
        return send(res, 200, { ok: !!r.ok, result: r });
      }

      if (req.method === 'POST' && route === '/api/calibrate') {
        const body = await readBody(req);
        const state = buildState();
        const r = calibrateFor({
          providerId: String(body.providerId || ''),
          events: readEvents(),
          window: body.window || 'session5h',
        });
        if (!r.ok) return bad(res, 400, r.reason || '校准失败');
        // 校准结果按 provider 存，不覆盖用户手填的 plan.limit
        store.patchConfig({ calibrations: { [r.providerId]: r } });
        return send(res, 200, { ok: true, calibration: r, currency: state.currency });
      }

      if (req.method === 'POST' && route === '/api/plans') {
        const body = await readBody(req);
        if (!Array.isArray(body.plans)) return bad(res, 400, 'plans 必须是数组');
        const clean = body.plans.slice(0, 40).map((p, i) => ({
          id: String(p.id || `plan-${Date.now()}-${i}`).slice(0, 60),
          label: String(p.label || '').slice(0, 60),
          tool: p.tool ? String(p.tool).slice(0, 40) : null,
          unit: ['tokens', 'requests', 'currency'].includes(p.unit) ? p.unit : 'tokens',
          window: ['session5h', 'day', 'week', 'month', 'custom'].includes(p.window) ? p.window : 'month',
          limit: Math.max(0, Number(p.limit) || 0),
          alert_at: Math.min(100, Math.max(1, Number(p.alert_at) || 80)),
          from: p.from || null,
          to: p.to || null,
          note: String(p.note || '').slice(0, 120),
        }));
        const c = store.patchConfig({ plans: clean });
        return send(res, 200, { ok: true, plans: c.plans });
      }

      if (req.method === 'POST' && route === '/api/secret') {
        const body = await readBody(req);
        const id = String(body.id || '');
        if (!listProviders().some((p) => p.id === id)) return bad(res, 400, `未知厂商：${id}`);
        const value = String(body.value || '').trim();
        if (value && value.length < 6) return bad(res, 400, 'Key 看起来太短了');
        store.setSecret(id, value);
        return send(res, 200, { ok: true, secrets: store.secretMeta() });
      }

      if (req.method === 'POST' && route === '/api/config') {
        const body = await readBody(req);
        const patch = {};
        if (body.network && typeof body.network === 'object') {
          patch.network = {};
          if (typeof body.network.enabled === 'boolean') patch.network.enabled = body.network.enabled;
          if (body.network.allowed && typeof body.network.allowed === 'object') {
            patch.network.allowed = {};
            for (const [k, v] of Object.entries(body.network.allowed)) {
              if (listProviders().some((p) => p.id === k)) patch.network.allowed[k] = !!v;
            }
          }
        }
        if (body.ui && typeof body.ui === 'object' && typeof body.ui.range === 'string') {
          patch.ui = { range: body.ui.range };
        }
        const c = store.patchConfig(patch);
        return send(res, 200, { ok: true, config: c });
      }

      return bad(res, 404, `没有这个接口：${route}`);
    } catch (e) {
      return bad(res, 500, e?.message || String(e));
    }
  });

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`[tokenlens] 端口 ${port} 已被占用。换个端口：node app.mjs --port ${port + 1}`);
      process.exitCode = 3;
      return;
    }
    throw e;
  });

  server.listen(port, '127.0.0.1', () => onListen(port));
  return server;
}
