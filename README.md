# TokenLens Desktop

**本机 AI 工具的 Token 用量与订阅余量看板。零依赖、零上传、只看本地日志。**

A local-first dashboard for AI coding tool usage and subscription quota. No npm dependencies, no telemetry, no data leaves your machine unless you explicitly click one button.

![总览](docs/screenshots/dark-overview.png)

---

## 它解决什么问题

你用 WorkBuddy、Claude Code、ZCode、Cursor、豆包、Qoder……每天都在这几个工具之间来回切。月底想搞清楚三件事，谁都答不上来：

1. **这个月到底烧了多少 token？** —— 分散在六个工具的本地日志里，格式各不相同。
2. **钱花在哪个模型上？** —— 有的工具记了四类 token，有的只有一个总数。
3. **套餐还剩多少？** —— 这个最要命，因为它通常**根本没有对外接口**。

前两件事是「把日志读懂」，第三件事是「跟厂商要数据」。TokenLens Desktop 两件都做，但把它们的可信度分得很清楚。

## 余量检测：怎么绕开「没有统一 API」这个死结

先说结论：**不存在统一的「AI 工具剩余额度」API。** 硬凑一个统一接口只会得到一个骗人的数字。

现实是三种完全不同的情况：

| 情况 | 例子 | 能拿到什么 |
|---|---|---|
| 钱包余额，官方公开接口 | DeepSeek、Kimi、阶跃、OpenRouter | 还剩多少钱 |
| 套餐用量，客户端内部接口 | Claude Code（5h/周窗口）、智谱 GLM Coding Plan | 已用百分比 |
| 压根没有接口 | WorkBuddy、豆包、Qoder、TRAE | 什么都拿不到 |

所以这个应用不假装统一，而是分三层，**界面上永远分开显示**：

```
L0 本地推算   你填套餐额度 → 用本地实测用量去减      不需要凭据 · 不联网 · 任何工具都能用
L1 余额接口   官方公开的 balance 接口               你自己的 API Key · 一次 GET
L2 套餐用量   官方客户端同款的 quota 接口           订阅凭据 · 一次 GET
```

### 为什么 L0 是地基，而不是退路

因为**大多数国产工具根本没有额度接口**。WorkBuddy 没有，豆包没有，Qoder 没有，TRAE 没有。想给它们看余量，只有一条路：你自己告诉应用「我这个套餐是 2000 万 token / 月」，应用拿本地实测的用量去减。

这条路的好处是它**对任何工具都成立**，而且不联网、不要凭据。代价是它依赖你填的那个数字准不准——所以界面会同时显示「日均消耗」和「按当前速度还能用多久」，让你自己判断这个进度条可不可信。

单位也是可选的三选一，因为不同套餐的额度单位根本不一样：

- `Token` —— 官方额度按 token 算（Claude、智谱）
- `调用次数` —— 官方额度按「条数 / 消息数」算（不少国内套餐是这样）
- `估算花费` —— 官方额度按钱算（按量付费）

### 用一次官方查询，校准本地额度

L2 探到「5 小时窗口已用 27%」，而本地这 5 小时记了 540 万 token —— 那你这档套餐的等效额度就是 `540万 ÷ 27% ≈ 2000万`。

点一下「用这次结果校准本地额度」，应用就把这个反推值存下来。之后即使不联网、不再调接口，L0 的推算也有了绝对刻度。**这是三层之间唯一被允许的数据流动，而且是用户手动触发的。**

低于 3% 时会拒绝校准——除出来的数字会被误差放大成噪音。

### 官方接口覆盖情况（2026-12-02 实测）

用**无效凭据**逐家真实请求了一次，确认「端点存在 + 鉴权路径正确 + 错误可解析」：

| 厂商 | 端点 | 实测 | 证据等级 |
|---|---|---|---|
| Claude Code | `api.anthropic.com/api/oauth/usage` | 403 forbidden | 社区实测（非公开接口） |
| 智谱 GLM Coding Plan | `open.bigmodel.cn/api/monitor/usage/quota/limit` | 200 + `{"code":401}` | 官方代码（ZCode 仓库） |
| DeepSeek | `api.deepseek.com/user/balance` | 401 auth fails | 官方文档 |
| Kimi / Moonshot | `api.moonshot.cn/v1/users/me/balance` | 401 invalid auth | 官方文档 |
| 阶跃星辰 | `api.stepfun.com/v1/accounts` | 401 invalid key | 官方文档 |
| OpenRouter | `openrouter.ai/api/v1/key` | 401 invalid key | 官方文档 |

