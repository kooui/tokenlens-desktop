// TokenLens Desktop · 本地配置与凭据
//
// 两个文件，职责彻底分开：
//   config.json  —— 可读、可分享、可提交（不含任何密钥）
//   secrets.json —— 只在本机，权限 0600，只写不读（API 永远不返回明文）
//
// 密钥的用途只有一个：向「你自己那个厂商」的官方接口发起一次询问。
// 不经过任何中转、不上报、不落日志、不写进 HTML。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const CONF_DIR =
  process.env.TOKENLENS_DESKTOP_HOME || path.join(os.homedir(), '.tokenlens-desktop');
const CONFIG_FILE = path.join(CONF_DIR, 'config.json');
const SECRETS_FILE = path.join(CONF_DIR, 'secrets.json');

const DEFAULTS = {
  version: 1,
  // 出站总闸默认关闭：装完不点「允许联网」，这个应用一个字节都不会发出去。
  network: { enabled: false, allowed: {} },
  // 本地配额推算（L0）：不需要任何凭据，纯本地算
  plans: [],
  // 用官方返回的百分比校准出的「等效额度」，只作显示，不覆盖用户填的 limit
  calibrations: {},
  ui: { range: '7d' },
};

function ensureDir() {
  fs.mkdirSync(CONF_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// 先写临时文件再 rename：进程被杀不会留下半个 JSON。
function writeJson(file, obj, mode) {
  ensureDir();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: mode ?? 0o644 });
  fs.renameSync(tmp, file);
  if (mode) {
    try { fs.chmodSync(file, mode); } catch { /* Windows 上 chmod 语义有限，忽略 */ }
  }
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

export function readConfig() {
  const raw = readJson(CONFIG_FILE, {});
  const merged = merge(DEFAULTS, raw);
  if (!Array.isArray(merged.plans)) merged.plans = [];
  return merged;
}

export function patchConfig(patch) {
  const next = merge(readConfig(), patch);
  writeJson(CONFIG_FILE, next);
  return next;
}

export function configPath() {
  return CONFIG_FILE;
}

// ---------- 凭据 ----------

export function readSecrets() {
  const j = readJson(SECRETS_FILE, {});
  return isObj(j) ? j : {};
}

export function setSecret(id, value) {
  const all = readSecrets();
  if (!value) delete all[id];
  else all[id] = String(value);
  writeJson(SECRETS_FILE, all, 0o600);
  return { id, configured: !!value };
}

export function hasSecret(id) {
  return !!readSecrets()[id];
}

// 只在进程内使用，绝不进入任何返回值/日志。
export function getSecret(id) {
  return readSecrets()[id] || null;
}

export function secretMeta() {
  // 给 UI 的安全摘要：只有「配了没配 + 末四位」，中间永远不出后端。
  const all = readSecrets();
  return Object.fromEntries(
    Object.entries(all).map(([k, v]) => [
      k,
      { configured: true, tail: String(v).slice(-4), length: String(v).length },
    ]),
  );
}

export function secretsPath() {
  return SECRETS_FILE;
}
