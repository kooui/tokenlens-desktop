// TokenLens Desktop · 余量模块编排
//
// 三层各自独立，界面上永远分开展示，绝不把「官方给的百分比」和「本地推算的数字」
// 混成同一个进度条——那是最容易骗到用户的做法。
import fs from 'node:fs';
import { PROVIDERS, TIERS, MEASURED, providerById, resolveCredential, expandPath } from './providers.mjs';
import { probe, describeRequest, redact } from './http.mjs';
import { getSecret, readConfig } from '../store.mjs';
import { computePlans, calibrate, humanEta, setPrices, sumWindow, windowRange } from './local.mjs';
import { SPECS } from '../core/registry.mjs';

// 只存在进程内存里：重启就清空，不落盘。
// 原因是响应里可能带账号信息，落盘等于多一份泄漏面。
const lastResults = new Map();

function sanitizeLast(r) {
  if (!r) return null;
  return {
    at: r.at,
    ok: r.ok,
    status: r.status ?? null,
    ms: r.ms ?? null,
    usedAuth: r.usedAuth ?? null,
    error: r.error ?? null,
    hint: r.hint ?? null,
    windows: r.windows ?? null,
    balances: r.balances ?? null,
    extra: r.extra ?? null,
  };
}

export function listProviders(config = readConfig()) {
  return PROVIDERS.map((p) => {
    const stored = getSecret(p.id);
    const cred = resolveCredential(p, stored);
    const autoFiles = (p.credential.auto || []).map((s) => ({
      file: expandPath(s.file),
      exists: (() => {
        try { return fs.existsSync(expandPath(s.file)); } catch { return false; }
      })(),
    }));
    return {
      id: p.id,
      label: p.label,
      kind: p.kind,
      tier: p.tier,
      tierLabel: TIERS[p.tier]?.label || p.tier,
      tierDesc: TIERS[p.tier]?.desc || '',
      toolIds: p.toolIds || [],
      credential: {
        label: p.credential.label,
        hint: p.credential.hint,
        envNames: p.credential.env || [],
        autoFiles,
      },
      configured: !!cred.value,
      credentialFrom: cred.from,       // 只给「从哪来的」，永远不给值
      preview: describeRequest(p),
      source: p.source,
      note: p.note,
      tested: p.tested,
      measured: MEASURED[p.id] || null,
      networkEnabled: !!config.network?.enabled,
      allowed: !!config.network?.allowed?.[p.id],
      last: sanitizeLast(lastResults.get(p.id)),
    };
  });
}

// 避免在顶楼 import fs 只为一个存在性检查

/**
 * 执行一次查询。三道前置条件缺一不可：总闸开 / 该厂商单独授权 / 有凭据。
 * 任何一道没开都直接返回失败原因，不发请求。
 */
export async function runProbe(id) {
  const p = providerById(id);
  if (!p) return { ok: false, error: `未知厂商：${id}` };
  const config = readConfig();

  if (!config.network?.enabled) {
    return { ok: false, error: '出站总开关是关的。去「设置 → 联网」开启后再试。' };
  }
  if (!config.network?.allowed?.[id]) {
    return { ok: false, error: `还没单独授权「${p.label}」。设置页里逐家勾选后才允许发出请求。` };
  }

  const cred = resolveCredential(p, getSecret(id));
  if (!cred.value) {
    return {
      ok: false,
      error: '没有可用凭据',
      hint: p.credential.hint,
    };
  }

  const r = await probe(p, cred.value);
  const at = new Date().toISOString();

  if (!r.ok) {
    const rec = { at, ok: false, status: r.status ?? null, ms: r.ms, usedAuth: r.usedAuth, error: r.error, hint: r.hint };
    lastResults.set(id, rec);
    return { provider: p.id, credentialFrom: cred.from, ...rec };
  }

  let parsed;
  try {
    parsed = p.parse(r.json);
  } catch (e) {
    const rec = { at, ok: false, status: r.status, ms: r.ms, error: redact(e.message, cred.value), hint: '字段对不上，可能接口改版' };
    lastResults.set(id, rec);
    return { provider: p.id, credentialFrom: cred.from, ...rec };
  }

  const windows = (parsed.windows || []).map((w) => ({
    ...w,
    remainingPct: typeof w.usedPct === 'number' ? Math.max(0, 100 - w.usedPct) : null,
    resetAtMs: toMs(w.resetAt),
  }));
  const rec = {
    at, ok: true, status: r.status, ms: r.ms, usedAuth: r.usedAuth,
    windows, balances: parsed.balances || [], extra: parsed.extra || [],
  };
  lastResults.set(id, rec);
  return { provider: p.id, credentialFrom: cred.from, ...rec };
}

// resets_at 可能是 ISO 字符串（Anthropic）或毫秒时间戳（智谱）
function toMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** 余量总览：本地推算的额度卡片 + 没配额度的工具现状 */
export function snapshot(events, prices, now = Date.now()) {
  setPrices(prices);
  const config = readConfig();
  const plans = computePlans(config, events, now).map((p) => ({
    ...p,
    etaText: humanEta(p.etaHours),
  }));

  const planned = new Set(plans.map((p) => p.tool).filter(Boolean));
  const ready = SPECS.filter((s) => s.status === 'ready');

  const nearby = {};
  for (const s of ready) {
    const r5 = windowRange('session5h', now);
    const r1 = windowRange('day', now);
    const r7 = windowRange('week', now);
    nearby[s.id] = {
      last5h: sumWindow(events, { tool: s.id, unit: 'tokens', from: r5.from, to: r5.to }).value,
      today: sumWindow(events, { tool: s.id, unit: 'tokens', from: r1.from, to: r1.to }).value,
      week: sumWindow(events, { tool: s.id, unit: 'tokens', from: r7.from, to: r7.to }).value,
      hasPlan: planned.has(s.id),
    };
  }

  return {
    generated_at: new Date(now).toISOString(),
    plans,
    tools: ready.map((s) => ({
      id: s.id,
      label: s.label,
      hasPlan: planned.has(s.id),
      ...nearby[s.id],
      // 有没有官方接口
      providerId: PROVIDERS.find((p) => (p.toolIds || []).includes(s.id))?.id || null,
    })),
    providerCount: PROVIDERS.length,
    coverage: {
      // 「能查官方额度」的工具数 / 已采集工具数
      official: ready.filter((s) => PROVIDERS.some((p) => (p.toolIds || []).includes(s.id))).length,
      ready: ready.length,
    },
  };
}

export function calibrateFor({ providerId, events, window = 'session5h', now = Date.now() }) {
  const p = providerById(providerId);
  const last = lastResults.get(providerId);
  if (!p || !last?.ok) return { ok: false, reason: '还没有成功探测过该厂商，先查一次再校准' };
  const w = (last.windows || []).find((x) => x.key === 'five_hour') || (last.windows || [])[0];
  if (!w || typeof w.usedPct !== 'number') {
    return { ok: false, reason: '这次返回的是余额而非百分比，无法用于校准' };
  }
  const tool = (p.toolIds || [])[0];
  if (!tool) return { ok: false, reason: '该厂商没有关联到已采集的工具，本地没有分母' };
  const r = calibrate({ events, tool, window, usedPct: w.usedPct, now });
  if (!r.ok) return r;
  return { ...r, providerId, tool, windowLabel: w.label };
}
