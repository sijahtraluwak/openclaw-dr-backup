// CK-756: Integrity Gates — Context Gate + Decisions Log
// Advisory-first: respects INTEGRITY_MODE env (advisory|enforce), default advisory
const fs = require('fs');
const path = require('path');

const DECISIONS_PATH = '/opt/openclaw/decisions/decisions.md';
const DECISIONS_DIR = path.dirname(DECISIONS_PATH);
const AGENTS_ROOT = '/root/rag/agents';
const LOG_DIR = '/tmp/openclaw';
const STALE_DAYS = 7;
const MISSING_DAYS = 30;

function getIntegrityMode() {
  return (process.env.INTEGRITY_MODE || 'advisory').toLowerCase();
}

function logGate(entry) {
  try {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const logPath = path.join(LOG_DIR, `openclaw-${dateStr}.log`);
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    const line = JSON.stringify({ ts: now.toISOString(), ...entry }) + '\n';
    fs.appendFileSync(logPath, line);
  } catch (e) {
    console.error('[INTEGRITY] Log write failed:', e.message);
  }
}

function decisionsFreshness() {
  try {
    if (!fs.existsSync(DECISIONS_PATH)) return 'missing';
    const stat = fs.statSync(DECISIONS_PATH);
    if (stat.size === 0) return 'missing';
    const ageDays = (Date.now() - stat.mtimeMs) / (1000 * 60 * 60 * 24);
    if (ageDays <= STALE_DAYS) return 'fresh';
    if (ageDays <= MISSING_DAYS) return 'stale';
    return 'missing';
  } catch { return 'missing'; }
}

function loadDecisions(limit = 10) {
  try {
    if (!fs.existsSync(DECISIONS_PATH)) return [];
    const text = fs.readFileSync(DECISIONS_PATH, 'utf8').trim();
    if (!text) return [];
    return text.split('\n').filter(Boolean).slice(-limit);
  } catch { return []; }
}

function loadDailyLogs(agentId) {
  const loaded = [];
  try {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
    for (const dateStr of [yesterday, today]) {
      const logPath = path.join(LOG_DIR, `openclaw-${dateStr}.log`);
      if (fs.existsSync(logPath)) {
        const lines = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
        const agentLines = lines.filter(l => l.includes(`"agentId":"${agentId}"`)).slice(-5);
        if (agentLines.length > 0) loaded.push({ date: dateStr, entries: agentLines.length });
      }
    }
  } catch {}
  return loaded;
}

function loadContextGate(agentId) {
  const result = { success: true, decisionsFreshness: 'missing', loadedFiles: [], errors: [], dailyLogs: [] };
  try {
    // Check decisions freshness
    result.decisionsFreshness = decisionsFreshness();
    
    // Load decisions
    const decisions = loadDecisions(10);
    result.decisionsCount = decisions.length;
    result.decisions = decisions;
    
    // Check agent directory exists
    const agentDir = path.join(AGENTS_ROOT, agentId);
    if (!fs.existsSync(agentDir)) {
      result.errors.push(`Agent directory not found: ${agentDir}`);
      result.success = false;
    } else {
      // Verify critical files
      for (const f of ['SOUL.md', 'NUCLEUS.md']) {
        const fp = path.join(agentDir, f);
        if (fs.existsSync(fp) && fs.statSync(fp).size > 0) {
          result.loadedFiles.push(f);
        } else {
          result.errors.push(`Missing or empty: ${f}`);
        }
      }
    }
    
    // Load daily logs
    result.dailyLogs = loadDailyLogs(agentId);
    
  } catch (e) {
    result.success = false;
    result.errors.push(e.message);
  }
  
  logGate({ agentId, gate: 'context', success: result.success, decisionsFreshness: result.decisionsFreshness, errors: result.errors });
  return result;
}

function buildDecisionsBlock(decisions) {
  if (!decisions || decisions.length === 0) return '';
  return `\n=== DECISIONS LOG (last ${decisions.length} entries) ===\n${decisions.join('\n')}\n=== END DECISIONS LOG ===\n`;
}

function appendDecision(agentId, taskId, decision) {
  try {
    if (!fs.existsSync(DECISIONS_DIR)) fs.mkdirSync(DECISIONS_DIR, { recursive: true });
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const entry = `[${ts}] [${agentId || 'system'}] [${taskId || 'none'}] ${decision}\n`;
    fs.appendFileSync(DECISIONS_PATH, entry);
    logGate({ agentId: agentId || 'system', gate: 'decision_append', taskId, decision: decision.slice(0, 100) });
    return { success: true, path: DECISIONS_PATH };
  } catch (e) {
    return { success: false, path: DECISIONS_PATH, error: e.message };
  }
}

module.exports = { loadContextGate, buildDecisionsBlock, appendDecision, decisionsFreshness, loadDecisions, getIntegrityMode, logGate };