**「实测」到什么程度，要说清楚**：验证的是端点可达与鉴权路径，**没有**验证成功响应的字段（本机没有这些账号）。所以界面上每张卡都标着「仅验鉴权」，而不是「已支持」。

> 为什么删掉了 SiliconFlow？因为它返回 `410 {"code":20092,"message":"This endpoint is deprecated"}`。查不到数据的接口留在表里只会误导人，直接删掉比留个空壳诚实。

## 快速开始

```bash
git clone https://github.com/USERNAME/tokenlens-desktop.git
cd tokenlens-desktop
node app.mjs
```

就这样。**没有 `npm install`**——这个项目一个依赖都没有，用的全是 Node 内置模块。

浏览器会以一个独立的应用窗口打开（Edge / Chrome / Chromium 的 `--app` 模式，没有地址栏和标签栏）。找不到 Chromium 系浏览器就退到默认浏览器，功能一样。

```
Node ≥ 18.17   基础功能
Node ≥ 22.5    额外支持 node:sqlite（ZCode 这类 SQLite 源）
```

常用参数：

```bash
node app.mjs --no-open        # 只起服务
node app.mjs --port 7400      # 换端口
node app.mjs --no-collect     # 跳过启动采集，只看已有数据
node app.mjs --help
```

## 功能

**总览 / 趋势 / 工具与模型**
四类 token 分开统计（输入 / 输出 / 缓存读 / 缓存写），按 UTC 日历日归档，按消息 ID 去重。曲线、GitHub 式热力图（列=周、行=星期，按真实星期对齐）、环形占比图、多模型多曲线对比，全部本地绘 SVG。

**余量**
L0 额度卡片（进度条 + 日均 + 燃尽预测 + 三档状态）、L1/L2 官方查询、校准。没配额度的工具会列出来，点一下就补上。

**设置**
联网总闸（默认关）+ 逐家授权、密钥管理、36 个数据源的登记清单、运行环境。

## 隐私与安全

这类工具必须回答一个问题：**凭什么让我把 API Key 交给它？**

| 措施 | 做法 |
|---|---|
| 监听范围 | 只绑 `127.0.0.1`，局域网访问不到 |
| 跨站防护 | 拒绝 `Sec-Fetch-Site: cross-site`；`Origin` 必须等于本站；一切写操作要求 `X-TokenLens: 1` + JSON（触发预检，跨站发不出来） |
| 出站默认关 | 装完不点「允许联网」，一个字节都不会发出去。开了还要逐家勾选 |
| 出站白名单 | 只允许登记表里写死的 host，且必须 https。不做「用户填任意 URL」的通用探测——那等于给本机开一个 SSRF 口子 |
| 不跟随跳转 | `redirect: 'error'`，防止上游把人带到别的域 |
| 密钥存放 | `~/.tokenlens-desktop/secrets.json`，权限 `0600`，接口只回末四位，**永不回传明文** |
| 密钥去向 | 只发给你自己那家厂商的官方域名。不经过任何中转 |
| 日志 | 不打印任何请求头。错误消息里的密钥会被替换成 `«已隐藏»` |
| 页面 | CSP `default-src 'self'`，无外链字体 / CDN / 统计脚本，图表全部本地 SVG |

`X-TokenLens` 这个头不是装饰：跨站 `fetch` 带自定义头会触发 CORS 预检，而本服务不响应 `OPTIONS`，所以恶意页面连请求都发不出来。

**不读什么**：只读日志里的 token 计数字段，不读对话正文、不读项目名、不读文件内容。事件库里只有日期、工具、模型、四类 token 数、请求数。

## 数据从哪来

`src/core/registry.mjs` 里登记了 **36 个** AI 工具的数据源（路径 / 格式 / 已知字段 / 去重键），其中 `status: 'ready'` 的才真正参与采集，其余是 `probe`——只登记、不采、不猜。

已实现解析器：

| 工具 | 来源 | 口径 |
|---|---|---|
| WorkBuddy | `~/.workbuddy/projects/**` 的逐请求 `message.usage` | `input_tokens` **含**缓存读，需做 `input − cache_read` 减法 |
| Claude Code | `~/.claude/projects/**/*.jsonl` | `input_tokens` 不含缓存读，按 `message.id` 去重 |
| ZCode (GLM) | `~/.zcode/cli/db/**` 的 `model_usage` 表（只读） | 按 `logical_request_id` 去重，只取 `status='completed'` |

> 缓存读那个减法不是洁癖。`input_tokens` 已经包含 `cache_read_input_tokens` 时，再加一次会让总量虚高近一倍——这是同类项目口径对不上的最常见原因。本项目在本机 57310 / 57310 条记录上验证了 `input + output == total`。

