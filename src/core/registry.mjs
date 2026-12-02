// TokenLens · 数据源注册表 v0.3
//
// 范式变更：不再用「通用正则探针猜字段」，改为「每个 AI 工具登记一条已知 spec」。
// 借鉴同类开源实现：
//   - tokenrank：18 个 adapter 清单 / sources / tools / 全量扫描上限与 incomplete 拒绝 [web_doc 7][web_doc 13]
//   - aireport：不写死用户名，基于 %APPDATA% / %LOCALAPPDATA% / 用户主目录推导；不枚举其他用户目录 [web_doc 8]
//   - TokenTracker：国内工具的已知路径与读取方式（含 SQLite 单库）[web_doc 6]
//
// 登记 ≠ 实现：status=ready 才参与采集；status=probe 只登记路径/格式/已知字段，doctor 全量核对覆盖率。
import os from 'node:os';
import path from 'node:path';

export const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';
const pick = (...xs) => xs.find((x) => typeof x === 'string' && x.length > 0) || null;

export const APPDATA = pick(process.env.APPDATA, IS_WIN ? path.join(HOME, 'AppData', 'Roaming') : null);
export const LOCALAPPDATA = pick(process.env.LOCALAPPDATA, IS_WIN ? path.join(HOME, 'AppData', 'Local') : null);
export const XDG_DATA_HOME = pick(process.env.XDG_DATA_HOME, path.join(HOME, '.local', 'share'));

// WSL / 双系统：由用户显式指定另一侧用户目录。绝不自动枚举 /mnt/c/Users/*（越权且不可靠）。
export const ALT_HOME = pick(process.env.TOKENLENS_WIN_HOME, process.env.TOKENLENS_ALT_HOME);

const h = (...p) => path.join(HOME, ...p);
const alt = (...p) => (ALT_HOME ? path.join(ALT_HOME, ...p) : null);
const a = (...p) => (APPDATA ? path.join(APPDATA, ...p) : null);
const l = (...p) => (LOCALAPPDATA ? path.join(LOCALAPPDATA, ...p) : null);
const x = (...p) => path.join(XDG_DATA_HOME, ...p);
const clean = (xs) => xs.filter(Boolean);

export const SCAN_LIMITS = {
  maxFilesPerRoot: 100_000,   // 对齐 tokenrank 的默认安全上限
  maxRecords: 2_000_000,      // 总记录上限，超过标 incomplete
  maxLineBytes: 64 * 1024 * 1024,
  maxDepth: 8,
};

