#!/usr/bin/env node
// ── CK-2600: Escalation Rate Monitor ────────────────────────────────────────
// Runs every 6 hours via PM2 cron. Reads model-escalations.jsonl and
// total request count from cost-trace JSONL, calculates escalation rate,
// and alerts to Slack if rate exceeds threshold.
//
// Alerts:
//   - Rate > 15%  → warning alert
//   - Rate > 30%  → critical alert
//   - Any single agent escalating > 5 times in window → per-agent alert
//
// Also posts a daily digest at the first run after noon HKT (04:00 UTC).
//
// Cron: every 6h via PM2 (0 */6 * * *)

require("dotenv").config({ path: "/root/.env" });
const fs = require("fs");
const path = require("path");

const ESCALATION_LOG = "/root/openclaw/logs/model-escalations.jsonl";
const COST_TRACE_DIR = "/root/openclaw/logs/cost-trace";
const SLACK_TOKEN = process.env.SLACK_CRANSFORD_BOT_TOKEN;
const SLACK_CHANNEL = "C0AP3KPBWEB"; // #openclaw-errors
const STATE_FILE = "/root/openclaw/logs/escalation-monitor-state.json";

const WARN_RATE = 0.15;   // 15%
const CRIT_RATE = 0.30;   // 30%
const AGENT_THRESHOLD = 5; // per-agent escalations in window
const WINDOW_HOURS = 24;   // look-back window

if (!SLACK_TOKEN) {
  console.error("[ESC-MONITOR] FATAL: SLACK_CRANSFORD_BOT_TOKEN not set");
  process.exit(1);
}

// ── Read escalation log entries within time window ──────────────────────────
function readEscalations(windowMs) {
  if (!fs.existsSync(ESCALATION_LOG)) return [];
  const cutoff = Date.now() - windowMs;
  return fs.readFileSync(ESCALATION_LOG, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(e => e && new Date(e.ts).getTime() > cutoff);
}

// ── Count total API requests in window (from cost-trace JSONL) ──────────────
function countTotalRequests(windowMs) {
  const cutoff = Date.now() - windowMs;
  let count = 0;

  // Check today and yesterday's JSONL files
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  for (const dateStr of [yesterday, today]) {
    const file = path.join(COST_TRACE_DIR, dateStr + ".jsonl");
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (new Date(entry.ts).getTime() > cutoff) count++;
      } catch {}
    }
  }
  return count;
}

// ── Slack alert ─────────────────────────────────────────────────────────────
async function slackAlert(text) {
  const resp = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + SLACK_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      channel: SLACK_CHANNEL,
      text,
      unfurl_links: false,
    }),
  });
  const data = await resp.json();
  if (!data.ok) console.error("[ESC-MONITOR] Slack error:", data.error);
  return data;
}

