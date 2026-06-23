#!/usr/bin/env node
/**
 * Daily Cost Digest — queries Notion cost trace DB and posts summary to Slack.
 * Run via PM2 cron or standalone: node cost-digest.js
 *
 * Env vars required:
 *   NOTION_TOKEN — Notion integration token
 *   SLACK_WEBHOOK_URL or FLEET_SLACK_WEBHOOK — Slack incoming webhook for #openclaw-alerts
 */

const COST_TRACE_DB = '36028547-eaa7-813c-8d26-d0fd29c9f575';
const NOTION_TOKEN = process.env.NOTION_TOKEN;
const SLACK_WEBHOOK = process.env.SLACK_WEBHOOK_URL || process.env.FLEET_SLACK_WEBHOOK;

if (!NOTION_TOKEN) { console.error('Missing NOTION_TOKEN'); process.exit(1); }

async function queryNotionCostRows() {
  const now = new Date();
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);

  let allRows = [];
  let cursor = undefined;
  let pages = 0;

  do {
    const body = {
      page_size: 100,
      filter: {
        property: 'Timestamp',
        date: { on_or_after: dayStart.toISOString() }
      },
    };
    if (cursor) body.start_cursor = cursor;

    const res = await fetch(`https://api.notion.com/v1/databases/${COST_TRACE_DB}/query`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error(`Notion API error: ${res.status} ${text.slice(0, 300)}`);
      break;
    }

    const data = await res.json();
    allRows = allRows.concat(data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
    pages++;
    if (pages > 20) break;
  } while (cursor);

  return allRows;
}

function buildDigest(rows) {
  const byAgent = {};
  let totalCost = 0;
  let totalCalls = 0;

  for (const row of rows) {
    const props = row.properties;
    const agent = props['Agent']?.rich_text?.[0]?.text?.content || 'unknown';
    const cost = props['Cost USD']?.number || 0;
    const inputTokens = props['Input Tokens']?.number || 0;
    const outputTokens = props['Output Tokens']?.number || 0;

    if (!byAgent[agent]) byAgent[agent] = { calls: 0, cost: 0, inputTokens: 0, outputTokens: 0 };
    byAgent[agent].calls++;
    byAgent[agent].cost += cost;
    byAgent[agent].inputTokens += inputTokens;
    byAgent[agent].outputTokens += outputTokens;
    totalCost += cost;
    totalCalls++;
  }

  const sorted = Object.entries(byAgent)
    .sort((a, b) => b[1].cost - a[1].cost);

  const date = new Date().toISOString().slice(0, 10);

  let text = `📊 *Fleet Cost Digest — ${date}*\n`;
  text += `Total: *$${totalCost.toFixed(2)}* across *${totalCalls}* calls from *${sorted.length}* agents\n\n`;

  if (sorted.length === 0) {
    text += '_No cost data for today._\n';
    return { text, totalCost, totalCalls, agentCount: 0, topSpenders: [] };
  }

  text += '```\n';
  text += 'Agent                     Calls    Cost     Avg/Call  Tokens\n';
  text += '─'.repeat(70) + '\n';

  const topSpenders = [];
  for (const [agent, data] of sorted.slice(0, 20)) {
    const avgCost = data.calls > 0 ? data.cost / data.calls : 0;
    const totalTokensK = ((data.inputTokens + data.outputTokens) / 1000).toFixed(0);
    text += `${agent.padEnd(26)}${String(data.calls).padStart(5)}   $${data.cost.toFixed(2).padStart(7)}   $${avgCost.toFixed(3).padStart(6)}   ${totalTokensK.padStart(6)}k\n`;
    if (data.cost > 2) topSpenders.push({ agent, cost: data.cost, calls: data.calls });
  }

  if (sorted.length > 20) {
    const rest = sorted.slice(20);
    const restCost = rest.reduce((s, [, d]) => s + d.cost, 0);
    const restCalls = rest.reduce((s, [, d]) => s + d.calls, 0);
    text += `... +${rest.length} more agents`.padEnd(26) + `${String(restCalls).padStart(5)}   $${restCost.toFixed(2).padStart(7)}\n`;
  }

  text += '```\n';

  if (topSpenders.length > 0) {
    text += '\n⚠️ *High-spend agents (>$2/day):*\n';
    for (const s of topSpenders) {
      text += `  • ${s.agent}: $${s.cost.toFixed(2)} (${s.calls} calls)\n`;
    }
  }

  return { text, totalCost, totalCalls, agentCount: sorted.length, topSpenders };
}

async function postToSlack(text) {
  const CHANNEL = process.env.SLACK_BUDGET_CHANNEL_ID || 'C0B6RJVMB0C'; // #openclaw-budgets
  const TOKEN = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  const WEBHOOK = process.env.SLACK_WEBHOOK_URL || process.env.FLEET_SLACK_WEBHOOK;

  // Prefer bot token so we can route to the correct budget channel.
  // Webhook is a fallback only — it is wired to a fixed channel (OpenClaw Fleet)
  // and ignores the CHANNEL variable entirely.
  if (TOKEN) {
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: CHANNEL, text, unfurl_links: false }),
    });
    const data = await res.json();
    if (data.ok) console.log('[DIGEST] Posted to Slack via bot token →', CHANNEL);
    else console.error('[DIGEST] Slack API error:', data.error);
    return;
  }

  if (WEBHOOK) {
    const res = await fetch(WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) console.error(`Slack webhook failed: ${res.status}`);
    else console.log('[DIGEST] Posted to Slack via webhook (channel fixed by webhook config)');
    return;
  }

  console.log('[DIGEST] No SLACK_WEBHOOK or bot token configured — stdout only');
  console.log(text);
}

async function main() {
  console.log('[DIGEST] Querying Notion cost trace DB...');
  const rows = await queryNotionCostRows();
  console.log(`[DIGEST] Found ${rows.length} cost rows for today`);

  const digest = buildDigest(rows);
  console.log(digest.text);

  await postToSlack(digest.text);

  // Also write to a local JSON for monitoring tools
  const fs = require('fs');
  const outPath = '/tmp/openclaw/cost-digest-latest.json';
  try {
    fs.mkdirSync('/tmp/openclaw', { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({
      date: new Date().toISOString().slice(0, 10),
      generated_at: new Date().toISOString(),
      total_cost_usd: digest.totalCost,
      total_calls: digest.totalCalls,
      agent_count: digest.agentCount,
      top_spenders: digest.topSpenders,
    }, null, 2));
    console.log(`[DIGEST] Wrote ${outPath}`);
  } catch (e) {
    console.error(`[DIGEST] Failed to write JSON: ${e.message}`);
  }
}

main().catch(err => {
  console.error('[DIGEST] Fatal:', err);
  process.exit(1);
});
