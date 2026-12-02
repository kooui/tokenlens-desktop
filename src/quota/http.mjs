// TokenLens Desktop · 唯一的出站通道
//
// 全部联网行为都必须从这里走，因为它同时是三道闸门：
//   1. 白名单 —— 只允许 providers.mjs 里写死的 host，且必须 https
//   2. 不跟随跳转 —— redirect:'error'，防止上游把人带到别的域
//   3. 超时 + 体积上限 —— 8 秒不回就放弃，响应超过 256KB 直接丢
//
// 另外：任何返回给界面的字符串都先过 redact()，密钥不会因为一个错误消息泄漏到页面/日志里。
import { ALLOWED_HOSTS } from './providers.mjs';

const TIMEOUT_MS = 8000;
const MAX_BYTES = 256 * 1024;

export function redact(text, secret) {
  const s = String(text ?? '');
  if (!secret || secret.length < 6) return s;
  return s.split(secret).join('«已隐藏»');
}

export function describeRequest(provider) {
  const headers = provider.request.headers('«你的 Key»');
  const masked = {};
  for (const [k, v] of Object.entries(headers)) {
    masked[k] = /authorization|api-key|x-api-key/i.test(k) ? String(v).replace('«你的 Key»', '••••••••') : v;
  }
  return {
    method: provider.request.method,
    url: provider.request.url,
    host: new URL(provider.request.url).host,
    headers: masked,
    hasFallbackAuth: !!provider.request.authFallback,
  };
}

async function once(provider, headers, signal) {
  const url = new URL(provider.request.url);
  const res = await fetch(url, {
    method: provider.request.method,
    headers,
    redirect: 'error',
    signal,
  });
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Error(`响应过大（${len} 字节），已放弃`);
  const text = await res.text();
  return { res, text: text.slice(0, MAX_BYTES) };
}

/**
 * 对单家厂商发起一次查询。绝不自动重试（除了智谱的鉴权方式回退一次）。
 * 返回结构里不保留任何请求头，只保留状态与（已脱敏的）响应文本。
 */
export async function probe(provider, key) {
  const url = new URL(provider.request.url);
  if (url.protocol !== 'https:') {
    return { ok: false, error: `拒绝：只允许 https，当前是 ${url.protocol}` };
  }
  if (!ALLOWED_HOSTS.has(url.host)) {
    return { ok: false, error: `拒绝：${url.host} 不在出站白名单内` };
  }

  const started = Date.now();
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let usedAuth = 'primary';

  try {
    let r = await once(provider, provider.request.headers(key), signal);

    // 智谱这类接口的鉴权风格在「裸 Key / Bearer」之间摇摆过，401/403 时按登记表回退一次。
    if ((r.res.status === 401 || r.res.status === 403) && provider.request.authFallback) {
      r = await once(provider, provider.request.authFallback(key), signal);
      usedAuth = 'fallback(bearer)';
    }

    const ms = Date.now() - started;
    const { res, text } = r;

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        ms,
        usedAuth,
        error: redact(text.slice(0, 400) || res.statusText, key),
        hint: statusHint(res.status),
      };
    }

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: res.status,
        ms,
        usedAuth,
        error: '响应不是 JSON：' + redact(text.slice(0, 300), key),
      };
    }

    return { ok: true, status: res.status, ms, usedAuth, json };
  } catch (e) {
    const name = e?.name || '';
    const msg = name === 'TimeoutError' || name === 'AbortError'
      ? `超时（>${TIMEOUT_MS}ms）：网络不通或被墙`
      : redact(e?.cause?.code || e?.message || String(e), key);
    return { ok: false, ms: Date.now() - started, usedAuth, error: msg, hint: '网络层失败，不涉及凭据对错' };
  }
}

function statusHint(status) {
  switch (status) {
    case 401: return '凭据被拒：Key 无效、过期，或本站与国际站的 Key 不互通';
    case 403: return '无权限：账号未开通该套餐，或 Key 缺少所需 scope';
    case 404: return '端点不存在：接口已改版或区域不同';
    case 429: return '被限流：这个接口对频率很敏感，等几分钟再试';
    default: return status >= 500 ? '上游服务异常，稍后再试' : '';
  }
}