// ── Load/save state (to avoid duplicate alerts) ─────────────────────────────
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { lastAlertTs: 0, lastDigestDate: "" };
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const windowMs = WINDOW_HOURS * 3600 * 1000;
  const escalations = readEscalations(windowMs);
  const totalRequests = countTotalRequests(windowMs);
  const state = loadState();

  const escCount = escalations.length;
  const rate = totalRequests > 0 ? escCount / totalRequests : 0;

  console.log(`[ESC-MONITOR] ${WINDOW_HOURS}h window: ${escCount} escalations / ${totalRequests} total requests = ${(rate * 100).toFixed(1)}%`);

  // ── Per-agent breakdown ─────────────────────────────────────────────────
  const byAgent = {};
  let totalEscCost = 0;
  for (const e of escalations) {
    byAgent[e.agent] = (byAgent[e.agent] || 0) + 1;
    totalEscCost += e.total_cost_usd || 0;
  }

  // ── Reason breakdown ────────────────────────────────────────────────────
  const byReason = {};
  for (const e of escalations) {
    const r = e.reason || "unknown";
    byReason[r] = (byReason[r] || 0) + 1;
  }

  // ── Rate alerts (suppress if alerted in last 4 hours) ───────────────────
  const alertCooldown = 4 * 3600 * 1000;
  const canAlert = Date.now() - state.lastAlertTs > alertCooldown;

  if (rate >= CRIT_RATE && canAlert && totalRequests >= 10) {
    const agentList = Object.entries(byAgent)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([a, c]) => `${a}: ${c}`)
      .join(", ");
    const reasonList = Object.entries(byReason)
      .sort((a, b) => b[1] - a[1])
      .map(([r, c]) => `${r}: ${c}`)
      .join(", ");

    await slackAlert(
      `:rotating_light: *CK-2600 CRITICAL: Escalation rate ${(rate * 100).toFixed(1)}%*\n` +
      `${escCount}/${totalRequests} requests escalated Haiku→Sonnet in last ${WINDOW_HOURS}h\n` +
      `Extra cost from escalations: $${totalEscCost.toFixed(4)}\n` +
      `Top agents: ${agentList}\n` +
      `Reasons: ${reasonList}\n` +
      `_Action: Review agent-model-config.json — consider moving frequent escalators back to Sonnet permanently_`
    );
    state.lastAlertTs = Date.now();
    console.log("[ESC-MONITOR] CRITICAL alert sent");
  } else if (rate >= WARN_RATE && canAlert && totalRequests >= 10) {
    const reasonList = Object.entries(byReason)
      .sort((a, b) => b[1] - a[1])
      .map(([r, c]) => `${r}: ${c}`)
      .join(", ");

    await slackAlert(
      `:warning: *CK-2600 WARNING: Escalation rate ${(rate * 100).toFixed(1)}%*\n` +
      `${escCount}/${totalRequests} requests escalated Haiku→Sonnet in last ${WINDOW_HOURS}h\n` +
      `Extra cost: $${totalEscCost.toFixed(4)}\n` +
      `Reasons: ${reasonList}\n` +
      `_Monitor — will alert critical if rate exceeds ${(CRIT_RATE * 100).toFixed(0)}%_`
    );
    state.lastAlertTs = Date.now();
    console.log("[ESC-MONITOR] WARNING alert sent");
  }

  // ── Per-agent alerts (agents escalating too often) ──────────────────────
  for (const [agent, count] of Object.entries(byAgent)) {
    if (count >= AGENT_THRESHOLD) {
      await slackAlert(
        `:mag: *CK-2600 Agent Alert*: \`${agent}\` escalated ${count} times in ${WINDOW_HOURS}h\n` +
        `_Consider moving this agent back to Sonnet in agent-model-config.json_`
      );
      console.log(`[ESC-MONITOR] Agent alert: ${agent} = ${count} escalations`);
    }
  }

  // ── Daily digest (first run after noon HKT = 04:00 UTC) ────────────────
  const _now = new Date(), _we = new Date(_now);
  _we.setUTCHours(4, 0, 0, 0);
  if (_we > _now) _we.setUTCDate(_we.getUTCDate() - 1);
  const todayDate = new Date(_we.getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (state.lastDigestDate !== todayDate) {
    const agentList = Object.entries(byAgent)
      .sort((a, b) => b[1] - a[1])
      .map(([a, c]) => `${a}: ${c}`)
      .join(", ");
    const reasonList = Object.entries(byReason)
      .sort((a, b) => b[1] - a[1])
      .map(([r, c]) => `${r}: ${c}`)
      .join(", ");

    const status = escCount === 0 ? ":white_check_mark:" :
                   rate < WARN_RATE ? ":large_green_circle:" :
                   rate < CRIT_RATE ? ":warning:" : ":rotating_light:";

    await slackAlert(
      `${status} *CK-2600 Daily Escalation Digest* — ${todayDate}\n` +
      `Rate: ${(rate * 100).toFixed(1)}% (${escCount}/${totalRequests} requests)\n` +
      `Extra cost from escalations: $${totalEscCost.toFixed(4)}\n` +
      (agentList ? `Agents: ${agentList}\n` : "No escalations in window\n") +
      (reasonList ? `Reasons: ${reasonList}` : "")
    );
    state.lastDigestDate = todayDate;
    console.log("[ESC-MONITOR] Daily digest sent");
  }

  saveState(state);
  console.log("[ESC-MONITOR] Done.");
}

main().catch(err => {
  console.error("[ESC-MONITOR] Fatal:", err.message);
  process.exit(1);
});
