# TokenLens Desktop

[![check](https://github.com/kooui/tokenlens-desktop/actions/workflows/check.yml/badge.svg)](https://github.com/kooui/tokenlens-desktop/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/kooui/tokenlens-desktop)](https://github.com/kooui/tokenlens-desktop/releases/latest)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) | **简体中文**

**一个悬浮在桌面上的 Token 用量挂件。** 常驻屏幕角落，一眼看到今天烧了多少、套餐还剩多少。零上传，只读本机日志。

An always-on-top desktop widget for AI tool token usage and subscription quota. Local-first, no telemetry.

<p align="center">
  <img src="docs/widget-compact.png" width="290" alt="紧凑态" />
  <img src="docs/widget-expanded.png" width="290" alt="展开态" />
</p>

<p align="center">
  <sub>贴边卡片：紧凑态（常驻屏幕角落）｜ 展开态（多档额度一览）</sub>
</p>

<p align="center">
  <img src="docs/widget-bar.png" width="700" alt="顶部状态栏形态" />
</p>

<p align="center">
  <sub>顶部状态栏形态：横向一条，贴屏幕顶边居中，不占窗口空间</sub>
</p>

---

## 三种形态

| 形态 | 长什么样 | 什么时候用 |
|---|---|---|
| **贴边卡片 · 紧凑** | 324×285 的竖卡片 | 默认。角落一放，数字都在 |
| **贴边卡片 · 展开** | 324×360，多出近 5 小时与其余额度 | 想多看两档额度时 |
| **顶部状态栏** | 横向一条（约 550×36），贴屏幕顶边居中 | 不想占角落，但想一直看得见 |

卡片上的按钮、托盘菜单的「形态」、双击操作都能切换。**状态栏的宽度由内容决定**——工具多一个、金额多一位，条子自己会长，不用手动调。

---

## 为什么是挂件，不是又一个 dashboard

网页看板的问题不是不好看，是**你不会打开它**。用量和余量是「瞟一眼」的需求，需要你切窗口、找标签页的数字，等于没有。

所以这个项目的形态是：一块半透明无边框的卡片，钉在屏幕角落，永远浮在所有窗口之上。想细看时双击展开或打开完整看板，不想看了 `Ctrl+Shift+L` 收起，收进托盘不占地方。

- **拖动** —— 按住顶栏（状态栏按整条）随意拖，位置自动记住；拖到离屏幕边缘 12px 内自动吸附
- **置顶** —— 浮在浏览器、IDE、全屏应用之上，不打断你
- **半透明** —— 托盘菜单里 5 档可调（100% / 92% / 82% / 70% / 55%）
- **托盘常驻** —— 左键单击显示/隐藏，右键出菜单（形态、贴角、透明度、开机自启、刷新、退出）
- **全局快捷键** —— `Ctrl+Shift+L`（macOS `Cmd+Shift+L`）随时收放
- **双击** —— 状态栏双击回卡片；卡片双击顶栏开完整看板，双击别处展开/收起
- **尺寸自适应** —— 窗口尺寸由内容决定（卡片量高度、状态栏量宽度），改字体或系统缩放都不会截断
- **多显示器** —— 贴角和吸附都落在挂件当前所在的那块屏，不会跳回主屏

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

因为**大多数国产工具根本没有额度接口**。WorkBuddy 没有，豆包没有，Qoder 没有，TRAE 没有。想给它们看余量，只有一条路：你自己告诉应用「我这个套餐是 20 亿 token / 月」，应用拿本地实测的用量去减。

这条路的好处是它**对任何工具都成立**，而且不联网、不要凭据。代价是它依赖你填的那个数字准不准——所以挂件会同时显示「还剩多少」和「按当前速度还能用多久」，让你自己判断这个环可不可信。

单位也是可选的三选一，因为不同套餐的额度单位根本不一样：

- `Token` —— 官方额度按 token 算（Claude、智谱）
- `调用次数` —— 官方额度按「条数 / 消息数」算（不少国内套餐是这样）
- `估算花费` —— 官方额度按钱算（按量付费）

### 挂件上显示哪一档？

同时配了多档额度时，环里显示**最该被看见**的那一档：

```
已超  >  接近上限  >  正常
      同级里挑最先耗尽的
```

其余几档在展开态里列出。刻意**不把多档合并成一个总进度**——不同套餐的单位、结算方式、时间窗口都不同，加起来是个没有意义的数字。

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

> 智谱的接口返回 HTTP 200 但 body 是 `{"code":401}`——只看 `res.ok` 会误判成成功。解析层必须查 `code`。
>
> 为什么删掉了 SiliconFlow？因为它返回 `410 {"code":20092,"message":"This endpoint is deprecated"}`。查不到数据的接口留在表里只会误导人，直接删掉比留个空壳诚实。

## 快速开始

**只想用，不想编译？** [**下载最新免安装包**](https://github.com/kooui/tokenlens-desktop/releases/latest)
—— 单个 105 MB 的 `.exe`，不用安装、**不需要装 Node**。Windows 11 x64；未签名，SmartScreen 会拦一次
（「更多信息」→「仍要运行」）。

从源码运行：

```bash
git clone https://github.com/kooui/tokenlens-desktop.git
cd tokenlens-desktop
npm install     # 只装 Electron 一个依赖
npm start
```

挂件会出现在屏幕右上角，托盘里多一个图标。

```
Node ≥ 18.17   基础功能
Node ≥ 22.5    额外支持 node:sqlite（ZCode 这类 SQLite 源）
```

**不想装 Electron？** 采集内核本身零依赖，可以只跑本地服务 + 浏览器：

```bash
node app.mjs              # 起服务并用系统浏览器打开完整看板
node app.mjs --port 7400
node app.mjs --no-collect # 跳过启动采集，只看已有数据
```

## 打安装包

```bash
npm run dist    # → dist/TokenLens-0.2.0-portable.exe（105 MB，单文件免安装）
npm run pack    # 只解包不压缩，方便调试
```

图标不是外链图片，是 `tools/make-icons.mjs` 用 zlib 手写 PNG 编码画出来的（`npm run icons` 可重新生成）。为了一个图标引入 sharp 之类的原生模块不划算。

> 产物体积基本由 Electron 决定：portable 105 MB，解开后约 357 MB（Chromium + V8 占绝大部分），**你自己写的代码只有 260 KB**。介意体积的话用 `node app.mjs` 的浏览器模式，仓库本身几百 KB。

## 隐私与安全

这类工具必须回答一个问题：**凭什么让我把 API Key 交给它？**

| 措施 | 做法 |
|---|---|
| 监听范围 | 只绑 `127.0.0.1`，局域网访问不到 |
| 跨站防护 | 拒绝 `Sec-Fetch-Site: cross-site`；`Origin` 必须等于本站；一切写操作要求 `X-TokenLens: 1` + JSON（触发预检，跨站发不出来） |
| 窗口权限 | 挂件渲染进程 `sandbox: true` + `contextIsolation: true` + 无 node 集成，preload 只暴露 4 个方法；禁止开新窗口、禁止导航到外部站点 |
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

> **缓存读那个减法不是洁癖。** `input_tokens` 已经包含 `cache_read_input_tokens` 时，再加一次会让总量虚高近一倍——这是同类项目口径对不上的最常见原因。本项目在本机 57310 / 57310 条记录上验证了 `input + output == total`。

没有精确字段的工具（豆包、Qoder、TRAE…）**不估算、不推测**，老老实实留在 `probe` 里等验证。

**归日口径是本地时区。** 早先版本用 UTC 日，结果本地 00:00-08:00 之间「今日」显示的是昨天的账——对一个给人看的工具来说这个偏移毫无意义。现在聚合层用事件的 `ts` 现算本地日，历史数据不需要重采也会自动跟随。

## 已验证 / 未验证

写清楚这个，比写一堆功能列表有用。

**已验证**
- 采集与聚合：本机 78 亿 token / 3.9 万请求跑通
- 挂件三种形态：卡片紧凑 324×285、卡片展开 324×360、顶部状态栏 551×36；
  尺寸由渲染层量完上报、窗口精确跟随，状态栏自动水平居中贴顶
- 形态切换与记忆：切到状态栏再切回卡片，位置回到原来的角落（不是重置到右上角）
- 本地额度推算：窗口切分、减法、百分比、燃尽预测、焦点优先级、校准
- 安全边界：白名单、https、跨站拦截、密钥脱敏、`0600` 权限
- 六个官方端点的可达性与鉴权路径（用无效凭据实测，见上表）
- 出站链路端到端：假 Key 打 DeepSeek 拿到真实 401，错误解析正常
- `tests/smoke.mjs` 覆盖 **62 项**离线断言，全通过

**未验证**
- 六个接口的**成功响应**字段——需要有效账号才能验
- macOS / Linux 上的窗口行为（代码里没有平台分支，但只在 Windows 11 真机跑过）
- 除 WorkBuddy / Claude Code / ZCode 之外的 33 个数据源
- 打包出来的 portable exe 在**没有 Node 的机器**上的表现

不确定的地方宁可标出来，也不假装支持。

```bash
npm run check     # 离线自检，全程不联网
```

## 常见问题

**`npm start` 之后没有窗口，进程还退出了？**

先看环境里有没有 `ELECTRON_RUN_AS_NODE=1`。这个变量会让 electron.exe 退化成纯 Node 运行，完全不创建 GUI，报错还是 `Cannot read properties of undefined (reading 'whenReady')` 这种看不懂的。它通常由外层 Electron 应用（VS Code、某些 IDE 的集成终端、AI 工具的工作区终端）注入。

```bash
# Windows PowerShell
$env:ELECTRON_RUN_AS_NODE = ""
# bash / zsh
unset ELECTRON_RUN_AS_NODE
```

**挂件跑到屏幕外了 / 找不到了？**

托盘图标右键 →「贴到屏幕角落」，四个角随便挑。

**顶部状态栏挡住窗口标题栏了？**

它本来就是置顶的，挡住是特性不是 bug。不想挡就点它最右边的「切回卡片」按钮换成贴边卡片，或者 `Ctrl+Shift+L` 收进托盘。嫌碍眼也可以把不透明度降到 55%，压到能看见数字但不抢视线的程度。

**为什么不用 Tauri？体积能小到 5MB**

可以，但要装 Rust 工具链，`git clone` 完不能直接跑。这里的取舍是：**clone 就能跑**比省 100MB 更重要，而且 Electron 的透明窗口 + 置顶 + 托盘在三个平台上行为一致，Tauri 的透明窗口各平台差异要大得多。

**Claude Code 的令牌过期了怎么办？**

回 Claude Code 里跑任意一条命令即可刷新。本应用**故意不替你刷新**——refresh 会轮换令牌，弄坏了你的登录态更麻烦。

**为什么 Claude 的接口老 429？**

那个端点限流很严。应用不会自动重试，等几分钟再点。

**多个工具的额度能合并吗？**

不能。不同套餐的额度单位、结算方式、时间窗口都不同，加在一起是没有意义的数字。所以每张卡都是独立的。

**挂件会不会很吃内存？**

本机实测四个进程合计约 450MB（主进程 240 + 渲染 100 + GPU 80 + utility 30），这是 Electron 的基线，跟挂件里画了什么关系不大。采集每 10 分钟一次，挂件每 30 秒拉一次几 KB 的摘要。觉得占资源就 `Ctrl+Shift+L` 收起——窗口隐藏后渲染进程会被系统降频。

**数据会不会被读走？**

读走的前提是发出去。出站默认关、白名单写死、只发给你自己那家厂商。你可以断网用 L0。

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

## 目录结构

```
electron/
  main.cjs              主进程：挂件窗口 / 托盘 / 全局快捷键 / IPC
  preload.cjs           contextBridge 暴露 4 个方法，仅此而已
src/
  server.mjs            本地 HTTP 服务（路由 + 跨站闸门 + CSP）
  widget.mjs            挂件摘要（今日 / 速率曲线 / 焦点额度）
  store.mjs             配置与凭据（config.json / secrets.json 分离）
  launch.mjs            无 Electron 时的浏览器启动
  core/                 采集内核（与 Skill 同源，零依赖）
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
web/
  index.html app.js app.css        完整看板
  widget.html widget.js widget.css 悬浮挂件
assets/                 图标（由 tools/make-icons.mjs 生成）
tools/
  make-icons.mjs        手写 PNG 编码画图标
  shot.cjs              挂件截图（开发用）
references/pricing.json 牌价
tests/smoke.mjs         离线自检
docs/quota-endpoints.zh-CN.md  各家额度接口调研笔记（中文）
```

**入口为什么是 `main.cjs` 而不是 `.mjs`？** Electron 的 API 是 CJS 内置模块，在 ESM 入口里 `import 'electron'` 或 `createRequire()('electron')` 拿到的都是 npm 包导出的**字符串**（electron.exe 的路径），完全拿不到 `app` / `BrowserWindow`。已实测，所以入口固定 CJS，业务模块保持 ESM 用 `await import()` 加载。

## 与其他工具的关系

- 这个仓库是**独立应用**，不依赖任何 Skill / 插件。
- 它和 TokenLens Skill 共用同一个事件库 `~/.tokenlens`，先跑过哪个都行，靠 `dedupe_key` 去重，不会互相重复计数。
- 牌价在 `references/pricing.json`，币种随文件里的 `_currency`。查不到单价的模型只报 token 数、标「暂无定价」，**不硬算钱**。

## License

MIT
