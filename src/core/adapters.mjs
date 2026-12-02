// TokenLens · 解析器层 v0.3
// 注册表（registry.mjs）负责「数据在哪、什么格式、有哪些已知字段」；
// 本文件只负责「怎么把一条记录变成 UsageEvent」，两者职责分开。
// collect 负责 JSON 解析，adapter.parse 接收的是对象，不是字符串。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SPECS, allExts, SCAN_LIMITS, HOME } from './registry.mjs';

export const PROBE_EXTS = allExts();

export function walk(root, { maxFiles = SCAN_LIMITS.maxFilesPerRoot, maxDepth = SCAN_LIMITS.maxDepth, exts = null } = {}) {
  const out = [];
  const truncated = { hit: false };
  if (!root || !fs.existsSync(root)) return { files: out, truncated };
  const wanted = exts || PROBE_EXTS;
  const stack = [[root, 0]];
  while (stack.length) {
    if (out.length >= maxFiles) { truncated.hit = true; break; }
    const [dir, d] = stack.pop();
    if (d > maxDepth) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push([p, d + 1]);
      else if (ent.isFile() && wanted.some((e) => ent.name.toLowerCase().endsWith(e))) out.push(p);
    }
  }
  return { files: out, truncated };
}

// 临时追加探测目录；~ 与 $HOME 都展开。带引号的 ~ 由脚本处理，不依赖 shell。
export function extraRoots() {
  const raw = process.env.TOKENLENS_EXTRA_ROOTS || '';
  return raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    if (s.startsWith('~')) return path.join(HOME, s.slice(1));
    if (s.startsWith('$HOME')) return path.join(HOME, s.slice(5));
    return s;
  });
}

const num = (v) => (Number.isFinite(+v) ? Math.max(0, Math.round(+v)) : 0);
const pick = (...xs) => xs.find((x) => x !== undefined && x !== null && x !== '');
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);

// 模型归因：拿不准就标 unknown / multi-model，绝不按调用数比例硬拆。
function modelFromModels(models) {
  if (typeof models === 'string' && models.trim()) return models.trim();
  if (Array.isArray(models)) {
    const names = models.map((m) => typeof m === 'string' ? m
      : (m && (m.model || m.name || m.id || m.modelId))).filter(Boolean).map(String);
    return names.length === 1 ? names[0] : names.length ? 'multi-model' : 'unknown';
  }
  if (models && typeof models === 'object') {
    const keys = Object.keys(models);
    return keys.length === 1 ? keys[0] : keys.length ? 'multi-model' : 'unknown';
  }
  return 'unknown';
}

