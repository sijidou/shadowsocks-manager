# AGENTS.md

Guidelines for AI coding agents working in `shadowsocks-manager` (`ssmgr`).

## Core Philosophy

- **Restraint first**: Prefer minimal, well-scoped changes over broad refactors. Keep diffs focused on the requested goal and avoid adding dependencies or touching unrelated modules unless necessary.
- **Evolve deliberately**: Follow existing codebase conventions by default; change wire protocols, database schemas, or public interfaces only when the task calls for it.

## System Map & Commands

`ssmgr` runs in two roles (`-t s|m`) bootstrapped via `server.js` and `init/`:

- **Server (`type: s`)**: Bridges a local proxy daemon (`services/shadowsocks.js`), persists local node state (`models/`), and serves the authenticated control channel (`services/server.js`).
- **Manager (`type: m`)**: Orchestrates remote nodes (`services/manager.js`), coordinates scheduled and background jobs (`init/cron.js`, `init/redis.js`), and loads `plugins/*` (shared-DB domain, billing, `webgui`, and `cli` modules).

```bash
npm install              # Install dependencies (`--omit=dev` for headless `type: s`)
npm run build            # Build `webgui` frontend assets
npm run check            # Run linter
npm test                 # Run automated test suite
```

## Security & Stability Directions

- **Control-plane & cryptographic strength**: Treat manager-to-node transport, credential storage, and proxy cipher management as high-trust boundaries—maintain strong authentication, replay/abuse resistance, log secret redaction, and protection against accidental cryptographic downgrades.
- **Privilege & boundary hygiene**: Enforce server-side authorization and tenant isolation across user and admin tiers, validate untrusted inputs and outbound targets, throttle public/auth endpoints, sanitize generated client configs, and spawn external processes without shell interpolation.
- **State, accounting & convergence stability**: Manager plugins share relational state and background reconciliation loops (traffic collection/rollups, quota/expiry enforcement, live port convergence, order fulfillment). Keep state transitions idempotent, prevent data or traffic loss across failure boundaries, pace background node RPCs, and preserve compatibility across supported databases.

## Workflow Notes

- **Verify changes**: Run `npm run check` and `npm test` after code edits, plus `npm run build` when modifying `webgui` frontend sources (never hand-edit generated build artifacts).
- **Git & release safety**: Respect `.gitignore` rules for config/data files, never commit runtime secrets or databases, and never push (especially to `master`, which triggers automated CI publishing) without explicit user confirmation.
