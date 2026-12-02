// TokenLens Desktop · 余量接口登记表
//
// 现实是：**没有统一的「AI 工具剩余额度」标准**。
//   - 有的厂商公开了余额接口（DeepSeek、Kimi、阶跃、OpenRouter…）
//   - 有的厂商只在客户端里用内部接口查套餐用量（Claude Code、智谱 GLM Coding Plan）
//   - 还有一大批（WorkBuddy、豆包、Qoder、TRAE…）根本没有对外接口
//
// 所以本应用不假装有统一入口，而是把三种情况摊开给用户看：
//   L0 本地推算 —— 不需要凭据，任何工具都能用（见 local.mjs）
//   L1 余额接口 —— 官方公开，拿 API Key 直接查钱包余额
//   L2 套餐用量 —— 官方客户端同款接口，拿订阅凭据查 5h/周窗口已用百分比
//
// 每条都带 tier（证据等级）与 source（出处）。tier 不是装饰，是这个数字能不能信的依据。
//
// ⚠ tested 字段的含义：
//   'auth' —— 2026-12-02 用**无效 Key** 真实打过一次，确认「端点存在 + 鉴权路径正确 + 错误可解析」。
//             这不等于字段解析已验证：没有有效账号，就没见过成功响应，所以界面上仍标注「仅验鉴权」。
//   'none' —— 连都没连过。
//   具体每次实测到的状态码见文件末尾的 MEASURED，界面会原样显示。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function expandPath(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p.replace(/%([A-Z_]+)%/g, (_, k) => process.env[k] || '');
}


export const TIERS = {
  official: {
    label: '官方文档',
    desc: '厂商 API 文档公开写明端点与字段，任何人照文档即可复现。',
  },
  'official-repo': {
    label: '官方代码',
    desc: '厂商自己的开源仓库里在用，API 文档未公开。改版风险低，但不是承诺。',
  },
  community: {
    label: '社区实测',
    desc: '非官方端点，大量开源工具（statusline / 用量监控）长期在用。可能随客户端版本变动。',
  },
};

// 凭据自动发现：只读本机已有登录态，不复制、不上传、不写回。
const h = (p) => p; // 路径在 resolveCredential 里展开 ~