const impl = {
  'claude-code': {
    parse(o, ctx) {
      const m = o.message || o;
      const u = m.usage;
      if (!u || o.type === 'user') return null;
      const has = pick(u.input_tokens, u.output_tokens, u.cache_read_input_tokens,
        u.cache_creation_input_tokens, u.prompt_tokens, u.completion_tokens);
      if (has === undefined) return null;
      return {
        source: 'claude-code', session: ctx.session,
        requestId: String(pick(m.id, o.id, o.requestId, `${ctx.fileHash}:${ctx.lineNo}`)),
        model: String(pick(m.model, o.model, 'unknown')),
        ts: Date.parse(pick(o.timestamp, o.ts, '')) || ctx.mtime,
        input: num(pick(u.input_tokens, u.prompt_tokens, 0)),
        output: num(pick(u.output_tokens, u.completion_tokens, 0)),
        cacheRead: num(pick(u.cache_read_input_tokens, u.cache_read_tokens, 0)),
        cacheWrite: num(pick(u.cache_creation_input_tokens, u.cache_creation_tokens, 0)),
        precision: 'split',
      };
    },
  },

  // ZCode：sqlite model_usage 表的行（扁平字段），由 sqlite.mjs 读出后逐行交给 parse。
  // 本机实测：input_tokens 为未缓存输入（input+output==computed_total 6891/6891），
  // cache_read_input_tokens / cache_creation_input_tokens 独立列，不做减法。
  zcode: {
    parse(o, ctx) {
      if (o.status && o.status !== 'completed') return null;
      const has = pick(o.input_tokens, o.output_tokens, o.cache_read_input_tokens, o.cache_creation_input_tokens);
      if (has === undefined) return null;
      const ts = o.started_at ? (Number(o.started_at) > 1e12 ? +o.started_at : +o.started_at * 1000) : ctx.mtime;
      return {
        source: 'zcode', session: String(pick(o.session_id, ctx.session)),
        requestId: String(pick(o.logical_request_id, o.id, `${ctx.fileHash}:${ctx.lineNo}`)),
        model: String(pick(o.model_id, 'unknown')),
        ts,
        // input_tokens 含缓存读（实测 input+output==computed_total），减去 cache_read 得未缓存输入，
        // 否则四类合计会把缓存读重复计入、总量虚高近一倍。
        input: Math.max(0, num(o.input_tokens) - num(o.cache_read_input_tokens)),
        output: num(o.output_tokens),
        cacheRead: num(o.cache_read_input_tokens), cacheWrite: num(o.cache_creation_input_tokens),
        precision: 'split', requests: 1,
      };
    },
    reduce(raws) {
      // 按 logical_request_id 去重（重试/多 attempt 只留一条）；同键取四类之和最大者。
      const by = new Map();
      const score = (r) => r.input + r.output + r.cacheRead + r.cacheWrite;
      for (const r of raws) {
        const k = r.requestId;
        const prev = by.get(k);
        if (!prev || score(r) > score(prev)) by.set(k, r);
      }
      return [...by.values()];
    },
  },

  // QoderWork CN：结构就绪，本地数据全 0；保持 probe 不参与采集，此 parse 供将来验证后启用。
  qoder: {
    parse(o, ctx) {
      const d = o.data;
      if (!d || d.input_tokens === undefined) return null;
      const sum = num(d.input_tokens) + num(d.output_tokens)
        + num(d.cache_read_input_tokens) + num(d.cache_creation_input_tokens);
      if (sum <= 0) return null; // 本机实测全 0，不产生空事件
      return {
        source: 'qoder', session: String(pick(o.turn_id, ctx.session)),
        requestId: String(pick(o.request_id, `${ctx.fileHash}:${ctx.lineNo}`)),
        model: String(pick(d.model, 'unknown')),
        ts: o.ts ? (+o.ts > 1e12 ? +o.ts : +o.ts * 1000) : ctx.mtime,
        // 同 WorkBuddy：input_tokens 含缓存读，减去后才是未缓存输入。
        input: Math.max(0, num(d.input_tokens) - num(d.cache_read_input_tokens)),
        output: num(d.output_tokens),
        cacheRead: num(d.cache_read_input_tokens), cacheWrite: num(d.cache_creation_input_tokens),
        precision: 'split', requests: 1,
      };
    },
  },

  // WorkBuddy：字段与数值关系由用户全量扫描验证（561 文件 / 309692 对象 / 19 条等式 19/19 吻合）。
  // 口径： totalTokens = totalInputTokens + totalOutputTokens
  //        totalCachedTokens ⊂ totalInputTokens（缓存命中读）
  //        未缓存输入 = totalInputTokens − totalCachedTokens
  //        lastCallInputTokens 是「最后一轮」输入，属累计快照的一部分，绝不另加。
  //        cache_write 字段不存在 → 置 0，标结构就绪，不推测。
  workbuddy: {
    parse(o, ctx) {
      // 首选：~/.workbuddy/projects 的逐请求 message.usage（2026-12-01 全量验证 57310 条）
      // input_tokens 是未缓存输入，cache_read 独立且 <= input，不做减法。
      const u = o.message?.usage;
      if (u && u.input_tokens !== undefined) {
        const id = String(pick(o.id, o.message?.id, `${ctx.fileHash}:${ctx.lineNo}`));
        const model = String(pick(o.providerData?.model, o.providerData?.requestModelName,
          o.message?.model, 'unknown'));
        return {
          source: 'workbuddy', session: String(pick(o.sessionId, ctx.session)),
          requestId: id, model,
          ts: o.timestamp ? (+o.timestamp > 1e12 ? +o.timestamp : +o.timestamp * 1000) : ctx.mtime,
          // 实测 input_tokens 含缓存读（input+output==total_tokens），必须减掉缓存读，
          // 否则 cache_read 被重复计入，四类合计虚高近一倍（与 TokenRank 对不上的根因）。
          input: Math.max(0, num(u.input_tokens) - num(u.cache_read_input_tokens ?? u.cache_read_tokens)),
          output: num(u.output_tokens),
          cacheRead: num(u.cache_read_input_tokens ?? u.cache_read_tokens), cacheWrite: 0,
          precision: 'split', requests: 1,
        };
      }
      // 回退：traces 会话级（旧版本或特殊场景），保持原逻辑
      const containers = [o, o.trace, o.trace_end, o.trace_update, o.summary, o.data, o.payload]
        .filter((c) => c && typeof c === 'object');
      let mi = null;
      for (const c of containers) {
        if (c.modelInfo && typeof c.modelInfo === 'object') { mi = c.modelInfo; break; }
      }
      if (!mi && (o.totalInputTokens !== undefined || o.totalCachedTokens !== undefined)) mi = o;

      // traceId 可能藏在任一容器里。若漏掉 trace_update / span，会话级归并就会失效，
      // 中间累计快照会被当成独立事件重复计入（用户明确指出的「update 与 end 重复」）。
      const traceId = String(pick(
        o.traceId,
        ...containers.map((c) => c.traceId),
        o.id,
        `${ctx.fileHash}:${ctx.lineNo}`,
      ));
      const started = Date.parse(pick(o.startedAt, o.trace?.startedAt, o.summary?.startedAt,
        o.trace_end?.startedAt, o.endedAt, '')) || ctx.mtime;
      const model = modelFromModels(mi?.models ?? o.models);
      const totalTokens = num(pick(o.totalTokens, o.trace?.totalTokens, o.summary?.totalTokens,
        o.trace_end?.totalTokens, mi?.totalTokens));

      // 只有会话级总量 → 降级 total_only，不伪装四类分账
      if (!mi || (mi.totalInputTokens === undefined && mi.totalOutputTokens === undefined)) {
        if (totalTokens <= 0) return null;
        return {
          source: 'workbuddy', session: traceId, requestId: traceId, model, ts: started,
          precision: 'total_only', opaqueTotal: totalTokens, requests: 1,
          _total: totalTokens,
        };
      }

      const inputTotal = num(mi.totalInputTokens);
      const cached = Math.min(num(mi.totalCachedTokens), inputTotal); // 缓存是 input 的子集，夹住防脏数据
      const fresh = Math.max(0, inputTotal - cached);
      const output = num(mi.totalOutputTokens);
      return {
        source: 'workbuddy', session: traceId, requestId: traceId, model, ts: started,
        input: fresh, output, cacheRead: cached, cacheWrite: 0,
        precision: 'split',
        requests: num(mi.callCount) || 1,
        _total: totalTokens || (fresh + output + cached),
      };
    },
    // 逐请求数据（无 _total 标记）：每行是独立请求，按 requestId 去重即可，绝不按 session 归并。
    // traces 会话级数据（带 _total）：同一 traceId 多行累计快照，取四类齐全且总量最大的终态。
    reduce(raws) {
      const byId = new Map();
      const score = (r) => (r.precision === 'split' ? 1e15 : 0) + (r._total || 0);
      for (const r of raws) {
        const isSnapshot = r._total !== undefined; // traces 回退路径才有 _total
        const k = isSnapshot ? (r.session || r.requestId) : r.requestId;
        const prev = byId.get(k);
        if (!prev || (isSnapshot ? score(r) > score(prev) : false)) byId.set(k, r);
      }
      return [...byId.values()];
    },
  },
};

export const adapters = SPECS.map((s) => ({
  ...s,
  parse: impl[s.id]?.parse || (() => null),
  reduce: impl[s.id]?.reduce || ((raws) => raws),
}));

export const readyAdapters = () => adapters.filter((a) => a.status === 'ready');
export { hash };
