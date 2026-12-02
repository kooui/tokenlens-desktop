# Security Policy

## Supported versions

Only the latest release and the `main` branch receive fixes. This is a local desktop tool, not a
hosted service, so there is no long-term support window.

## Reporting a vulnerability

**Please do not open a public issue.**

Use GitHub's private vulnerability reporting on this repository:
**Security** tab → **Report a vulnerability**. That opens a private advisory only the maintainer can read.

Please include:

- what you did, step by step, and what happened
- the version (`npm pkg get version`) and OS
- whether it needs a malicious file, a malicious web page, or only local access

Expect an initial reply within about a week. This is a spare-time project; there is no SLA.

## What this software touches

Being clear about the attack surface makes reports easier to triage:

1. **Reads** token-count fields from local log files under your home directory (`~/.workbuddy`,
   `~/.claude`, `~/.zcode`, …). It does not read conversation text, project names, or file contents.
2. **Stores** an optional API key per provider in `~/.tokenlens-desktop/secrets.json` with mode `0600`.
3. **Optionally sends** one HTTP `GET` to a vendor's official endpoint, with your credential,
   only after you enable outbound access **and** authorize that specific provider.
4. **Serves** a web UI on `127.0.0.1` so the Electron renderer (or a browser) can load it.

## In scope

- Escaping the `127.0.0.1` bind (making the service reachable from the LAN)
- Cross-site request forgery against the local service (any write bypassing the
  `X-TokenLens` + JSON + `Origin` checks)
- SSRF through the outbound path: allowlist escape, non-https URLs, redirect following,
  or a way to make the app request a host not in `providers.mjs`
- Credential leakage: plaintext keys in logs, error messages, API responses, or the UI
- Renderer hardening gaps: sandbox escape, IPC privilege escalation, navigation to external origins
- Path traversal in the static-file handler
- Local privilege issues: the app writing files outside its own config directory

## Out of scope

- The vendors' own endpoints and their rate limits
- Anyone who already has your OS account — with local filesystem access they can read your logs directly
- Elected telemetry: there is none
- Denial of service against your own machine by yourself

## Design guarantees (and why they exist)

| Guarantee | Why |
|---|---|
| Service binds loopback only | It can read your usage logs and act with your credentials; binding `0.0.0.0` would expose that to the LAN |
| Writes require `X-TokenLens: 1` + `Content-Type: application/json` | A custom header forces a CORS preflight; the server never answers `OPTIONS`, so a malicious page cannot send the request |
| Outbound is off by default, per-provider opt-in | Installing the app must not produce network traffic |
| Outbound hosts come from a hard-coded allowlist, https only | "Let the user type any URL" is an SSRF primitive |
| `redirect: 'error'` | An upstream must not be able to bounce a credentialed request to another domain |
| Keys are never returned in plaintext; only the last four characters | The UI never needs the full key, so the API never has a reason to send it |
| Error messages redact the credential | Logs and screenshots travel further than you expect |

If you find a case where one of these does not hold, that is a valid report even if nothing is
"exploitable" in the classic sense.
