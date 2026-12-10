# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

pumpfun-creator-rewards is a Node.js web app and JSON API that shows what a Pump.fun creator earned in fee-sharing rewards, in total and per coin, by coin mint, wallet, username or social handle. It reads Pump.fun's public endpoints and Solana RPC live, and runs as one container on Google Cloud Run. The npm package name is `pumpfun-creator-fees` (private, not published).

- Homepage: https://nirholas.github.io/pumpfun-creator-rewards/
- Source: https://github.com/nirholas/pumpfun-creator-rewards
- Primary language: JavaScript
- License: all rights reserved (see the LICENSE file); GitHub shows it as "Other"
- Node: `^22.20.0 || >=24.5.0` (`engines` in `package.json`)

## Repository layout

- `api/`: the four JSON endpoints (Vercel-style handlers)
- `lib/`: pump.fun client, validation, upstream fetch, Solana helpers, Node adapter, rate limiter
- `src/`: the Vite web app (`src/format.js` holds the DOM-free helpers)
- `test/`: node:test suite; `test/helpers.js` mocks `fetch`, so tests never touch the network
- `scripts/lint.js`: the lint check
- `plugins/pumpfun-creator-rewards/`: Claude Code plugin with the `creator-rewards-lookup` skill (`.claude-plugin/marketplace.json` lists it)
- `docs/`: the GitHub Pages site (`index.html`, `sitemap.xml`, `llms.txt`) and two guides; Pages serves this folder
- `server.js`: production server (static `dist/`, `/api/*`, `/health`, security headers, rate limiting)
- `README.md`
- `LICENSE`
- `package.json`
- `Dockerfile`

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| lint | `npm run lint` |
| test | `npm test` |
| start | `npm start` (needs a prior `npm run build`) |
| build and serve | `npm run serve` |
| build | `npm run build` |
| build image | `docker build .` |

Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Upstream routes

Every lookup depends on undocumented Pump.fun routes named in `lib/pump.js` (`swap-api.pump.fun` and `frontend-api-v3.pump.fun`). On 2026-12-10 they answered 404 or 403, so the live API fails. If you are asked to repair lookups, start there, and keep tests on the mocked `fetch` in `test/helpers.js`.

## Conventions

- Tests use `node:test` with `fetch` mocked through `test/helpers.js`; never add a test that calls pump.fun, GitHub, X or a Solana RPC for real.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/pumpfun-creator-rewards/issues
- Questions and ideas: https://github.com/nirholas/pumpfun-creator-rewards/discussions
- Security issues: report privately at https://github.com/nirholas/pumpfun-creator-rewards/security/advisories/new, never in a public issue.
