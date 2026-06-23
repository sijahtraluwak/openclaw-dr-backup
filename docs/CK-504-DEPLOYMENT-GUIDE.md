# CK-504: Task Dependencies Engine — Deployment Guide

**Version:** 2.0 (Phase 2)  
**Date:** 2026-04-10  
**Status:** Ready for Deployment

---

## 📋 Deliverables

| File | Purpose | Location |
|------|---------|----------|
| `dependency-resolver.js` | Core engine (5 functions) | `/opt/agent-router/lib/` |
| `dependency-resolver.test.js` | 130+ unit tests | `/opt/agent-router/lib/` |
| `NUCLEUS-injection.js` | Agent integration layer | `/opt/agent-router/lib/` |
| `notion-blocking-status-formula.txt` | Copy-paste Notion formula | `/opt/agent-router/docs/` |
| This guide | Deployment steps | `/opt/agent-router/docs/` |

---

## ⚡ Phase 2 Deployment (4 Steps)

### STEP 1: Copy Files to Droplet (5 min)

```bash
# SSH to droplet
ssh -i ~/.ssh/openclaw_key root@165.232.173.166

# Create lib directory
mkdir -p /opt/agent-router/lib

# Copy files (from local)
scp -i ~/.ssh/openclaw_key \
  ~/Desktop/OpenClaw26/lib/dependency-resolver.js \
  ~/Desktop/OpenClaw26/lib/dependency-resolver.test.js \
  ~/Desktop/OpenClaw26/lib/NUCLEUS-injection.js \
  root@165.232.173.166:/opt/agent-router/lib/

# Verify
ssh -i ~/.ssh/openclaw_key root@165.232.173.166 \
  "ls -la /opt/agent-router/lib/"
```

Expected output:
```
-rw-r--r-- dependency-resolver.js
-rw-r--r-- dependency-resolver.test.js
-rw-r--r-- NUCLEUS-injection.js
```

---

### STEP 2: Apply Notion Formula (10 min)

1. **Open Notion Tasks DB:**
   - URL: https://notion.so/2dd28547eaa7-81f5-9f3f-e71e7632284f
   - Or use Tasks DB from CK-504 memory

2. **Add Formula Property:**
   - Click "+" to add new property
   - Name: `Blocking_Status`
   - Type: Formula
   - Paste formula from `notion-blocking-status-formula.txt` (Option 1)
   - Save

3. **Verify Formula (5-10 seconds wait):**
   - Check 5 random tasks:
     - Tasks with no blockers → "Ready"
     - Tasks with Done blockers → "Ready"
     - Tasks with incomplete blockers → "Blocked"
   - If errors, check field names match schema

---

### STEP 3: Update Agent Soul Files (30 min)

Deploy NUCLEUS.md kernel integration to 5 key agents:

#### 3a. Identify agents needing updates
Based on prior CK-504 scope, update:
- `work4mesoon`
- `cransford`
- `brainintuition`
- (2 others TBD)

#### 3b. For each agent, update soul file:

```bash
# SSH to droplet
ssh -i ~/.ssh/openclaw_key root@165.232.173.166

# Edit agent soul (example: work4mesoon)
nano /root/.openclaw/agents/work4mesoon/SOUL.md
```

**Add this to SOUL.md preflight checks section:**

```javascript
/**
 * CK-504: Task Dependency Check
 * Before claiming task from queue, verify all blockers are Done
 */
const { checkTaskReady } = require('/opt/agent-router/lib/NUCLEUS-injection');

// In main task loop:
for (const task of taskQueue) {
  const readiness = await checkTaskReady(task.id, notion);
  if (!readiness.ready) {
    console.log(`[NUCLEUS] Skipping ${task.id}: ${readiness.reason}`);
    continue; // Skip blocked tasks
  }
  await executeTask(task);
}
```

#### 3c. Restart agents

```bash
pm2 restart work4mesoon cransford brainintuition
pm2 save
```

---

### STEP 4: Validation & Testing (20 min)

#### 4a. Local test run

```bash
cd /opt/agent-router
npm test -- lib/dependency-resolver.test.js

# Expected: 130+ tests pass (>98% success rate)
```

#### 4b. Manual Notion verification

In Notion Tasks DB:

1. Create test task: `TEST-DEPEND-001`
   - Status: Backlog
   - Blocked_By: (empty)
   - Expected Blocking_Status: "Ready" ✓

2. Create blocker task: `TEST-BLOCK-001`
   - Status: In Progress

3. Update TEST-DEPEND-001:
   - Blocked_By: [TEST-BLOCK-001]
   - Expected Blocking_Status: "Blocked" ✓

4. Mark TEST-BLOCK-001 Done:
   - Status: Done
   - Go back to TEST-DEPEND-001
   - Expected Blocking_Status: "Ready" ✓

#### 4c. Agent execution test

1. Send test message to `@work4mesoon` in Slack
2. Check logs: `/var/log/openclaw-monitor.log`
3. Look for `[NUCLEUS]` preflight logs
4. Verify blocked tasks are skipped

