# Contributing

Thanks for looking. This project has a narrow, opinionated scope, so the most useful contributions
are usually **data sources** and **quota endpoints** — and the most useless are new UI features
nobody asked for.

## The two rules

Everything else in this file is detail. These two are not negotiable:

**1. Never guess a number.**
If a tool's logs do not contain a precise token count, the answer is "not supported yet", not an
estimate. A wrong number in a usage dashboard is worse than a blank one, because people budget
against it.

**2. Every claim needs evidence.**
This shows up in the code as `tier`, `tested`, and `MEASURED` fields. An endpoint is either taken
from official docs, from the official client's source, or from a reproducible community measurement.
"It worked on my machine once" is not an evidence level. If you cannot verify something, say
`tested: 'none'` and the UI will tell the user the same thing.

## Dev setup

```bash
git clone https://github.com/kooui/tokenlens-desktop.git
cd tokenlens-desktop
npm install     # Electron only
npm start
```

You do not need Electron to work on the collection core:

```bash
node app.mjs --no-open      # local service + dashboard in your browser
npm run check               # 62 offline assertions, no network, no Electron
```

The self-test is the contract. If your change breaks an assertion, either fix the code or explain in
the PR why the assertion was wrong — both are acceptable, silently deleting the assertion is not.

## Adding a data source

`src/core/registry.mjs` holds one entry per tool. Add it as `probe` first, then promote to `ready`:

```js
{
  id: 'sometool',
  label: 'SomeTool',
  region: 'cn',                     // 'cn' | 'global'
  status: 'probe',                  // 'ready' means "we parse this in production"
  format: 'jsonl',                  // jsonl | json | sqlite | leveldb | …
  roots: ['~/.sometool/logs'],
  note: 'four classes present, cache_read included in input',
}
```

Before promoting to `ready` you must answer these in the PR (or in a comment next to the entry):

1. **Which field holds the total?** And does it include cache reads? (This is the single most common
   source of a 2× wrong total.)
2. **What is the dedupe key?** Session id? Request id? Message id? If a file is appended in place,
   does re-reading double count?
3. **Which token classes exist?** If only a total exists, it must be recorded as `precision: 'total_only'`
   and excluded from cost and cache-hit math — not spread across the four classes.
4. **Did you verify it against the vendor's own usage page?** Say what the numbers were.

Then write a parser in `src/core/adapters.mjs` following the existing ones, and add a case to
`tests/smoke.mjs` with a synthetic log line.

## Adding a quota provider

See the "Adding a quota provider" section of the README. Two extra rules here:

- `tier` is about **where the knowledge came from**, not how confident you feel.
- If you verified the endpoint with an invalid credential, set `tested: 'auth'`. If you only read the
  docs, leave `tested: 'none'`. The UI renders this difference.
- If an endpoint turns out to be dead (like SiliconFlow's `410`), **delete the entry**. Do not leave it
  behind with a comment.

## Style

- The core (`src/`, `electron/`, `tools/`) is ESM with **no build step and no runtime dependencies**.
  Adding a dependency needs a strong reason. Electron is the only one, and it is a dev dependency used
  purely as a window shell.
- Comments explain **why**, not what. Every non-obvious constant and workaround in this repo has a
  comment saying which failure it prevents — keep that habit.
- Chinese comments are fine in the core (the author's working language); the README is English-first
  with a Chinese translation.

## Testing

```bash
npm run check                  # offline assertions
npm run shots                  # regenerate dashboard screenshots (needs Playwright + a browser)
npx electron tools/shot.cjs --bar   # regenerate widget screenshots
```

`tests/smoke.mjs` must stay **fully offline**. Do not add a test that performs a real outbound request;
assert that the request is *blocked* instead.

## Commits and PRs

- One logical change per commit. The message should say what breaks without it, not just what you changed.
- If the change affects behaviour the README claims, update the README in the same commit. A README that
  lies is worse than a missing one.
- Do not add a `Co-authored-by` trailer for tools. Do not sign commits unless you already sign everything.
