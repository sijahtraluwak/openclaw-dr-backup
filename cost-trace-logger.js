// ── Cost Trace Logger — file-based with daily Notion rollup ──────────────────
// Replaces writeCostTrace (one Notion page per call) with:
//   1. Append to daily JSONL log file (real-time, no Notion API)
//   2. Daily cron rolls up into one Notion DB row per agent per day

const fs = require("fs");
const path = require("path");

const LOG_DIR = "/root/openclaw/logs/cost-trace";

function ensureDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

// OC-030: Extended to accept optional executionMeta for unified fleet observability
// executionMeta shape: { cache_hits, summarisation_count, context_checkpoints, retries, polling_rounds }
function logCost(agentId, totalUsage, modelUsed, costUsd, stopReason, toolRounds, executionMeta) {
  ensureDir();
  const now = new Date();
  const date = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const file = path.join(LOG_DIR, date + ".jsonl");
  const _cacheRead  = totalUsage.cache_read_input_tokens      || 0;
  const _cacheWrite = totalUsage.cache_creation_input_tokens   || 0;
  const _totalInput = (totalUsage.input_tokens || 0) + _cacheRead + _cacheWrite;
  const _em = executionMeta || {};
  const entry = {
    ts: now.toISOString(),
    agent: agentId,
    model: modelUsed || "claude-sonnet-4-6",
    input_tokens: totalUsage.input_tokens || 0,
    output_tokens: totalUsage.output_tokens || 0,
    cache_read_input_tokens:      _cacheRead,
    cache_creation_input_tokens:  _cacheWrite,
    cache_hit_pct: _totalInput > 0 ? parseFloat((_cacheRead / _totalInput * 100).toFixed(1)) : 0,
    cost_usd: parseFloat(costUsd.toFixed(6)),
    tool_rounds: toolRounds || 0,
    stop_reason: stopReason || "end_turn",
    // OC-030: unified fleet execution trace fields
    cache_hits:            _em.cache_hits            ?? 0,
    summarisation_count:   _em.summarisation_count   ?? 0,
    context_checkpoints:   _em.context_checkpoints   ?? 0,
    retries:               _em.retries               ?? 0,
    polling_rounds:        _em.polling_rounds         ?? 0,
    experiment_id:         _em.experiment_id          ?? null,
    experiment_group:      _em.experiment_group       ?? null,
  };
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
}

// ── Daily rollup: aggregate JSONL → one Notion row per agent ─────────────────
async function rollupToNotion(dateStr, notionToken, dbId) {
  const file = path.join(LOG_DIR, dateStr + ".jsonl");
  if (!fs.existsSync(file)) return { error: "no log file for " + dateStr };

  const lines = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
  const entries = lines.map((l) => JSON.parse(l));

  // Aggregate per agent
  const byAgent = {};
  for (const e of entries) {
    if (!byAgent[e.agent]) {
      byAgent[e.agent] = { calls: 0, input: 0, output: 0, cost: 0, models: new Set() };
    }
    const a = byAgent[e.agent];
    a.calls++;
    a.input += e.input_tokens;
    a.output += e.output_tokens;
    a.cost += e.cost_usd;
    a.models.add(e.model);
  }

  const results = [];
  for (const [agent, agg] of Object.entries(byAgent)) {
    const body = JSON.stringify({
      parent: { database_id: dbId },
      properties: {
        Request: { title: [{ text: { content: agent + " | " + dateStr + " | " + agg.calls + " calls" } }] },
        Agent: { rich_text: [{ text: { content: agent } }] },
        Model: { rich_text: [{ text: { content: Array.from(agg.models).join(", ") } }] },
        "Input Tokens": { number: agg.input },
        "Output Tokens": { number: agg.output },
        "Cost USD": { number: parseFloat(agg.cost.toFixed(6)) },
        "Tool Rounds": { number: agg.calls },
        "Stop Reason": { rich_text: [{ text: { content: "daily_rollup" } }] },
        Timestamp: { date: { start: dateStr } },
      },
    });

    const resp = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + notionToken,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: body,
    });
    const result = await resp.json();
    results.push({ agent, status: resp.status, id: result.id || result.message });
  }
  return { date: dateStr, agents: Object.keys(byAgent).length, results };
}

module.exports = { logCost, rollupToNotion };
