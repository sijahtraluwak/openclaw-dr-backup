# GBrain Integration Architecture — GSTACK Ph1-T5

## Overview

GBrain is a personal knowledge brain (hybrid keyword + vector search) backed by PGLite.
It was integrated into the OpenClaw agent fleet as part of the GSTACK initiative,
giving all 55 agents the ability to query, read, and write to a shared knowledge store.

## Components

### 1. GBrain CLI (`/opt/gbrain/`)

- Bun-based CLI tool installed via `git clone + bun link`
- Engine: PGLite (serverless Postgres) at `/root/.gbrain/brain.pglite`
- Binary: `/root/.bun/bin/bun run /opt/gbrain/src/cli.ts`
- Key commands used: `query`, `get`, `put`, `list`

### 2. Client Library (`/opt/agent-router/lib/gbrain-client.js`)

Node.js wrapper that spawns the Bun CLI as a child process. Exports:

| Function       | Maps to CLI     | Description                          |
|----------------|-----------------|--------------------------------------|
| `queryBrain()` | `gbrain query`  | Hybrid search (RRF + expansion)      |
| `readPage()`   | `gbrain get`    | Read page by slug                    |
| `writePage()`  | `gbrain put`    | Write/update page (stdin pipe)       |
| `listPages()`  | `gbrain list`   | List pages with optional filters     |

### 3. Tool Definitions (`/opt/agent-router/tools.js`)

Three tools registered in the centralized ToolRegistry before `registry.seal()`:

| Tool Name       | Permission | Description                                      |
|-----------------|------------|--------------------------------------------------|
| `gbrain_query`  | `auto`     | Hybrid search — agents check brain before web     |
| `gbrain_read`   | `auto`     | Read specific page by slug                        |
| `gbrain_write`  | `confirm`  | Write/update page (requires user confirmation)    |

Each tool handler calls `assertGbrainCap(agentId)` before executing, returning a
clear error if the agent lacks the `gbrain` capability.

### 4. Capability Gate (`/opt/openclaw/agent-capabilities.json`)

Per-agent feature flag. When `gbrain: true` is set for an agent:
- The three GBrain tools become available to that agent
- Brain context injection runs on each request (reads `openclaw/<agent>-context`)
- Session write-back fires after each response (writes to `openclaw/<agent>-sessions/`)

The gate is enforced in two places:
- **Tool level**: `assertGbrainCap()` in tools.js checks `capValidator.getCapabilities()`
- **Prompt level**: `buildCapabilityString()` in capability-validator.js includes `gbrain: YES/NO`

### 5. Brain Context Injection (`/opt/agent-router/index.js`)

Two integration points in the main request handler:

**Pre-LLM (line ~418):** If `capabilities.gbrain` is true, reads
`openclaw/<agentId>-context` from the brain and appends it to the system prompt
as `## Brain Context (GBrain)`.

**Post-LLM (line ~572):** If `capabilities.gbrain` is true and the agent produced
a response, writes a session log to `openclaw/<agentId>-sessions/<date>-<timestamp>`.

### 6. System Prompt Tool Listing

The enhanced system prompt (line ~414) includes `gbrain_query, gbrain_read, gbrain_write`
in the tool listing so agents are aware of their GBrain capabilities.

## History

- **T1/T2**: GBrain installed and configured on the droplet
- **T3**: Pilot integration — cransford agent only, hardcoded gates
- **T4**: Pilot validation — recall testing
- **T5**: Fleet rollout — 55 agents in 11 batches of 5, zero failures.
  Pilot gates generalized from `agentId === 'cransford'` to `capabilities.gbrain`.

## Key Files

| Path | Purpose |
|------|---------|
| `/opt/gbrain/` | GBrain CLI source |
| `/root/.gbrain/config.json` | Engine config (PGLite) |
| `/root/.gbrain/brain.pglite` | Brain database |
| `/opt/agent-router/lib/gbrain-client.js` | Node.js client wrapper |
| `/opt/agent-router/tools.js` | Tool definitions (lines 1167-1240) |
| `/opt/agent-router/capability-validator.js` | Capability gate + prompt string |
| `/opt/agent-router/index.js` | Context injection + write-back |
| `/opt/openclaw/agent-capabilities.json` | Per-agent feature flags |
| `/root/gbrain-rollout/` | Rollout artifacts, logs, status |