// 字段路径用点号；数组用 [] 后缀。knownFields 用于 doctor 的「字段覆盖率」统计，
// 不再依赖正则去猜有没有 token 数据。
export const SPECS = [
  {
    id: 'workbuddy', label: 'WorkBuddy', region: 'cn', status: 'ready',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json', '.trace', '.ndjson', '.log'],
    roots: clean([
      h('.workbuddy', 'projects'),   // 逐请求 message.usage（全量，57310 条 / 7 个月）
      alt('.workbuddy', 'projects'),
    ]),
    knownFields: [
      'message.usage.input_tokens', 'message.usage.output_tokens',
      'message.usage.cache_read_input_tokens', 'message.usage.total_tokens',
      'providerData.model', 'providerData.usage.inputTokens',
    ],
    dedupe: 'id', precision: 'split',
    note: '2026-12-01 全量扫描：~/.workbuddy/projects 有 57310 条逐请求 message.usage；input_tokens 含缓存读（input+output==total），parse 已做 input−cache_read 减法，避免缓存读重复计入。只采 projects，不与 traces 重复计数。',
  },
  {
    id: 'claude-code', label: 'Claude Code', region: 'global', status: 'ready',
    format: 'jsonl', mode: 'tail', exts: ['.jsonl'],
    roots: clean([h('.claude', 'projects'), alt('.claude', 'projects')]),
    knownFields: ['message.usage.input_tokens', 'message.usage.output_tokens',
      'message.usage.cache_read_input_tokens', 'message.usage.cache_creation_input_tokens', 'message.id', 'message.model'],
    dedupe: 'messageId', precision: 'split',
    note: 'input_tokens 为未缓存输入，不含 cache_read；按 message.id 去重。',
  },
  {
    id: 'codebuddy-code', label: 'CodeBuddy Code (CLI)', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.codebuddy', 'projects'), alt('.codebuddy', 'projects')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '路径已登记，字段待 doctor 全量核对后实现 parse。',
  },
  {
    id: 'codebuddy-cn', label: 'CodeBuddy CN (IDE)', region: 'cn', status: 'probe',
    format: 'vscdb', mode: 'snapshot', exts: ['.vscdb', '.log', '.jsonl'],
    roots: clean([a('CodeBuddy CN'), l('CodeBuddy CN')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'codebuddy-sessions.vscdb + logs/**/*.log；SQLite/VS Code 存储，需专用读取器。',
  },
  {
    id: 'qoder', label: 'QoderWork CN / Qoder', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    // 本机实测：安装的是 QoderWork CN，数据在 ~/.qoderworkcn（不是 ~/.qoder）。
    roots: clean([
      h('.qoderworkcn', 'logs', 'sessions'), h('.qoderworkcn', 'projects'),
      h('.qoder', 'projects'), h('.qoder', 'logs', 'sessions'),
      a('QoderWork CN'), alt('.qoder', 'projects'),
    ]),
    knownFields: ['data.input_tokens', 'data.output_tokens',
      'data.cache_read_input_tokens', 'data.cache_creation_input_tokens'],
    dedupe: 'request_id', precision: 'split',
    note: 'QoderWork CN 实测字段齐全（data.* 四类 + request_id/turn_id），但本机 57 条全为 0，标结构就绪；保持 probe 不采集。',
  },
  {
    id: 'qwen-code', label: 'Qwen Code CLI', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.qwen', 'projects'), h('.iflow', 'projects')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '与 Gemini CLI 同构，可共用解析器。',
  },
  {
    id: 'zcode', label: 'ZCode (GLM)', region: 'cn', status: 'ready',
    format: 'sqlite', mode: 'snapshot', exts: ['.sqlite', '.db', '.sqlite3'],
    roots: clean([h('.zcode', 'cli', 'db'), alt('.zcode', 'cli', 'db')]),
    knownFields: ['model_usage.input_tokens', 'model_usage.output_tokens',
      'model_usage.cache_read_input_tokens', 'model_usage.cache_creation_input_tokens'],
    dedupe: 'logical_request_id', precision: 'split',
    table: 'model_usage',
    // 本机实测 6891 行：input_tokens + output_tokens === computed_total_tokens 全吻合，
    // 说明该字段是未缓存输入（不含 cache_read），不做减法；cached/creation 独立列。
    note: 'db.sqlite 的 model_usage 表，只读、status=completed；本机实测 input+output==computed_total（6891/6891），input_tokens 含缓存读，parse 已做 input−cache_read 减法，避免重复计入。',
  },
  {
    id: 'opencode', label: 'OpenCode', region: 'global', status: 'probe',
    format: 'sqlite', mode: 'snapshot', exts: ['.db', '.sqlite'],
    roots: clean([x('opencode'), h('.opencode')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'opencode.db，单库整份重建语义。',
  },
  {
    id: 'trae-cn', label: 'TRAE CN', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json', '.md'],
    roots: clean([h('.trae-cn', 'memory', 'projects'), alt('.trae-cn', 'memory', 'projects')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'session_memory_*.jsonl + topics.md；跨天会话要按天拆。',
  },
  {
    id: 'kimi', label: 'Kimi Desktop', region: 'cn', status: 'probe',
    format: 'json', mode: 'snapshot', exts: ['.json', '.log'],
    roots: clean([a('kimi-desktop', 'kimi-agent'), l('kimi-desktop', 'kimi-agent')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '多为元数据，正文在云端；本地可能无精确 Token 字段。',
  },
  {
    id: 'doubao', label: '豆包', region: 'cn', status: 'probe',
    format: 'leveldb', mode: 'snapshot', exts: ['.log', '.ldb'],
    roots: clean([l('Doubao', 'User Data', 'Default', 'IndexedDB')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'LevelDB + V8 序列化 blob，只有标题与时间，通常不产 Token 明细。',
  },
  {
    id: 'codex', label: 'Codex CLI', region: 'global', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.zst'],
    roots: clean([h('.codex', 'sessions'), h('.codex', 'archived_sessions'), alt('.codex', 'sessions')]),
    knownFields: ['token_count', 'last_token_usage', 'total_token_usage'],
    dedupe: 'responseId', precision: 'unknown',
    note: 'per-turn 差分 + 累计账本；cached_input_tokens 是 input_tokens 子集；可能有 zstd 压缩。',
  },
  {
    id: 'gemini-cli', label: 'Gemini CLI', region: 'global', status: 'probe',
    format: 'json', mode: 'snapshot', exts: ['.json'],
    roots: clean([h('.gemini', 'tmp')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
  },
  {
    id: 'cursor', label: 'Cursor', region: 'global', status: 'probe',
    format: 'vscdb', mode: 'snapshot', exts: ['.vscdb', '.jsonl', '.json'],
    roots: clean([a('Cursor', 'User', 'globalStorage'), h('.cursor'), h('Library', 'Application Support', 'Cursor')]),
    knownFields: [], dedupe: 'bubbleId', precision: 'unknown',
    note: 'state.vscdb 的 cursorDiskKV：composerData:* / bubbleId:*；只接受原生 Agent 的精确 Token 明细。',
  },
  {
    id: 'copilot', label: 'GitHub Copilot', region: 'global', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.ndjson', '.json'],
    roots: clean([a('Code', 'User', 'workspaceStorage'), h('.config', 'github-copilot')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'chatSessions/*.jsonl 或带明确 Token 类型的 OTel NDJSON；无精确字段时不估算。',
  },
  {
    id: 'cline-family', label: 'Cline / Roo / Kilo Code', region: 'global', status: 'probe',
    format: 'json', mode: 'snapshot', exts: ['.json'],
    roots: clean([a('Code', 'User', 'globalStorage')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '三者同源插件，tasks/<id>/api_conversation_history.json 格式一致。',
  },
  {
    id: 'continue', label: 'Continue', region: 'global', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.continue'), a('Continue')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
  },

  // === 2026-12 联网检索新增：爱分析《中国AI办公榜》21款 + CNPP十大桌面办公智能体 + 买购网16品牌 ===
  // 全部 status=probe：仅按公开资料登记路径/格式，字段未在本机验证，不采集、不推测。
  {
    id: 'qwen-work-cn', label: '千问办公 (QwenWork CN)', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json', '.log'],
    roots: clean([h('.qwenworkcn'), x('QwenWorkCN'), a('QwenWorkCN'), l('QwenWorkCN')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '阿里云帮助中心：卸载后本地数据保留在 ~/.qwenworkcn 与 ~/.config/QwenWorkCN；爱分析榜第3。待 doctor 核对字段。',
  },
  {
    id: 'doubao-work', label: '豆包工作 (Doubao Work)', region: 'cn', status: 'probe',
    format: 'leveldb', mode: 'snapshot', exts: ['.log', '.ldb', '.json', '.jsonl'],
    roots: clean([
      l('Doubao', 'User Data', 'Default', 'IndexedDB'),
      l('Doubao', 'User Data', 'Default', '.doubao', 'agent_mode', 'workspace', '.sessions'),
      h('Doubao', 'chats'),
      a('Doubao'), h('.config', 'doubao'), x('doubao'),
    ]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '2026 独立办公产品（区别于桌面版 doubao）。本机实测 10 个 Doubao.exe 进程、4 处数据目录；agent_mode/.sessions 有 70 个 jsonl（轨迹/工具参数，无 token 字段），IndexedDB LevelDB 1.7GB 无明文 token 字段（snappy+V8 序列化且本地快照常清空）。爱分析榜第1。保持 probe 不采集。',
  },
  {
    id: 'kimi-work', label: 'Kimi Work', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.kimi-work'), h('.kimi'), a('Kimi'), l('Kimi')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '爱分析榜第8、CNPP第6；Kimi Code CLI 数据在 ~/.kimi-code（见 kimi-code 条），Work 为独立办公产品。',
  },
  {
    id: 'kimi-code', label: 'Kimi Code CLI', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json', '.log'],
    roots: clean([h('.kimi-code'), process.env.KIMI_CODE_HOME].filter(Boolean)),
    knownFields: ['session_index.jsonl', 'sessions', 'user-history'],
    dedupe: 'unknown', precision: 'unknown',
    note: 'GitCode 官方路径指南：默认 ~/.kimi-code（可用 KIMI_CODE_HOME 覆盖），含 sessions/、session_index.jsonl、user-history/；爱分析榜第11。',
  },
  {
    id: 'wps-lingxi', label: 'WPS 灵犀 / 灵犀', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([a('kingsoft'), l('kingsoft'), a('WPS Office'), h('.kingsoft'), h('.wps')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '金山办公 2026 个人办公智能体；爱分析榜第19（WPS灵犀专业版）、CNPP第4/买购网第4（灵犀）。本地是否落 token 字段未知。',
  },
  {
    id: 'deepseek-harness', label: 'DeepSeek Harness', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.deepseek'), h('.deepseek-harness'), a('DeepSeek'), l('DeepSeek')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '爱分析榜第5；路径为推测，待 doctor 核对。',
  },
  {
    id: 'nano-work', label: '纳米Work (360)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([a('360'), l('360'), h('.nano-work')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '360 旗下，爱分析榜第7；路径为推测。',
  },
  {
    id: 'kuku-ai', label: '库库AI (百度)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.kuku'), a('Baidu'), l('Baidu'), h('.baidu')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '百度旗下，爱分析榜第9；路径为推测。',
  },
  {
    id: 'skywork', label: 'Skywork (昆仑万维)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.skywork'), a('Skywork'), l('Skywork')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '爱分析榜第12，月活164万；路径为推测。',
  },
  {
    id: 'sensechat-raccoon', label: '商汤小浣熊', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.sensechat'), h('.raccoon'), a('SenseTime'), l('SenseTime')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '商汤旗下，爱分析榜第13；路径为推测。',
  },
  {
    id: 'minimax-code', label: 'MiniMax Code', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.minimax'), h('.minimax-code'), a('MiniMax'), l('MiniMax')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '爱分析榜第14、CNPP第7；路径为推测。',
  },
  {
    id: 'marvis', label: 'Marvis (腾讯)', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json'],
    roots: clean([h('.marvis'), a('Marvis'), l('Marvis'), a('Tencent', 'Marvis')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '腾讯旗下，爱分析榜第15；路径为推测。',
  },
  {
    id: 'autoclaw', label: 'AutoClaw (智谱)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.autoclaw'), a('AutoClaw'), l('AutoClaw')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '智谱旗下，爱分析榜第16、CNPP第8/买购网；路径为推测。',
  },
  {
    id: 'teleagent', label: 'TeleAgent (中国电信)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.teleagent'), a('TeleAgent'), l('TeleAgent')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '中国电信，爱分析榜第17；路径为推测。',
  },
  {
    id: 'lobsterai', label: '有道龙虾 LobsterAI', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.lobsterai'), a('LobsterAI'), l('LobsterAI'), a('Youdao')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '网易有道，爱分析榜第18、CNPP第9/买购网；路径为推测。',
  },
  {
    id: 'easyclaw', label: 'EasyClaw (猎豹)', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.easyclaw'), a('EasyClaw'), l('EasyClaw')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '猎豹移动，爱分析榜第20；路径为推测。',
  },
  {
    id: 'aipy', label: 'AiPy (知道创宇)', region: 'cn', status: 'probe',
    format: 'jsonl', mode: 'auto', exts: ['.jsonl', '.json', '.db'],
    roots: clean([h('.aipy'), a('AiPy'), l('AiPy')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '知道创宇，爱分析榜第21；路径为推测。',
  },
  {
    id: 'loomy', label: 'Loomy', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([h('.loomy'), a('Loomy'), l('Loomy')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: 'CNPP十大第10；路径为推测，字段未验证。',
  },
  {
    id: 'feishu-aily', label: '飞书 aily 工作助手', region: 'cn', status: 'probe',
    format: 'unknown', mode: 'snapshot', exts: ['.json', '.jsonl', '.db', '.log'],
    roots: clean([a('Feishu'), l('Feishu'), a('Lark'), h('.feishu')]),
    knownFields: [], dedupe: 'unknown', precision: 'unknown',
    note: '凤凰网2026 AI办公榜提及，云端任务为主，本地可能无 token 明细；路径为推测。',
  },
];

export const byId = (id) => SPECS.find((s) => s.id === id);
export const allExts = () => [...new Set(SPECS.flatMap((s) => s.exts))];
export const domesticSpecs = () => SPECS.filter((s) => s.region === 'cn');