没有精确字段的工具（豆包、Qoder、TRAE…）**不估算、不推测**，老老实实留在 `probe` 里等验证。

## 已验证 / 未验证

写清楚这个，比写一堆功能列表有用。

**已验证**
- 采集与聚合：本机 7.7 亿 token / 3.9 万请求跑通
- 本地额度推算：窗口切分、减法、百分比、燃尽预测、校准（`tests/smoke.mjs` 覆盖 43 项断言）
- 安全边界：白名单、https、跨站拦截、密钥脱敏、`0600` 权限
- 六个官方端点的可达性与鉴权路径（用无效凭据实测，见上表）
- 出站链路端到端：假 Key 打 DeepSeek 拿到真实 401，错误解析正常

**未验证**
- 六个接口的**成功响应**字段——需要有效账号才能验
- Windows 以外的窗口启动（macOS / Linux 走 `open` / `xdg-open` 分支，逻辑写了但没在真机跑过）
- 除 WorkBuddy / Claude Code / ZCode 之外的 33 个数据源

不确定的地方宁可标出来，也不假装支持。

```bash
npm run check     # 离线自检，全程不联网
```

## 加一家新厂商

只需在 `src/quota/providers.mjs` 加一条：

```js
{
  id: 'someone',
  label: '某某云',
  kind: 'balance',                  // balance（余额）| plan（套餐用量）
  tier: 'official',                 // 证据从哪来：official | official-repo | community
  toolIds: [],                      // 关联到已采集的工具，用于校准
  credential: { label: 'API Key', hint: '...', env: ['SOME_KEY'] },
  request: {
    method: 'GET',
    url: 'https://api.someone.com/v1/balance',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
  },
  parse(j) { /* 返回 { windows, balances, extra }，认不出就 throw */ },
  source: 'https://docs.someone.com/balance',
  note: '一句话说明口径',
  tested: 'none',                   // 'auth' 表示用无效凭据验过鉴权路径
}
```

白名单会自动包含它的 host。**不要**为了「支持任意 URL」去改 `ALLOWED_HOSTS` 的逻辑。

## 与其他工具的关系

- 这个仓库是**独立应用**，不依赖任何 Skill / 插件。
- 它和 [TokenLens Skill](../) 共用同一个事件库 `~/.tokenlens`，先跑过哪个都行，靠 `dedupe_key` 去重，不会互相重复计数。
- 牌价在 `references/pricing.json`，币种随文件里的 `_currency`。查不到单价的模型只报 token 数、标「暂无定价」，**不硬算钱**。

## 目录结构

```
app.mjs                 入口：起服务 + 开窗口
src/
  server.mjs            本地 HTTP 服务（路由 + 跨站闸门 + CSP）
  store.mjs             配置与凭据（config.json / secrets.json 分离）
  launch.mjs            跨平台「应用窗口」启动
  core/                 采集内核（与 Skill 同源）
    registry.mjs        36 个数据源登记表
    adapters.mjs        各工具的解析器
    collect.mjs         增量采集（tail / snapshot / sqlite）
    aggregate.mjs       聚合成 (date, tool, model) 行
    pricing.mjs  schema.mjs  sqlite.mjs
  quota/
    providers.mjs       余量接口登记表（含证据等级与实测记录）
    http.mjs            唯一出站通道（白名单 / 超时 / 脱敏）
    local.mjs           L0 本地推算 + 校准
    index.mjs           编排
web/                    前端（原生 JS，无框架无构建）
references/pricing.json 牌价
tests/smoke.mjs         离线自检
docs/配额接口.md         各家额度接口调研笔记
```

## 常见问题

**为什么要开浏览器窗口，不打包成 Electron？**
Electron 要 120MB+ 和一套构建链。用系统已有的 Chromium `--app` 模式，装完就有窗口，仓库只有几百 KB。

**Claude Code 的令牌过期了怎么办？**
回 Claude Code 里跑任意一条命令即可刷新。本应用**故意不替你刷新**——refresh 会轮换令牌，弄坏了你的登录态更麻烦。

**为什么 Claude 的接口老 429？**
那个端点限流很严。应用不会自动重试，等几分钟再点。

**多个工具的额度能合并吗？**
不能。不同套餐的额度单位、结算方式、时间窗口都不同，加在一起是没有意义的数字。所以每张卡都是独立的。

**数据会不会被读走？**
读走的前提是发出去。出站默认关、白名单写死、只发给你自己那家厂商。你可以断网用 L0。

## License

MIT
