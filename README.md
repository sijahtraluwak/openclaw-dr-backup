# OpenClaw Agent-Router — Disaster Recovery Snapshot
## June 23, 2026 — EPIPE Incident Recovery

### 🎯 Purpose
Complete, **secret-free** backup of the OpenClaw agent-router infrastructure for disaster recovery and incident analysis.

### 📦 Contents
- ✅ 141 JavaScript source files (complete router logic)
- ✅ Node.js dependencies (package.json, package-lock.json)
- ✅ Architecture & documentation (all .md files)
- ✅ Root cause analysis of EPIPE crash
- ❌ **Secrets intentionally excluded** (.env, credentials, tokens, keys)

### 🔴 The Incident
**EPIPE Uncaught Exception** — June 23, 2026 ~14:00 HKT
- 22 agents went silent (no heartbeats)
- Router crashed when agents disconnected during tool execution
- Fleet down for ~6 hours
- Resolved via restart + preventive measures

See `ROOT_CAUSE_ANALYSIS.md` for full analysis.

### 🚀 Quick Restore
```bash
# 1. Clone this repo
git clone https://github.com/sijahtraluwak/openclaw-dr-backup.git
cd openclaw-dr-backup

# 2. Install dependencies
npm install

# 3. Restore secrets from secure backup
# Copy .env file from: droplet:/opt/agent-router/.env

# 4. Start router
pm2 start ecosystem.config.js
```

### 🔐 Secure Backup Locations
Sensitive files stored on droplet only:
```
/opt/agent-router/.env (current)
/opt/agent-router/.env.bak-* (historical)
/root/.env
/opt/openclaw.env
```

### 📋 Router Architecture
- `index.js` — Main router server & request handler
- `tools.js` — Tool registry & execution pipeline
- `capability-validator.js` — Agent permission checking
- `xmcpAdapter.js` — Agent communication protocol
- `fanout-executor.js` — Multi-agent task distribution
- `fleet-watchdog.js` — Agent heartbeat monitoring
- `rateLimiter.js` — Request rate limiting & budgets

### ⚠️ Known Issues (Snapshot Date)
1. myprivacytool: GitHub API 404 errors on list_files
2. myprivacytool: Missing Cloudflare token configuration
3. brainintuition: github_update_file undefined parameters
4. **FIXED**: EPIPE socket error handling (restart applied)

### 📈 Next Steps
1. Implement graceful socket error handlers
2. Add connection lifecycle logging
3. Implement backpressure for tool execution
4. Load test under peak concurrency
5. Add monitoring for heartbeat cadence

---
**Snapshot Date**: 2026-06-23 20:52 UTC  
**Fleet Status**: Operational (recovery complete)  
**Backup Size**: 4.1MB (source only, no node_modules)
