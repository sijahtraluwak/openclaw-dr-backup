const fs = require("fs");
const https = require("https");

const BUDGET_FILE = "/opt/agent-router/gemini-usage.json";
const MONTHLY_LIMIT_USD = 100;
const PER_AGENT_LIMIT_USD = 50;
const ALERT_THRESHOLDS = [25, 40, 50, 75, 90, 100];

const COST_PER_1M_INPUT  = 0.15;
const COST_PER_1M_OUTPUT = 0.60;
const COST_PER_IMAGE     = 0.039;

function loadUsage() {
  try {
    const data = JSON.parse(fs.readFileSync(BUDGET_FILE, "utf8"));
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    if (data.month !== currentMonth) {
      return { month: currentMonth, totalUsd: 0, agents: {}, calls: 0, alertsSent: [] };
    }
    if (!data.alertsSent) data.alertsSent = [];
    return data;
  } catch {
    return { month: `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}`, totalUsd: 0, agents: {}, calls: 0, alertsSent: [] };
  }
}

function saveUsage(usage) {
  fs.writeFileSync(BUDGET_FILE, JSON.stringify(usage, null, 2));
}

function sendSlackAlert(msg) {
  const token = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  const channel = process.env.SLACK_ALERTS_CHANNEL_ID || 'C0AP3KPBWEB';
  if (!token) { console.log('[GEMINI-BUDGET] No Slack token — alert to stdout:', msg); return; }
  const body = JSON.stringify({ channel, text: msg, unfurl_links: false });
  const req = https.request({
    hostname: 'slack.com', path: '/api/chat.postMessage', method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  }, (res) => { let d=''; res.on('data',c=>d+=c); res.on('end',()=>{ try { const j=JSON.parse(d); if(!j.ok) console.error('[GEMINI-BUDGET] Slack error:', j.error); } catch{} }); });
  req.on('error', e => console.error('[GEMINI-BUDGET] Slack post failed:', e.message));
  req.write(body); req.end();
}

function checkAlerts(usage, agentId) {
  // Fleet-level threshold alerts
  for (const threshold of ALERT_THRESHOLDS) {
    const key = `fleet-$${threshold}`;
    if (usage.totalUsd >= threshold && !usage.alertsSent.includes(key)) {
      usage.alertsSent.push(key);
      sendSlackAlert(`:warning: *Gemini budget alert*: Fleet spend has reached *$${usage.totalUsd.toFixed(2)}* / $${MONTHLY_LIMIT_USD} (${(usage.totalUsd/MONTHLY_LIMIT_USD*100).toFixed(0)}%)\nTop spender: ${Object.entries(usage.agents).sort((a,b)=>b[1].usd-a[1].usd).map(([id,d])=>`${id}: $${d.usd.toFixed(2)}`).slice(0,3).join(', ')}`);
    }
  }
  // Per-agent $25 warning
  const agentUsd = usage.agents[agentId]?.usd || 0;
  const agentKey = `agent-${agentId}-$25`;
  if (agentUsd >= 25 && !usage.alertsSent.includes(agentKey)) {
    usage.alertsSent.push(agentKey);
    sendSlackAlert(`:rotating_light: *Gemini agent alert*: Agent *${agentId}* has spent *$${agentUsd.toFixed(2)}* / $${PER_AGENT_LIMIT_USD} — halfway to cap. ${usage.agents[agentId].calls} calls this month.`);
  }
}

function checkBudget(agentId) {
  const usage = loadUsage();
  if (usage.totalUsd >= MONTHLY_LIMIT_USD) {
    return { allowed: false, reason: `Monthly Gemini budget exhausted: $${usage.totalUsd.toFixed(2)} / $${MONTHLY_LIMIT_USD}` };
  }
  const agentSpend = usage.agents[agentId]?.usd || 0;
  if (agentSpend >= PER_AGENT_LIMIT_USD) {
    return { allowed: false, reason: `Agent ${agentId} Gemini budget exhausted: $${agentSpend.toFixed(2)} / $${PER_AGENT_LIMIT_USD}. Contact Chris.` };
  }
  return { allowed: true, remainingTotal: MONTHLY_LIMIT_USD - usage.totalUsd, remainingAgent: PER_AGENT_LIMIT_USD - agentSpend };
}

function recordUsage(agentId, type, inputTokens, outputTokens) {
  const usage = loadUsage();
  let cost;
  if (type === "image") {
    cost = COST_PER_IMAGE;
  } else {
    cost = ((inputTokens || 0) / 1e6) * COST_PER_1M_INPUT + ((outputTokens || 0) / 1e6) * COST_PER_1M_OUTPUT;
  }
  usage.totalUsd += cost;
  usage.calls++;
  if (!usage.agents[agentId]) usage.agents[agentId] = { usd: 0, calls: 0 };
  usage.agents[agentId].usd += cost;
  usage.agents[agentId].calls++;
  usage.agents[agentId].lastCall = new Date().toISOString();
  checkAlerts(usage, agentId);
  saveUsage(usage);
  return { cost, totalUsd: usage.totalUsd, agentUsd: usage.agents[agentId].usd };
}

module.exports = { checkBudget, recordUsage, loadUsage, MONTHLY_LIMIT_USD, PER_AGENT_LIMIT_USD };
