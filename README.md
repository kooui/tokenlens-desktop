# TokenLens Desktop

[![check](https://github.com/kooui/tokenlens-desktop/actions/workflows/check.yml/badge.svg)](https://github.com/kooui/tokenlens-desktop/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/kooui/tokenlens-desktop)](https://github.com/kooui/tokenlens-desktop/releases/latest)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![platform: Windows](https://img.shields.io/badge/platform-Windows%2011-0078d6.svg)](#verified--not-verified)

**A token-usage widget that lives on your desktop.** Always-on-top, always visible, one glance away.
It reads your local AI coding tool logs and tells you what you burned today — and how much of your
subscription is left. Nothing leaves your machine.

English | [简体中文](README.zh-CN.md)

<p align="center">
  <img src="docs/widget-compact.png" width="290" alt="Compact card" />
  <img src="docs/widget-expanded.png" width="290" alt="Expanded card" />
</p>

<p align="center">
  <sub>Corner card: compact (default) ｜ expanded (with all quota tiers)</sub>
</p>

<p align="center">
  <img src="docs/widget-bar.png" width="700" alt="Top bar form" />
</p>

<p align="center">
  <sub>Top bar form: one horizontal strip, pinned to the top edge, centered</sub>
</p>

---

## The problem

You switch between WorkBuddy, Claude Code, ZCode, Cursor, Doubao and Qoder all day. At the end of the
month nobody can answer three questions:

1. **How many tokens did I actually burn?** — scattered across six tools' local logs, each in a different format.
2. **Which model is eating the money?** — some tools log four token classes, some log one total.
3. **How much of my plan is left?** — the worst one, because there is usually **no public API at all**.

The first two are "parse the logs". The third is "ask the vendor for data". TokenLens does both,
but keeps their reliability clearly separated.

## Why a widget, not another dashboard

The problem with a web dashboard isn't that it looks bad — it's that **you never open it**.
Usage and quota are "glance" needs. Anything that requires switching windows and finding a tab
is as good as not existing.

So the form is: a semi-transparent, frameless card pinned to a screen corner, floating above every
window. Double-click when you want details, `Ctrl+Shift+L` to get it out of the way.

## Three forms

| Form | Size | When |
|---|---|---|
| **Corner card · compact** | 324×285 | Default. The numbers you need, nothing more |
| **Corner card · expanded** | 324×360 | Adds last 5 hours and the remaining quota tiers |
| **Top bar** | ~551×36, centered on the top edge | You don't want to give up a corner but still want it visible |

Switch with the button on the widget, the tray menu's **Form** submenu, or by double-clicking.
The top bar **sizes itself to its content** — one more tool or one more digit and the strip grows.

Other behaviour:

- **Drag** — grab the header (or the whole bar); position is remembered; snaps within 12px of a screen edge
- **Always on top** — floats above browsers, IDEs, and full-screen apps
- **Opacity** — five steps in the tray menu (100% / 92% / 82% / 70% / 55%)
- **Tray resident** — left click toggles, right click opens the menu
- **Global hotkey** — `Ctrl+Shift+L` (`Cmd+Shift+L` on macOS)
- **Multi-monitor aware** — snapping and placement use the display the widget is currently on
- **Content-driven size** — the window measures the rendered content and follows it, so font scaling
  and DPI changes never truncate anything

## Quota detection: working around the "no unified API" dead end

Short version: **there is no unified "remaining AI quota" API.** Faking one only produces a lying number.

Reality has three different cases:

| Case | Examples | What you can get |
|---|---|---|
| Wallet balance, public endpoint | DeepSeek, Kimi, StepFun, OpenRouter | How much money is left |
| Plan usage, client-internal endpoint | Claude Code (5h / weekly windows), Zhipu GLM Coding Plan | Used percentage |
| No endpoint at all | WorkBuddy, Doubao, Qoder, TRAE | Nothing |

So the app does not pretend to unify them. It has three layers and **never merges them in the UI**:

```
L0  Local estimate    you enter the plan size → subtract measured local usage
                      no credentials · no network · works for ANY tool
L1  Balance endpoint  official public balance API
                      your own API key · one GET
L2  Plan usage        same quota endpoint the official client uses
                      subscription credential · one GET
```

### Why L0 is the foundation, not a fallback

Because **most Chinese AI tools have no quota endpoint at all.** WorkBuddy has none, Doubao has none,
Qoder has none, TRAE has none. The only way to show remaining quota for them is: you tell the app
"my plan is 2B tokens per month" and it subtracts measured usage.

The upside is that this works for *any* tool, offline, with no credentials. The cost is that it
depends on the number you typed. That's why the widget always shows both "how much is left" and
"how long it will last at the current burn rate" — so you can judge the ring yourself.

Units are selectable because plans measure different things: `tokens`, `requests`, or `estimated cost`.

### Which tier does the ring show?

With multiple plans configured, the ring shows the one that **deserves attention first**:

```
over budget  >  near limit  >  normal
                (ties broken by whichever runs out sooner)
```

The rest are listed in the expanded card. Tiers are deliberately **never merged into one total** —
different plans have different units, billing, and time windows, so a sum would be meaningless.

### Calibrating the local estimate with one real query

If L2 says "5-hour window is 27% used", and local logs show 5.4M tokens in those 5 hours, then your
effective plan size is `5.4M ÷ 27% ≈ 20M`. One click stores that implied limit, and L0 now has an
absolute scale even offline. **This is the only data flow between layers, and it is always user-triggered.**

Calibration is refused below 3% used — dividing by a tiny percentage amplifies noise into nonsense.

### Quota endpoints tested (2026-12-02)

Each was called once with an **invalid credential** to confirm "endpoint exists + auth path correct + error is parseable":

| Provider | Endpoint | Result | Evidence |
|---|---|---|---|
| Claude Code | `api.anthropic.com/api/oauth/usage` | 403 forbidden | community-verified, unofficial |
| Zhipu GLM Coding Plan | `open.bigmodel.cn/api/monitor/usage/quota/limit` | 200 with `{"code":401}` | official source (ZCode repo) |
| DeepSeek | `api.deepseek.com/user/balance` | 401 auth fails | official docs |
| Kimi / Moonshot | `api.moonshot.cn/v1/users/me/balance` | 401 invalid auth | official docs |
| StepFun | `api.stepfun.com/v1/accounts` | 401 invalid key | official docs |
| OpenRouter | `openrouter.ai/api/v1/key` | 401 invalid key | official docs |

**Be precise about what "tested" means here**: the endpoint and the auth path were verified, **not** the
success-response shape (the author has no accounts there). Each card in the UI says "auth only",
not "supported".

> Zhipu returns HTTP 200 with `{"code":401}` in the body. Checking only `res.ok` would treat that as
> success, so the parser has to inspect `code`.

> SiliconFlow was removed from the registry entirely: `GET /v1/user/info` returns
> `410 {"code":20092,"message":"This endpoint is deprecated"}`. Keeping a dead endpoint in the table
> only misleads people.

## Quick start

**Just want the app?** [**Download the latest portable build**](https://github.com/kooui/tokenlens-desktop/releases/latest)
— one 105 MB `.exe`, no installer, **no Node required**. Windows 11 x64; unsigned, so SmartScreen
warns once (*More info* → *Run anyway*).

From source:

```bash
git clone https://github.com/kooui/tokenlens-desktop.git
cd tokenlens-desktop
npm install     # Electron is the only dependency
npm start
```

The widget appears in the top-right corner, and an icon shows up in the tray.

```
Node ≥ 18.17   base features
Node ≥ 22.5    adds node:sqlite (for SQLite-backed sources like ZCode)
```

**Don't want Electron?** The collection core has zero dependencies and can run as a local service:

```bash
node app.mjs               # start the service and open the full dashboard in your browser
node app.mjs --port 7400
node app.mjs --no-collect  # skip startup collection, use existing data
```

## Packaging

```bash
npm run dist    # → dist/TokenLens-0.2.0-portable.exe (105 MB, single file, no install)
npm run pack    # unpacked directory, easier for debugging
```

Icons are not image assets — `tools/make-icons.mjs` writes PNG bytes by hand with `zlib`
(`npm run icons` regenerates them). Pulling `sharp` (tens of MB of native module) in for one icon
is not worth it.

> Size is basically all Electron: 105 MB packed, ~357 MB unpacked, while **the code you write is 260 KB**.
> If you care about size, use the `node app.mjs` browser mode — the repository itself is a few hundred KB.

## Privacy & security

A tool like this has to answer one question: **why should I hand it my API key?**

| Control | How |
|---|---|
| Listen scope | Binds `127.0.0.1` only — unreachable from the LAN |
| Cross-site guard | Rejects `Sec-Fetch-Site: cross-site`; `Origin` must equal this origin; every write needs `X-TokenLens: 1` + JSON (forces a CORS preflight a malicious page cannot send) |
| Renderer sandbox | `sandbox: true` + `contextIsolation: true` + no node integration; preload exposes 4 methods; new windows and external navigation blocked |
| Outbound off by default | Nothing is sent until you enable it, and then each provider must be authorized individually |
| Outbound allowlist | Only hard-coded hosts from the registry, https only. No "user supplies any URL" probe — that would be an SSRF hole |
| No redirects followed | `redirect: 'error'`, so an upstream cannot bounce you to another domain |
| Key storage | `~/.tokenlens-desktop/secrets.json`, mode `0600`; the API returns only the last four characters, **never plaintext** |
| Key destination | Only the vendor's own official domain. No proxy, no relay |
| Logging | Request headers are never logged. Keys in error messages are replaced with `«hidden»` |
| Page | CSP `default-src 'self'`, no external fonts / CDN / analytics, all charts drawn as local SVG |

`X-TokenLens` is not decoration: a cross-site `fetch` with a custom header triggers a CORS preflight,
and this server does not answer `OPTIONS`, so a malicious page cannot even send the request.

**What it does not read**: only token counts from logs. No conversation text, no project names,
no file contents. An event holds date, tool, model, four token classes, and a request count — nothing else.

See [SECURITY.md](SECURITY.md) for how to report an issue.

## Where the data comes from

`src/core/registry.mjs` registers **36** AI tool data sources (paths / format / known fields / dedupe key).
Only entries with `status: 'ready'` are actually collected; the rest are `probe` — registered, not read, not guessed.

Parsers implemented:

| Tool | Source | Notes |
|---|---|---|
| WorkBuddy | per-request `message.usage` under `~/.workbuddy/projects/**` | `input_tokens` **includes** cache reads → must subtract `cache_read` |
| Claude Code | `~/.claude/projects/**/*.jsonl` | `input_tokens` excludes cache reads; dedupe by `message.id` |
| ZCode (GLM) | `model_usage` table in `~/.zcode/cli/db/**` (read-only) | dedupe by `logical_request_id`, only `status='completed'` |

> **The cache-read subtraction is not pedantry.** When `input_tokens` already includes
> `cache_read_input_tokens`, adding it again nearly doubles the total — the most common reason two
> projects disagree about the same machine. Verified here on 57,310 / 57,310 records where
> `input + output == total`.

Tools without precise fields (Doubao, Qoder, TRAE…) are **not estimated, not guessed** — they stay in
`probe` until someone verifies them.

**Days are bucketed by local time.** An earlier version used UTC days, which meant "today" showed
yesterday's numbers between 00:00 and 08:00 local time — a meaningless offset for a tool meant for
humans. The aggregator now recomputes the local day from each event's `ts`, so historical data follows
automatically without re-collection.

## Verified / not verified

Being explicit here is more useful than a feature list.

**Verified**
- Collection and aggregation: 7.8B tokens / 39k requests on the author's machine
- Three forms: 324×285 / 324×360 / 551×36; the renderer reports its measured size and the window matches exactly
- Form switching and memory: switching to the top bar and back returns to the original corner (not reset)
- Local quota math: window slicing, subtraction, percentages, burn-rate ETA, focus priority, calibration
- Security boundaries: allowlist, https-only, cross-site rejection, key redaction, `0600`
- Reachability and auth path of the six quota endpoints (invalid credentials, see the table above)
- End-to-end outbound path: a fake key against DeepSeek returned a real 401, parsed correctly
- `tests/smoke.mjs`: **62 offline assertions**, all passing

**Not verified**
- **Success-response** shapes of the six endpoints — requires valid accounts
- macOS / Linux window behaviour (no platform-specific code, but only run on Windows 11)
- 33 of the 36 registered data sources
- The portable exe on a machine **without Node or a previous install**

```bash
npm run check     # offline self-test, no network access
```

## FAQ

**`npm start` shows no window and the process exits?**

Check for `ELECTRON_RUN_AS_NODE=1` in your environment. That variable makes `electron.exe` behave as
plain Node — no GUI at all — and the error you get is a confusing
`Cannot read properties of undefined (reading 'whenReady')`. It is usually injected by an outer Electron
app (VS Code, some IDE terminals, AI tool workspaces).

```bash
# PowerShell
$env:ELECTRON_RUN_AS_NODE = ""
# bash / zsh
unset ELECTRON_RUN_AS_NODE
```

**The widget is off-screen / I lost it?**

Tray icon → right click → **Snap to corner**, pick any of the four.

**The top bar covers a window's title bar?**

It is always-on-top by design. Click its "back to card" button to switch to the corner card,
or `Ctrl+Shift+L` to hide it. You can also drop opacity to 55% — visible without stealing attention.

**Why not Tauri? It would be 5 MB.**

True, but it needs a Rust toolchain, so `git clone && run` no longer works. The trade here is
**clone-and-run** over 100 MB; transparent windows, always-on-top, and the tray also behave consistently
across platforms in Electron, while Tauri's transparency story differs per platform.

**My Claude Code token expired?**

Run any command in Claude Code to refresh it. This app **deliberately does not refresh it for you** —
refreshing rotates the token, and breaking your login is worse than a stale reading.

**Why does the Claude endpoint keep returning 429?**

That endpoint rate-limits aggressively. The app never auto-retries; wait a few minutes.

**Can I merge quotas from several tools?**

No. Different units, billing, and time windows — adding them produces a meaningless number.
Each plan is its own card.

**Memory footprint?**

About 450 MB across four processes on this machine (main 240 + renderer 100 + GPU 80 + utility 30).
That is the Electron baseline; what the widget draws barely matters. Collection runs every 10 minutes,
and the widget polls a few KB of summary every 30 seconds. Hide it with `Ctrl+Shift+L` when you don't
need it — a hidden window gets deprioritised by the OS.

**Does any data leave my machine?**

Only if you make it. Outbound is off by default, the allowlist is hard-coded, and requests go straight
to that vendor's own domain. L0 works fully offline.

## Adding a quota provider

Add one entry to `src/quota/providers.mjs`:

```js
{
  id: 'someone',
  label: 'Someone Cloud',
  kind: 'balance',                  // 'balance' | 'plan'
  tier: 'official',                 // where the evidence comes from: official | official-repo | community
  toolIds: [],                      // link to a collected tool, used for calibration
  credential: { label: 'API Key', hint: '...', env: ['SOME_KEY'] },
  request: {
    method: 'GET',
    url: 'https://api.someone.com/v1/balance',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
  },
  parse(j) { /* return { windows, balances, extra }; throw if unrecognised */ },
  source: 'https://docs.someone.com/balance',
  note: 'one line about semantics',
  tested: 'none',                   // 'auth' means "verified with an invalid credential"
}
```

Its host is added to the allowlist automatically. **Do not** turn `ALLOWED_HOSTS` into an
"any URL" mechanism.

## Project structure

```
electron/
  main.cjs              main process: widget window / tray / global hotkey / IPC
  preload.cjs           contextBridge, 4 methods, nothing else
src/
  server.mjs            local HTTP service (routes + cross-site guard + CSP)
  widget.mjs            widget summary (today / burn curve / focus tier)
  store.mjs             config and credentials (config.json / secrets.json kept separate)
  launch.mjs            browser launch path when Electron is absent
  core/                 collection core (shared with the Skill, zero dependencies)
    registry.mjs        36 data-source registry
    adapters.mjs        per-tool parsers
    collect.mjs         incremental collection (tail / snapshot / sqlite)
    aggregate.mjs       aggregate into (date, tool, model) rows
    pricing.mjs  schema.mjs  sqlite.mjs
  quota/
    providers.mjs       quota endpoint registry (evidence level + measured results)
    http.mjs            the only outbound path (allowlist / timeout / redaction)
    local.mjs           L0 local estimate + calibration
    index.mjs           orchestration
web/
  index.html app.js app.css            full dashboard
  widget.html widget.js widget.css     the desktop widget
assets/                 icons (generated by tools/make-icons.mjs)
tools/
  make-icons.mjs        hand-written PNG encoder for the icons
  shot.cjs              widget screenshots (dev only)
references/pricing.json price table
tests/smoke.mjs         offline self-test
docs/                   quota endpoint research notes (Chinese)
```

**Why is the entry point `main.cjs` and not `.mjs`?** Electron's API is a CJS built-in module. From an
ESM entry point, both `import 'electron'` and `createRequire()('electron')` resolve to the npm package's
export, which is a **string** (the path to `electron.exe`) — you get `app` and `BrowserWindow` as
`undefined`. Measured, not assumed. So the entry stays CJS while business modules stay ESM and are
loaded with `await import()`.

## Relationship to the TokenLens Skill

- This repo is a standalone app; it does not depend on any Skill or plugin.
- It shares the same event store `~/.tokenlens` with the TokenLens Skill. Either can run first;
  `dedupe_key` prevents double counting.
- Prices live in `references/pricing.json`; currency follows `_currency` in that file. Models without a
  known price report tokens only and are marked "no price" — money is **never** fabricated.

## License

MIT — see [LICENSE](LICENSE).
