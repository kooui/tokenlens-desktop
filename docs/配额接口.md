# 各家 AI 工具的「余量」查询接口 · 调研笔记

> 最后更新 2026-12-02。本文件是这个项目为什么只支持 6 家的解释，也是加新厂商时的第一手材料。

## 一、结论先说

**不存在统一的额度接口。** 三类情况要分开处理：

1. **钱包余额**（按量付费）—— 大部分厂商公开了，拿推理用的 API Key 直接查。
2. **套餐用量**（订阅制）—— 少数厂商在客户端里用了内部接口，能查到「5 小时窗口已用 27%」这种。
3. **什么都没有** —— 大量国产 AI 办公工具属于这一类。

## 二、A 类：推理 Key 直接能查余额（官方文档公开）

| 服务商 | 端点 | 关键字段 | 单位 |
|---|---|---|---|
| DeepSeek | `GET api.deepseek.com/user/balance` | `is_available`、`balance_infos[]{currency,total_balance,granted_balance,topped_up_balance}` | CNY/USD（字符串） |
| Kimi 开放平台 | `GET api.moonshot.cn/v1/users/me/balance`（国际站 `.ai`） | `data{available_balance,voucher_balance,cash_balance}` | 元 / USD |
| 阶跃星辰 | `GET api.stepfun.com/v1/accounts` | `balance`；`total_cash_balance`/`total_voucher_balance` 是**累计数** | 元 / USD |
| OpenRouter | `GET openrouter.ai/api/v1/key` | `data{limit,limit_remaining,usage}`，`limit=null` 表示不限 | USD |
| 302.AI | `GET api.302.ai/dashboard/balance` | `data.balance`（Key 需开权限） | 未标注 |
| AIHubMix | `GET aihubmix.com/dashboard/billing/remain` | 剩余额度（文档未给字段名） | 未标注 |
| Novita | `GET api.novita.ai/openapi/v1/billing/balance/detail` | `availableBalance`、`cashBalance` | 1/10000 USD |
| PPIO 派欧云 | `GET api.ppio.com/openapi/v1/billing/balance/detail` | 同上 | 1/10000 元 |
| new-api 中转站 | `GET {base}/api/usage/token/` | `data{total_granted,total_used,total_available,unlimited_quota}` | quota ÷ `/api/status` 的 `quota_per_unit` |

**本项目接入了前 4 家**（都是官方文档白纸黑字写着的）。后几家要么字段没公开、要么需要特定权限，先不碰。

> ⚠️ SiliconFlow 已从本项目移除：`GET api.siliconflow.com/v1/user/info` 于 2026-12-02 实测返回 `410 {"code":20092,"message":"This endpoint is deprecated and is no longer available."}`。国内站此前更早就停了。

## 三、B 类：套餐用量（非公开或半公开）

| 服务商 | 凭证 | 端点 | 返回口径 | 出处 |
|---|---|---|---|---|
| **Claude Code** | OAuth access token | `GET api.anthropic.com/api/oauth/usage` | `five_hour.utilization`、`seven_day.utilization`（0-100 的已用百分比）、`resets_at`、`extra_usage` | 多个开源状态栏工具在用 |
| **智谱 GLM Coding Plan** | 推理 Key（`Authorization` **不加 Bearer**） | `GET open.bigmodel.cn/api/monitor/usage/quota/limit`（国际 `api.z.ai`） | `limits[]{type,unit,number,percentage,nextResetTime}` | 官方仓库 `zai-org/ZCode` |
| Kimi Coding Plan | Kimi Code 的 Key | `GET api.kimi.com/coding/v1/usages` | 周额度 + 5h 窗口剩余 | 官方 `kimi-cli` 源码 |
| MiniMax 套餐 | 套餐 Key | `GET {base}/v1/token_plan/remains` | `model_remains[]` 5h/周剩余% | 官方 `MiniMax CLI` 源码 |
| ChatGPT 订阅 | Codex OAuth | `GET chatgpt.com/backend-api/wham/usage` | `used_percent`、`reset_at` | `openai/codex` 源码 |
| 火山 Coding Plan | 火山 AK/SK | `GetCodingPlanUsage`(2024-01-01) | `QuotaUsage[]{Level,Percent,ResetTime}` | 官方 `ark-cli` |

**本项目接入了前 2 家。** 理由：Claude Code 和智谱是这类工具里最常用的两个订阅，而且它们的接口有大量真实使用记录（不是一个人逆向出来的孤例）。

其余几家需要额外的签名体系（火山 AK/SK、TC3 签名）或格式变动过，先不接——接手成本高于收益，而且写进来没法验证就是负债。

### 两个必须注意的坑

**1. 智谱用 HTTP 200 装错误码。** 没开通套餐或 Key 无效时，它回的是：

```
HTTP/1.1 200 OK
{"code":401,"msg":"令牌已过期或验证不正确","success":false}
```

只看 `res.ok` 会当成成功。解析层必须检查 `code`。

**2. Claude 的 `anthropic-beta` 头是硬要求。** 缺了直接 401：

```
Authorization: Bearer <accessToken>
anthropic-beta: oauth-2025-04-20
```

这个 beta 值会随客户端版本变化。失效时的排查办法：在 Claude Code 的二进制里 `strings | grep 'CN="oauth-'` 找新值。

## 四、C 类：查不到

| 服务商 | 情况 |
|---|---|
| **WorkBuddy** | 无对外接口。本机 `~/.workbuddy/**/*.json` 里只有模型配置与 MCP 设置，没有套餐/额度信息 |
| **豆包 / 豆包工作** | 无对外接口。本地是 LevelDB + V8 序列化，1.7GB 数据里没有明文 token 字段 |
| **Qoder / QoderWork CN** | 本地 `~/.qoderworkcn` 有四类字段结构，但实测 57 条值全为 0；额度接口未知 |
| **TRAE / 通义灵码 / NanoWork** | 无公开接口，本地日志无 token 明细 |
| Gemini | 官方原文写明余额与用量只在 AI Studio 看 |
| 讯飞星火 / Groq / Together / Mistral（非企业） | 没有余额接口 |

这一类**只能用本地推算（L0）**：你填套餐额度，应用拿本地实测用量去减。这也是为什么 L0 不是一个「降级方案」，而是主力方案。

## 五、验证方法

想自己复核某一家的接口，用无效 Key 打一次就够了——能区分「端点不存在」和「凭据不对」：

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Authorization: Bearer sk-invalid-probe-key" \
  https://api.deepseek.com/user/balance
# 401 → 端点活着，只是 Key 不对
# 404 → 端点没了 / 路径变了
# 410 → 端点被官方废弃
```

本项目 2026-12-02 的实测记录写在 `src/quota/providers.mjs` 的 `MEASURED` 里，界面上会原样显示。

## 六、更新这份笔记的规矩

1. 只写**自己打过一次**的接口，或者能指到官方文档 / 官方源码的。
2. 标清证据等级：官方文档 > 官方代码 > 社区实测 > 逆向推断。
3. 端点挂了就删或标注废弃，**不要留着装支持**。
4. 没有有效账号时，明确写「成功响应的字段未验证」。
