#!/usr/bin/env node
// GSTACK Ph1-T5: GBrain health check script
// Validates GBrain wiring for all gbrain-enabled agents.
// Usage: node gbrain-health-check.js [--agent <id>]
// Output: JSON report to stdout + /opt/agent-router/logs/gbrain-health-latest.json

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CAPS_FILE = '/opt/openclaw/agent-capabilities.json';
const OUTPUT_FILE = '/opt/agent-router/logs/gbrain-health-latest.json';
const BUN = '/root/.bun/bin/bun';
const GBRAIN_CLI = '/opt/gbrain/src/cli.ts';

const singleAgent = process.argv.includes('--agent')
  ? process.argv[process.argv.indexOf('--agent') + 1]
  : null;

const caps = JSON.parse(fs.readFileSync(CAPS_FILE, 'utf8'));

const gbrainAgents = Object.keys(caps)
  .filter(k => k !== '_meta' && caps[k] && caps[k].gbrain === true)
  .filter(k => !singleAgent || k === singleAgent)
  .sort();

console.error('[HEALTH] Checking ' + gbrainAgents.length + ' gbrain-enabled agent(s)...');

function checkGbrain() {
  try {
    const result = execSync(
      BUN + ' run ' + GBRAIN_CLI + ' query "health check ping"',
      { cwd: '/opt/gbrain', timeout: 20000, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    return { success: true, output: result.trim().slice(0, 100) };
  } catch (e) {
    return { success: false, error: (e.stderr || e.message || '').slice(0, 200) };
  }
}

// Run a single CLI check (the brain is shared, so one check validates the CLI path)
const cliCheck = checkGbrain();

const report = {
  generated_at: new Date().toISOString(),
  gbrain_cli_healthy: cliCheck.success,
  gbrain_cli_error: cliCheck.success ? null : cliCheck.error,
  total_agents_checked: gbrainAgents.length,
  agents: []
};

let okCount = 0;
let errCount = 0;

for (const agentId of gbrainAgents) {
  const agentDir = '/root/rag/agents/' + agentId;
  const hasNucleus = fs.existsSync(agentDir + '/NUCLEUS.md');
  const hasDir = fs.existsSync(agentDir);

  // Check if context page exists by trying to read it
  let contextPageExists = false;
  if (cliCheck.success) {
    try {
      const ctx = execSync(
        BUN + ' run ' + GBRAIN_CLI + ' get openclaw/' + agentId + '-context',
        { cwd: '/opt/gbrain', timeout: 15000, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
      );
      contextPageExists = ctx.trim().length > 0;
    } catch {
      contextPageExists = false;
    }
  }

  const healthy = cliCheck.success && hasDir && hasNucleus;
  const entry = {
    agent_id: agentId,
    gbrain_enabled: true,
    gbrain_health: healthy ? 'ok' : 'error',
    agent_dir_exists: hasDir,
    nucleus_exists: hasNucleus,
    context_page_exists: contextPageExists,
    error_message: null
  };

  if (!hasDir) entry.error_message = 'Agent directory missing: ' + agentDir;
  else if (!hasNucleus) entry.error_message = 'NUCLEUS.md missing in ' + agentDir;
  else if (!cliCheck.success) entry.error_message = 'GBrain CLI unhealthy: ' + cliCheck.error;

  if (healthy) okCount++;
  else errCount++;

  report.agents.push(entry);
}

report.summary = {
  ok: okCount,
  error: errCount,
  agents_without_context_page: report.agents.filter(a => !a.context_page_exists).length
};

// Write report
const reportJson = JSON.stringify(report, null, 2);
console.log(reportJson);

// Ensure logs dir exists
const logDir = path.dirname(OUTPUT_FILE);
if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
fs.writeFileSync(OUTPUT_FILE, reportJson);
console.error('[HEALTH] Report saved to ' + OUTPUT_FILE);
console.error('[HEALTH] Result: ' + okCount + ' ok, ' + errCount + ' error, ' +
  report.summary.agents_without_context_page + ' without context page');