---

## 🔧 Integration Points

### dependency-resolver.js API

**Import in agent code:**
```javascript
const resolver = require('/opt/agent-router/lib/dependency-resolver');
```

**Available functions:**

| Function | Purpose | Returns |
|----------|---------|---------|
| `resolveDependencies(taskId)` | Get full dependency chain | `{ chain: [...], hasCycle: bool }` |
| `detectCircularDependencies()` | Find all cycles in graph | `[cycles]` |
| `updateBlockingStatus()` | Refresh all task statuses | `{ updated: #, errors: [...] }` |
| `getBlockingTasks(taskId)` | Find tasks blocked by this one | `[taskIds]` |
| `escalateStaleBlocfers(days)` | Alert on old blockers | `{ escalated: #, alerts: [...] }` |
| `clearCaches()` | Force refresh (testing) | void |

---

### NUCLEUS-injection.js API

**Import in agent soul:**
```javascript
const { checkTaskReady, getDependencyChain, detectCycles, checkForStaleBlocfers } 
  = require('/opt/agent-router/lib/NUCLEUS-injection');
```

**Key function:**
```javascript
const readiness = await checkTaskReady(taskId, notion);
// Returns: { ready: bool, reason: string, task: object }
```

---

## ⚠️ Risks & Mitigation

| Risk | Impact | Mitigation |
|------|--------|-----------|
| **Circular dependency undetected** | Agent loop on task | Weekly cycle detection run + alert |
| **Stale blocker not escalated** | Task stuck indefinitely | Cron job checks daily, escalates 3-14 days |
| **Notion API rate limit** | 900 tasks × 2 queries = 1800/min | Batch queries, memoization cache |
| **Formula syntax error** | All tasks show error | Test formula on 5 tasks first; fallback to Option 2 |
| **Agent doesn't load NUCLEUS** | Blocks ignored | Deploy to specific agents first, monitor, then expand |

---

## 📊 Performance Targets

| Metric | Target | Achieved |
|--------|--------|----------|
| Resolve 900+ tasks | <5 sec | Cache + DFS |
| Detect cycle (single task) | <50ms | Memoization |
| Formula update (900 tasks) | <10 sec | Notion compute |
| Agent preflight check | <100ms | Local cache |

---

## 🚨 Troubleshooting

### "Task not found" error
- Check task ID format (e.g., `CK-001`, not `ck-001`)
- Verify task exists in Notion Tasks DB

### Blocking_Status shows "#Error"
- Verify Status field is a Select type with "Done" option
- Check Blocked_By is a Relation type
- Re-enter formula, check syntax

### Tests fail
```bash
# Clear cache and retry
npm test -- lib/dependency-resolver.test.js -- --clearCache

# Check Notion connectivity
NOTION_TOKEN=<token> npm test -- lib/dependency-resolver.test.js
```

### Agent not skipping blocked tasks
- Verify NUCLEUS-injection.js is in correct path
- Check agent soul loads the module correctly
- Look for `[NUCLEUS]` logs in `/var/log/openclaw-monitor.log`
- Restart agent: `pm2 restart <agent_id>`

---

## 📝 Post-Deployment Checklist

- [ ] All 4 files copied to droplet
- [ ] Notion formula applied to Tasks DB
- [ ] Formula tested on 5 sample tasks
- [ ] NUCLEUS-injection integrated into 5 agents
- [ ] Agents restarted and running
- [ ] 130+ unit tests pass (>98%)
- [ ] Manual Notion test completed
- [ ] Agent test message sent, logs verified
- [ ] No circular dependencies detected
- [ ] Stale blocker detection running

---

## 🔄 Ongoing Operations

### Daily Tasks
- **Stale blocker check:** `escalateStaleBlocfers()` (automated cron)
- **Monitor logs:** `/var/log/openclaw-monitor.log` for `[NUCLEUS]` events

### Weekly Tasks
- **Cycle detection:** `detectCircularDependencies()`
- **Review blocked tasks:** Notion Tasks DB "Blocked" view
- **Escalation review:** Slack #openclaw-alerts

### Monthly Tasks
- **Performance audit:** Measure cache hit rates
- **Schema validation:** Verify all tasks have proper metadata
- **Formula refresh:** Reapply formula if Notion makes breaking changes

---

## 🔗 Related Tasks

- **CK-500:** Task metadata schema
- **CK-503:** Blocker metadata fields
- **CK-504:** Dependencies engine (THIS)
- **CK-505:** Automatic escalation workflows
- **CK-506:** Dashboard for dependencies

---

## 📞 Support

**Issues or questions:**
1. Check logs: `/var/log/openclaw-monitor.log`
2. Read NUCLEUS-injection.js comments
3. Review test cases for examples: `dependency-resolver.test.js`
4. Escalate to Chris: #openclaw-alerts Slack channel

---

**Deployed by:** Claude Code  
**Deployment date:** [INSERT DATE]  
**Next review:** [INSERT +30 DAYS]
