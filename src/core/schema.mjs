// TokenLens · 事件契约与本地存储
// 零依赖，Node >= 18。本文件是 Skill 与 HTML 看板之间唯一的字段契约。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HOME = os.homedir();
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// 事件库与 TokenLens Skill 共用同一个 ~/.tokenlens：先跑过 Skill 的用户装上本应用即刻有数据，
// 反之亦然。两边靠 dedupe_key 去重，不会互相重复计入。
export const DATA_DIR = process.env.TOKENLENS_HOME || path.join(HOME, '.tokenlens');
export const EVENTS = path.join(DATA_DIR, 'events.jsonl');
export const META = path.join(DATA_DIR, 'meta.json');
// 聚合产物属于本应用自己的缓存，不写进 Skill 的 output/，避免互相覆盖。
export const OUTPUT_DIR = process.env.TOKENLENS_OUT
  || path.join(process.env.TOKENLENS_DESKTOP_HOME || path.join(HOME, '.tokenlens-desktop'), 'output');
export const STATE_OUT = path.join(OUTPUT_DIR, 'tokenlens-data.json');
export const HTML_OUT = path.join(OUTPUT_DIR, 'tokenlens-dashboard.html');

export function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// 归日口径：本地时区。
//
// 早先用的是 UTC 日（toISOString），结果本地 00:00-08:00 之间「今日」显示的是
// 昨天的账——对一个给人看的工具来说，这个偏移毫无意义且非常容易误读。
// 整个项目统一按本地日归集：aggregate 用 ts 重算日期，不依赖已落盘的 date 字段，
// 所以历史 events.jsonl 不需要重采也不会口径不一致。
export const localDate = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 兼容旧名字（外部脚本可能还在用），语义已是本地日
export const utcDate = localDate;

// 四类 token 分开记：input(未缓存) / output / cache_read / cache_write
// 不把缓存命中按 input 价计算，否则费用会虚高数倍。
//
// precision 是精度边界，不是格式可选项：
//   'split'      —— 四类齐全，可计价、可算缓存命中率
//   'total_only' —— 只有会话级总量（如 trace_end.totalTokens），无法分账
// total_only 事件的四类字段必须为 0，总量只放 opaque_total。它计入总 Token 与趋势，
// 但绝不参与费用估算、四类分账与缓存命中率分母。混算会把总量当 input 计价，费用虚高数倍。
export function normalize(raw) {
  const num = (v) => (Number.isFinite(+v) ? Math.max(0, Math.round(+v)) : 0);
  const model = String(raw.model || 'unknown').trim() || 'unknown';
  const source = String(raw.source || 'unknown');
  const session = String(raw.session || '');
  const requestId = String(raw.requestId || '');
  const precision = raw.precision === 'total_only' ? 'total_only' : 'split';
  const split = {
    input: precision === 'split' ? num(raw.input) : 0,
    output: precision === 'split' ? num(raw.output) : 0,
    cache_read: precision === 'split' ? num(raw.cacheRead) : 0,
    cache_write: precision === 'split' ? num(raw.cacheWrite) : 0,
  };
  return {
    date: utcDate(raw.ts || Date.now()),
    tool: source,
    model,
    ...split,
    opaque_total: precision === 'total_only' ? num(raw.opaqueTotal) : 0,
    precision,
    // 会话级聚合源（如 WorkBuddy）自带 callCount；逐调用源默认 1。
    requests: Math.max(1, num(raw.requests || 1)),
    request_id: requestId,
    dedupe_key: crypto
      .createHash('sha1')
      .update([source, session, requestId, model, precision].join('|'))
      .digest('hex')
      .slice(0, 16),
    ts: Math.round((raw.ts || Date.now()) / 1000),
  };
}

export const total = (e) =>
  e.input + e.output + e.cache_read + e.cache_write + (e.opaque_total || 0);

export function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(META, 'utf8'));
  } catch {
    return { cursors: {}, seen: [] };
  }
}

export function writeMeta(m) {
  ensureDirs();
  fs.writeFileSync(META, JSON.stringify(m, null, 2));
}

export function readEvents() {
  ensureDirs();
  if (!fs.existsSync(EVENTS)) return [];
  return fs
    .readFileSync(EVENTS, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean);
}

// append-only；轮转/快照重扫时靠 dedupe_key 兜底。
// 注意：seen 不做滚动淘汰——一旦淘汰，重扫同一文件会产生相同 dedupe_key 却被视为「新事件」，
// 导致重复入库（同类项目里 1.6–3.7× 虚高的一类成因）。体积换正确性。
export function appendEvents(list, meta) {
  ensureDirs();
  const seen = new Set(meta.seen || []);
  const fresh = [];
  for (const e of list) {
    if (seen.has(e.dedupe_key)) continue;
    seen.add(e.dedupe_key);
    fresh.push(e);
  }
  if (fresh.length) {
    fs.appendFileSync(EVENTS, fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  meta.seen = [...seen];
  writeMeta(meta);
  return fresh.length;
}
