#!/usr/bin/env node
// TokenLens · 增量采集 v0.3
// 三种读取语义（对齐同类项目的「快照 / 差分 / 单库整份重建」）：
//   tail     —— append-only JSONL，inode + byte offset 续读，只认完整行
//   snapshot —— 整文件 JSON / 数组 / SQLite，按 inode+size+mtime 判「未变则跳过」，变了全量重扫
//   auto     —— 先试 JSONL，再试整文件 JSON；自动判定并记住该文件的模式
// 所有模式最终都靠 dedupe_key 兜底，且 raw 会先经 adapter.reduce() 做会话级归并。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readyAdapters, walk, hash } from './adapters.mjs';
import { normalize, appendEvents, readMeta } from './schema.mjs';
import { SCAN_LIMITS } from './registry.mjs';
import { queryRows, sqliteAvailable } from './sqlite.mjs';

function readRecords(text, allowLastFragment) {
  const parts = text.split('\n');
  const lines = allowLastFragment ? parts : parts.slice(0, -1);
  const consumed = allowLastFragment
    ? Buffer.byteLength(text, 'utf8')
    : (parts.length > 1 ? Buffer.byteLength(parts.slice(0, -1).join('\n') + '\n', 'utf8') : 0);
  const objs = [];
  let bad = 0;
  for (const l of lines) {
    if (!l.trim()) continue;
    if (Buffer.byteLength(l, 'utf8') > SCAN_LIMITS.maxLineBytes) { bad++; continue; }
    try { const o = JSON.parse(l); if (o && typeof o === 'object') objs.push(o); }
    catch { bad++; }
  }
  let mode = objs.length ? 'jsonl' : 'empty';
  if (!objs.length && allowLastFragment) {
    try {
      const whole = JSON.parse(text);
      const arr = Array.isArray(whole) ? whole : [whole];
      for (const o of arr) if (o && typeof o === 'object') objs.push(o);
      if (objs.length) {
        mode = 'json';
        // 整文件是合法 JSON（pretty-print 多行）：逐行 parse 的失败只是格式换行，
        // 不是真错误，清零 bad 避免把健康文件误判为 incomplete。
        bad = 0;
      }
    } catch { /* 纯文本 */ }
  }
  return { objs, consumed, mode, bad };
}

export function collect() {
  const meta = readMeta();
  meta.cursors = meta.cursors || {};
  const out = {
    files_scanned: 0, records: 0, appended: 0, skipped_unchanged: 0,
    skipped_format: 0, incomplete: false, errors: [], perAdapter: {},
  };

  for (const a of readyAdapters()) {
    const raws = [];

    // SQLite 快照源：整库只读查询，按 inode+size+mtime 判未变跳过。
    if (a.format === 'sqlite') {
      if (!sqliteAvailable()) {
        out.skipped_format += a.roots.length;
        out.perAdapter[a.id] = { status: 'sqlite-unavailable' };
        continue;
      }
      for (const root of a.roots) {
        const { files, truncated } = walk(root, { exts: a.exts });
        if (truncated.hit) out.incomplete = true;
        for (const file of files) {
          out.files_scanned++;
          let st;
          try { st = fs.statSync(file); } catch (e) { out.errors.push(String(e.code || 'stat')); continue; }
          const inode = `${st.dev}:${st.ino}`;
          const cur = meta.cursors[file];
          if (cur && cur.inode === inode && cur.size === st.size && cur.mtimeMs === st.mtimeMs) {
            out.skipped_unchanged++; continue;
          }
          try {
            const cols = (a.knownFields || [])
              .map((f) => f.replace(/^[^.]+\./, '')).filter((x) => x && !x.includes('.'));
            const select = [...new Set(['id', 'logical_request_id', 'session_id', 'model_id',
              'status', 'started_at', 'input_tokens', 'output_tokens',
              'cache_read_input_tokens', 'cache_creation_input_tokens', ...cols])].join(', ');
            const rows = queryRows(file, `SELECT ${select} FROM ${a.table} WHERE status = 'completed'`);
            const fileHash = hash(file.split(/[\\/]/).pop());
            for (const row of rows) {
              out.records++;
              const r = a.parse(row, { session: fileHash, fileHash, lineNo: out.records, mtime: st.mtimeMs });
              if (r) raws.push(r);
            }
            meta.cursors[file] = { inode, mode: 'sqlite', size: st.size, mtimeMs: st.mtimeMs };
          } catch (e) {
            out.errors.push(`sqlite:${e.code || e.name || 'error'}`);
            out.incomplete = true;
          }
        }
      }
      const reduced = a.reduce(raws);
      out.perAdapter[a.id] = { records: raws.length, after_reduce: reduced.length };
      out.appended += appendEvents(reduced.map(normalize), meta);
      continue;
    }

    if (a.format === 'vscdb' || a.format === 'leveldb') {
      out.skipped_format += a.roots.length;
      out.perAdapter[a.id] = { status: 'format-not-implemented' };
      continue;
    }

    for (const root of a.roots) {
      const { files, truncated } = walk(root, { exts: a.exts });
      if (truncated.hit) out.incomplete = true;
      for (const file of files) {
        out.files_scanned++;
        let st;
        try { st = fs.statSync(file); } catch (e) { out.errors.push(String(e.code || 'stat')); continue; }
        const inode = `${st.dev}:${st.ino}`;
        const cur = meta.cursors[file];
        const sameInode = cur && cur.inode === inode;
        const canTail = sameInode && cur.mode === 'jsonl' && st.size >= cur.offset;
        const snapshotUnchanged = sameInode && cur.mode === 'json'
          && cur.size === st.size && cur.mtimeMs === st.mtimeMs;
        if (snapshotUnchanged) { out.skipped_unchanged++; continue; }

        const start = canTail ? cur.offset : 0;
        if (st.size <= start) continue;
        const len = st.size - start;
        const buf = Buffer.alloc(len);
        const fd = fs.openSync(file, 'r');
        let read = 0;
        try { read = fs.readSync(fd, buf, 0, len, start); }
        catch (e) { out.errors.push(String(e.code || 'read')); continue; }
        finally { fs.closeSync(fd); }

        const text = buf.subarray(0, read).toString('utf8');
        const { objs, consumed, mode, bad } = readRecords(text, start === 0);
        if (bad) out.errors.push(`bad-lines:${bad}`);
        if (mode === 'empty') {
          // 可能读到半行；不推进游标，留下轮重读
          if (start > 0) continue;
        }
        const fileHash = hash(file.split(/[\\/]/).pop());
        let lineNo = 0;
        for (const o of objs) {
          lineNo++;
          out.records++;
          const r = a.parse(o, { session: fileHash, fileHash, lineNo, mtime: st.mtimeMs });
          if (r) raws.push(r);
        }
        const newOffset = mode === 'jsonl' ? start + consumed : st.size;
        meta.cursors[file] = {
          inode, mode, offset: newOffset, size: st.size, mtimeMs: st.mtimeMs,
        };
      }
    }
    const reduced = a.reduce(raws);
    out.perAdapter[a.id] = { records: raws.length, after_reduce: reduced.length };
    out.appended += appendEvents(reduced.map(normalize), meta);
  }
  if (out.errors.length) out.incomplete = true;
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = collect();
  console.log('[tokenlens] 采集 ' + JSON.stringify(r));
  if (r.incomplete) {
    console.log('[tokenlens] ⚠ 扫描不完整（截断/读取错误/坏行），本次结果不可当作完整结论；请重跑。');
    process.exitCode = 2;
  }
}
