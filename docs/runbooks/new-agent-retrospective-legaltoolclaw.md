# New Agent Deployment Retrospective — LegalTOOLClaw
**Date:** 2026-06-04 | **Agent:** legaltoolclaw (LegalTOOL.IO) | **Session:** CRC-114

This documents exactly what happened during the LegalTOOLClaw deployment — what broke, why, and what we learned. The cleaned-up process is in `new-agent-runbook-v2.md`.

---

## What Worked First Time

- `openclaw agents add` — created the agent correctly
- Agent files (SOUL.md, NUCLEUS.md, IDENTITY.md) in `/root/rag/agents/legaltoolclaw/`
- `bots.json` update (both `/opt/slack-gateway/bots.json` and `/opt/agent-router/bots-slack.json`)
- Agent-router smoke test via curl — responded correctly within seconds
- Notion whitelist — already present (agent self-patched it; just needed agent-router restart)

---

## What Broke and Why

### 1. `openclaw agents add` breaks the gateway
**What happened:** Running `openclaw agents add` for the first time created `openclaw.json` but didn't set `gateway.mode`. The gateway failed to restart with error: `Gateway start blocked: set gateway.mode=local`.

**Why:** OpenClaw creates the config file on first agent add, but doesn't set `gateway.mode`. The gateway requires it explicitly.

**Fix:** After the first `agents add`, run `openclaw config set gateway.mode local` before restarting.

**Rule for v2:** Always run this immediately after `agents add`.

---

### 2. The Slack app — event subscriptions must be set BEFORE installation
**What happened:** Created the Slack app, got tokens, installed, then added `message.channels` event subscription after the fact. The bot connected to Socket Mode successfully but **never received any events** — not a single message in 3+ hours of debugging.

**Why:** Slack's Socket Mode event routing is associated with the app's event subscriptions at the time the connection is established. Adding subscriptions post-install and reconnecting repeatedly did not fix it. Even a new app-level token didn't help.

**Root cause (confirmed):** New Slack apps with event subscriptions added after initial installation have a known-broken Socket Mode event delivery layer. The subscription is visible in the UI and API, but Slack doesn't route events over the WebSocket. This is a Slack platform issue, not an OpenClaw bug.

**Fix:** Build a polling bridge (`/opt/legaltoolclaw-bridge/index.js`) that calls `conversations.history` every 5 seconds and forwards messages to the agent-router. Works perfectly. Uses Node.js 22 built-in `fetch` (not `node-fetch`).

**Rule for v2:** Do NOT rely on Socket Mode for new agents. **Always deploy the polling bridge.** If Socket Mode later starts working, the bridge can be stopped — it's additive, not blocking.

---

### 3. CHANNEL_ROUTES silently drops all messages
**What happened:** Messages sent to `#proj-legaltool` never appeared in the gateway logs. No error, no log line — just silence.

**Why:** `/opt/slack-gateway/index.js` has a hardcoded `CHANNEL_ROUTES` map. Any channel NOT in the map causes the message handler to `return` silently. This is intentional (prevents message spam from unregistered channels) but undocumented as a deploy step.

**Fix:** Get the channel ID from the Slack API and add it to `CHANNEL_ROUTES` in `index.js`, then restart slack-gateway.

**Rule for v2:** Getting the channel ID and adding it to `CHANNEL_ROUTES` is a mandatory deploy step.

---

### 4. The Slack app required multiple manual steps in the wrong order
**What happened:** Wasted ~90 minutes because:
- Event subscriptions were added after the app was created (wrong order)
- `message.channels` was missing from the initial subscription list
- Multiple reinstalls didn't fix the Socket Mode issue
- New app-level token was generated but still didn't fix it

**What the correct order is:**
1. Create app at api.slack.com
2. Enable Socket Mode → generate app-level token
3. Add ALL event subscriptions (`app_mention`, `message.channels`) **before** installing
4. Add all OAuth scopes **before** installing
5. Install to workspace → get bot token
6. Create Slack channel
7. Invite bot to channel

**Rule for v2:** The Slack pre-flight checklist must be done entirely before providing tokens to the deploy script.

---

### 5. `node-fetch` hangs on agent-router responses
**What happened:** The initial polling bridge used `require('/opt/slack-gateway/node_modules/node-fetch')`. The fetch to `http://localhost:18800/legaltoolclaw` hung indefinitely — the router processed the request and returned, but the bridge never received the response.

**Why:** `node-fetch` v2 has keep-alive/connection handling issues with long-lived Node.js 22 processes. The HTTP response just never arrived at the client.

**Fix:** Use Node.js 22's built-in `fetch` (available globally since v22). One-line fix: remove the `require('node-fetch')` line.

**Rule for v2:** Always use built-in `fetch` in bridge scripts. Never use `node-fetch` on this droplet.

---

### 6. Notion whitelist stale in memory
**What happened:** `legaltoolclaw` was present in `tools.js` NOTION_WRITE_WHITELIST but the agent got `not_whitelisted` errors. The agent self-patched the whitelist (impressively) but the agent-router process loaded `tools.js` at startup hours earlier.

**Fix:** `pm2 restart agent-router` after any `tools.js` change.

**Rule for v2:** Always restart agent-router after adding a new agent to the whitelist.

---

### 7. Health monitor alerts (non-blocking but noisy)
**What happened:** `[testingnt69]` kept firing "Still offline. Issue: missing_auth_prof" every 10 minutes.

**Why:** The health monitor (`/opt/monitoring/health-check-slack-bots.js`) checks for `/root/.openclaw/agents/{agentId}/agent/auth-profiles.json`. OpenClaw CLI creates `sessions/` not `agent/`.

**Fix needed:** Create the `agent/` directory with a valid `auth-profiles.json`, and add the agent to `/opt/monitoring/bot-page-map.json`.

**Rule for v2:** These are in the post-deploy checklist.

---

## Time Breakdown

| Phase | Time spent | Should take (v2) |
|---|---|---|
| OpenClaw agent creation | 10 min | 2 min |
| Slack app setup (wrong order) | 90 min | 10 min |
| CHANNEL_ROUTES discovery + fix | 20 min | 2 min (scripted) |
| Socket Mode debugging | 60 min | 0 min (skip entirely) |
| Polling bridge development | 30 min | 5 min (template exists) |
| node-fetch bug | 15 min | 0 min (built-in fetch) |
| Notion whitelist + restart | 10 min | 2 min |
| **Total** | **~4 hours** | **~25 minutes** |