export const PROVIDERS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    kind: 'plan',
    tier: 'community',
    toolIds: ['claude-code'],
    credential: {
      label: 'Claude Code OAuth 令牌',
      hint: '先在本机跑过一次 claude login。应用会只读 ~/.claude/.credentials.json 里的 accessToken，不外传。',
      auto: [
        { file: h('~/.claude/.credentials.json'), jsonPath: 'claudeAiOauth.accessToken' },
        { file: h('~/Library/Application Support/Claude Code/credentials.json'), jsonPath: 'claudeAiOauth.accessToken' },
      ],
      env: ['CLAUDE_CODE_OAUTH_TOKEN'],
    },
    request: {
      method: 'GET',
      // 必须带 anthropic-beta，缺了会 401。这个 beta 值随客户端版本变化。
      url: 'https://api.anthropic.com/api/oauth/usage',
      headers: (key) => ({
        Authorization: `Bearer ${key}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'Content-Type': 'application/json',
      }),
    },
    parse(j) {
      if (!j || (j.five_hour === undefined && j.seven_day === undefined)) {
        throw new Error('响应里没有 five_hour / seven_day 字段，接口可能已改版');
      }
      const windows = [];
      const map = [
        ['five_hour', '5 小时窗口'],
        ['seven_day', '7 天窗口'],
        ['seven_day_opus', '7 天 Opus'],
        ['seven_day_sonnet', '7 天 Sonnet'],
      ];
      for (const [k, label] of map) {
        if (j[k] && typeof j[k].utilization === 'number') {
          windows.push({ key: k, label, usedPct: j[k].utilization, resetAt: j[k].resets_at });
        }
      }
      const extra = [];
      if (j.extra_usage && typeof j.extra_usage === 'object') {
        extra.push({
          label: '额外用量（超出套餐后按量计费）',
          usedPct: typeof j.extra_usage.utilization === 'number' ? j.extra_usage.utilization : null,
          text:
            j.extra_usage.monthly_limit != null
              ? `${j.extra_usage.used_credits ?? '?'} / ${j.extra_usage.monthly_limit}`
              : null,
        });
      }
      return { windows, balances: [], extra };
    },
    source: 'https://api.anthropic.com/api/oauth/usage',
    note: '非公开接口，多个开源状态栏工具在用；限流较严（429 常见），别连续点。令牌约 8 小时过期，过期后回 Claude Code 里跑一次任意命令即可刷新——本应用不会替你刷新，避免把登录态弄坏。',
    tested: 'auth',
  },

  {
    id: 'zhipu-coding-plan',
    label: '智谱 GLM Coding Plan（ZCode）',
    kind: 'plan',
    tier: 'official-repo',
    toolIds: ['zcode'],
    credential: {
      label: '智谱 API Key（推理 key 即可）',
      hint: 'open.bigmodel.cn 的 API Key。注意：国内站与国际站（api.z.ai）的 Key 不互通。',
      env: ['ZAI_API_KEY', 'ZHIPU_API_KEY', 'GLM_API_KEY'],
    },
    request: {
      method: 'GET',
      url: 'https://open.bigmodel.cn/api/monitor/usage/quota/limit',
      // 智谱这个接口用裸 Key（不加 Bearer）。若返回 401 会自动回退成 Bearer 再试一次。
      headers: (key) => ({ Authorization: key, Accept: 'application/json' }),
      authFallback: (key) => ({ Authorization: `Bearer ${key}`, Accept: 'application/json' }),
    },
    parse(j) {
      // 没开通套餐时回 200 + code 500，不能当成成功
      if (j && j.code != null && Number(j.code) !== 200 && Number(j.code) !== 0) {
        throw new Error(`上游返回 code=${j.code}：${j.msg || j.message || '可能未开通 Coding Plan 或无权限'}`);
      }
      const body = j?.data ?? j;
      const limits = body?.limits ?? body?.data?.limits;
      if (!Array.isArray(limits)) throw new Error('响应里没有 limits 数组，接口可能已改版');
      const windows = limits.map((x, i) => ({
        key: x.type || `limit-${i}`,
        label: x.type || x.name || `额度 ${i + 1}`,
        usedPct: typeof x.percentage === 'number' ? x.percentage : null,
        count: x.number,
        unit: x.unit,
        resetAt: x.nextResetTime,
      }));
      return { windows, balances: [], extra: [] };
    },
    source: 'https://github.com/zai-org/ZCode',
    note: '端点出自智谱官方开源仓库 ZCode。percentage 是「已用百分比」，余量 = 100 − percentage。MCP 工具额度也在同一响应里。',
    tested: 'auth',
  },

  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'balance',
    tier: 'official',
    toolIds: ['deepseek-harness'],
    credential: {
      label: 'DeepSeek API Key',
      hint: 'platform.deepseek.com → API keys。余额与用量都在同一个钱包下。',
      env: ['DEEPSEEK_API_KEY'],
    },
    request: {
      method: 'GET',
      url: 'https://api.deepseek.com/user/balance',
      headers: (key) => ({ Authorization: `Bearer ${key}`, Accept: 'application/json' }),
    },
    parse(j) {
      if (!j || !Array.isArray(j.balance_infos)) throw new Error('响应里没有 balance_infos');
      return {
        windows: [],
        balances: j.balance_infos.map((b) => ({
          currency: b.currency,
          amount: Number(b.total_balance),
          label: '可用余额',
          parts: [
            b.topped_up_balance != null ? { label: '充值余额', amount: Number(b.topped_up_balance) } : null,
            b.granted_balance != null ? { label: '赠金余额', amount: Number(b.granted_balance) } : null,
          ].filter(Boolean),
        })),
        extra: [{ label: '账户状态', text: j.is_available ? '可正常调用' : '余额不足，已无法调用' }],
      };
    },
    source: 'https://api-docs.deepseek.com/zh-cn/api/get-user-balance/',
    note: '官方文档公开。total_balance = 赠金 + 充值。',
    tested: 'auth',
  },

  {
    id: 'kimi',
    label: 'Kimi / Moonshot 开放平台',
    kind: 'balance',
    tier: 'official',
    toolIds: ['kimi', 'kimi-work', 'kimi-code'],
    credential: {
      label: 'Moonshot API Key',
      hint: 'platform.moonshot.cn → API Key 管理。国际站请改用 api.moonshot.ai。',
      env: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'],
    },
    request: {
      method: 'GET',
      url: 'https://api.moonshot.cn/v1/users/me/balance',
      headers: (key) => ({ Authorization: `Bearer ${key}`, Accept: 'application/json' }),
    },
    parse(j) {
      const d = j?.data;
      if (!d || d.available_balance === undefined) throw new Error('响应里没有 data.available_balance');
      return {
        windows: [],
        balances: [{
          currency: 'CNY',
          amount: Number(d.available_balance),
          label: '可用余额',
          parts: [
            { label: '现金', amount: Number(d.cash_balance) },
            { label: '代金券', amount: Number(d.voucher_balance) },
          ].filter((x) => Number.isFinite(x.amount)),
        }],
        extra: [],
      };
    },
    source: 'https://platform.moonshot.cn/docs/api/balance',
    note: '官方文档公开。现金可为负（欠费），此时可用余额等于代金券，不能简单相加。',
    tested: 'auth',
  },

  {
    id: 'stepfun',
    label: '阶跃星辰 StepFun',
    kind: 'balance',
    tier: 'official',
    toolIds: [],
    credential: {
      label: 'StepFun API Key',
      hint: 'platform.stepfun.com → API Key。',
      env: ['STEPFUN_API_KEY', 'STEP_API_KEY'],
    },
    request: {
      method: 'GET',
      url: 'https://api.stepfun.com/v1/accounts',
      headers: (key) => ({ Authorization: `Bearer ${key}`, Accept: 'application/json' }),
    },
    parse(j) {
      const b = j?.balance ?? j?.data?.balance;
      if (b === undefined) throw new Error('响应里没有 balance 字段');
      return {
        windows: [],
        balances: [{
          currency: 'CNY',
          amount: Number(b),
          label: '可用余额',
          parts: [
            j.total_cash_balance != null ? { label: '累计现金', amount: Number(j.total_cash_balance) } : null,
            j.total_voucher_balance != null ? { label: '累计代金券', amount: Number(j.total_voucher_balance) } : null,
          ].filter(Boolean),
        }],
        extra: [],
      };
    },
    source: 'https://platform.stepfun.com/docs',
    note: '官方接口。total_cash_balance / total_voucher_balance 是「累计」而非「剩余」，别当余额用。',
    tested: 'auth',
  },

  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'balance',
    tier: 'official',
    toolIds: [],
    credential: {
      label: 'OpenRouter API Key',
      hint: 'openrouter.ai → Keys。单个 key 的额度上限与已用额度都能查。',
      env: ['OPENROUTER_API_KEY'],
    },
    request: {
      method: 'GET',
      url: 'https://openrouter.ai/api/v1/key',
      headers: (key) => ({ Authorization: `Bearer ${key}`, Accept: 'application/json' }),
    },
    parse(j) {
      const d = j?.data;
      if (!d) throw new Error('响应里没有 data');
      const limit = d.limit == null ? null : Number(d.limit);
      const remaining = d.limit_remaining == null ? null : Number(d.limit_remaining);
      return {
        windows: [],
        balances: [{
          currency: 'USD',
          amount: remaining,
          label: limit == null ? '无额度上限（按账户余额扣）' : '本 key 剩余额度',
          parts: [
            { label: '已用', amount: Number(d.usage) },
            limit != null ? { label: '上限', amount: limit } : null,
          ].filter(Boolean),
        }],
        extra: [],
      };
    },
    source: 'https://openrouter.ai/docs/api-reference/limits',
    note: '官方接口。limit 为 null 表示该 key 不限额度，此时余额要看账户 credits（需 Management Key，本应用未接入）。',
    tested: 'auth',
  },

  // 已移除：SiliconFlow。
  // 2026-12-02 实测 GET https://api.siliconflow.com/v1/user/info 返回
  //   410 {"code":20092,"message":"This endpoint is deprecated and is no longer available."}
  // 国内站此前已停，国际站这个路径也废弃了。查不到余额的接口留在登记表里只会误导人，
  // 所以直接删掉；等官方给出新的余额接口再登记。
];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id);

// 2026-12-02 用无效凭据逐家真实请求一次的结果。记在这里而不是删掉，是为了让后来的人
// 知道「这条登记是打过电话的」，以及出错时对得上号。
export const MEASURED = {
  'claude-code': { at: '2026-12-02', code: 403, ms: 237, observed: '{"error":{"type":"forbidden","message":"Request not allowed"}}' },
  'zhipu-coding-plan': { at: '2026-12-02', code: 200, ms: 140, observed: 'HTTP 200 + {"code":401,"msg":"令牌已过期或验证不正确","success":false}（该接口用 200 装错误码，解析层必须查 code）' },
  deepseek: { at: '2026-12-02', code: 401, ms: 148, observed: '{"error":{"message":"Authentication Fails, Your api key: ****0000 is invalid"}}' },
  kimi: { at: '2026-12-02', code: 401, ms: 261, observed: '{"error":{"message":"Invalid Authentication","type":"invalid_authentication_error"}}' },
  stepfun: { at: '2026-12-02', code: 401, ms: 191, observed: '{"error":{"message":"Incorrect API key provided","type":"invalid_api_key"}}' },
  openrouter: { at: '2026-12-02', code: 401, ms: 1181, observed: '{"error":{"message":"Invalid API key: this is not an OpenRouter API key..."}}' },
};

// 出站白名单：只允许登记表里写死的 host。
// 不做「用户填任意 URL」的通用探测——那等于给本机开一个 SSRF 口子。
export const ALLOWED_HOSTS = new Set(
  PROVIDERS.flatMap((p) => {
    const hosts = [new URL(p.request.url).host];
    return hosts;
  }),
);

// 把 ~ 展开，读出凭据。返回 { value, from } 或 { value:null, from:null }。
function pickJsonPath(obj, dotted) {
  let cur = obj;
  for (const seg of dotted.split('.')) {
    if (cur == null || typeof cur !== 'object') return null;
    cur = cur[seg];
  }
  return typeof cur === 'string' && cur ? cur : null;
}

// 优先级：界面里存的 Key > 环境变量 > 本机已有登录态文件
export function resolveCredential(provider, storedSecret) {
  if (storedSecret) return { value: storedSecret, from: '在设置里保存的 Key' };
  for (const envName of provider.credential.env || []) {
    if (process.env[envName]) return { value: process.env[envName], from: `环境变量 ${envName}` };
  }
  for (const src of provider.credential.auto || []) {
    const file = expandPath(src.file);
    try {
      if (!fs.existsSync(file)) continue;
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = pickJsonPath(j, src.jsonPath);
      if (v) return { value: v, from: `${file.replace(os.homedir(), '~')}（只读）`, file: file.replace(os.homedir(), '~') };
    } catch {
      /* 文件存在但读不了/格式不对：跳过，不算错误 */
    }
  }
  return { value: null, from: null };
}
