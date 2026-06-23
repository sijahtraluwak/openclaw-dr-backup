'use strict';
// runwayCostTracker.js — Runway credit tracking for fleet cost management
//
// Uses GET /v1/organization for live balance (the only balance endpoint Runway exposes).
// Logs each generation to the fleet cost-trace JSONL so it appears in daily digests.
//
// Credit costs (empirically derived 2026-06-06, 10,000 start → 9,864 after 2 images + 2 videos):
//   gen4.5 video  5s  ≈  60 credits  ($0.576)
//   gen4.5 video 10s  ≈ 120 credits  ($1.152)
//   gen4_turbo   5s  ≈  60 credits  ($0.576)
//   gen4_turbo  10s  ≈ 120 credits  ($1.152)
//   gen3a_turbo  5s  ≈  25 credits  ($0.240)
//   gen3a_turbo 10s  ≈  50 credits  ($0.480)
//   gen4_image        ≈   8 credits  ($0.077)
//
// A "30s video" = 6 × 5s clips at gen4.5 ≈ 360 credits = $3.46
// Adjust CREDITS_PER_30S_VIDEO if you switch to a different default model.

const https = require('https');
const fs    = require('fs');
const path  = require('path');

const RUNWAY_HOST     = 'api.dev.runwayml.com';
const RUNWAY_VERSION  = '2024-11-06';

// Credit purchase record
const PURCHASE_DATE    = '2026-06-06';   // date credits were bought
const PURCHASE_CREDITS = 10000;
const PURCHASE_USD     = 96.00;

const CREDITS_START   = PURCHASE_CREDITS;
const COST_PER_CREDIT = PURCHASE_USD / PURCHASE_CREDITS;  // 0.0096

// Credits for one 5s clip at each model (used for estimation)
const CREDITS_PER_CLIP = {
  'gen4.5':        60,
  'gen4_turbo':    60,
  'gen3a_turbo':   25,
  'kling3.0_pro':  50,
  'seedance2':     50,
  'veo3.1':        75,
  'gen4_image':     8,
  'gen4_image_turbo': 5,
};

// API max is 10s per generation — use that as the capacity unit
const CREDITS_PER_10S_VIDEO = CREDITS_PER_CLIP['gen4.5'] * 2; // 120

const COST_LOG_DIR = '/root/openclaw/logs/cost-trace';

function getApiKey() { return process.env.RUNWAY_API_KEY; }

// ── Live balance from Runway API ──────────────────────────────────────────────
async function fetchBalance() {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new Promise((resolve) => {
    const h = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-Runway-Version': RUNWAY_VERSION
    };
    const req = https.request({ hostname: RUNWAY_HOST, path: '/v1/organization', method: 'GET', headers: h }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const p = JSON.parse(d);
          resolve(p.creditBalance != null ? p.creditBalance : null);
        } catch (e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

// ── Estimated credits for a generation ───────────────────────────────────────
function estimateCredits(model, durationSecs, type) {
  if (type === 'image') return CREDITS_PER_CLIP[model] || CREDITS_PER_CLIP['gen4_image'];
  const perClip = CREDITS_PER_CLIP[model] || CREDITS_PER_CLIP['gen4.5'];
  return Math.round(perClip * (durationSecs / 5));
}

// ── Log to fleet cost-trace JSONL ────────────────────────────────────────────
function logRunwayCost(agentId, model, type, durationSecs, creditsUsed) {
  try {
    if (!fs.existsSync(COST_LOG_DIR)) fs.mkdirSync(COST_LOG_DIR, { recursive: true });
    const date = new Date().toISOString().slice(0, 10);
    const file = path.join(COST_LOG_DIR, date + '.jsonl');
    const entry = {
      ts: new Date().toISOString(),
      agent: agentId,
      model: `runway:${model}`,
      service: 'runway',
      generation_type: type,         // 'video' | 'image'
      duration_secs: durationSecs || null,
      credits_used: creditsUsed,
      cost_usd: parseFloat((creditsUsed * COST_PER_CREDIT).toFixed(4)),
      // Pad with zeros so cost-digest rollup doesn't choke on missing token fields
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      tool_rounds: 0,
      stop_reason: 'generation_complete',
    };
    fs.appendFileSync(file, JSON.stringify(entry) + '\n');
    console.log(`[RUNWAY-COST:${agentId}] Logged ${creditsUsed} credits ($${entry.cost_usd}) for ${model} ${type}`);
  } catch (e) {
    console.error(`[RUNWAY-COST] log error: ${e.message}`);
  }
}

// ── Burn rate + top agents from historical logs ───────────────────────────────
function getLogStats() {
  try {
    if (!fs.existsSync(COST_LOG_DIR)) return { creditsPerDay: 0, topAgents: [], daysTracked: 0 };
    const files = fs.readdirSync(COST_LOG_DIR).filter(f => f.endsWith('.jsonl')).sort();
    const agentTotals = {};
    let totalCredits = 0;
    let firstDate = null;
    for (const file of files) {
      try {
        const lines = fs.readFileSync(path.join(COST_LOG_DIR, file), 'utf8').split('\n');
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const e = JSON.parse(line);
            if (e.service !== 'runway') continue;
            const cr = e.credits_used || 0;
            totalCredits += cr;
            if (!firstDate) firstDate = new Date(e.ts);
            agentTotals[e.agent || 'unknown'] = (agentTotals[e.agent || 'unknown'] || 0) + cr;
          } catch (_) {}
        }
      } catch (_) {}
    }
    if (!firstDate || totalCredits === 0) return { creditsPerDay: 0, topAgents: [], daysTracked: 0 };
    const daysTracked = Math.max(1, Math.round((Date.now() - firstDate.getTime()) / 86400000));
    const creditsPerDay = totalCredits / daysTracked;
    const topAgents = Object.entries(agentTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([agent, credits]) => ({ agent, credits }));
    return { creditsPerDay, topAgents, daysTracked };
  } catch (e) {
    console.error('[RUNWAY-COST] getLogStats error:', e.message);
    return { creditsPerDay: 0, topAgents: [], daysTracked: 0 };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatPurchaseDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const days = Math.round((Date.now() - d.getTime()) / 86400000);
  const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const ago = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `${label} (${ago})`;
}

// ── Summary string for Slack notifications ───────────────────────────────────
async function getCostSummary(agentId, model, type, durationSecs, taskRef) {
  const estimated = estimateCredits(model, durationSecs, type);
  logRunwayCost(agentId, model, type, durationSecs, estimated);

  const genUsd   = (estimated * COST_PER_CREDIT).toFixed(2);
  const label    = taskRef || agentId;
  const taskLine = type === 'image'
    ? `This task \`${label}\` cost ${estimated} credits (~$${genUsd}) · ${model} image`
    : `This task \`${label}\` cost ${estimated} credits (~$${genUsd}) · ${model} ${durationSecs}s video`;

  const balance = await fetchBalance();
  if (balance == null) {
    return [
      `💳 *Runway credits*`,
      `Purchased ${PURCHASE_CREDITS.toLocaleString()} credits for $${PURCHASE_USD} on ${formatPurchaseDate(PURCHASE_DATE)}`,
      taskLine,
    ].join('\n');
  }

  const spent    = CREDITS_START - balance;
  const spentUsd = (spent * COST_PER_CREDIT).toFixed(2);
  const balUsd   = (balance * COST_PER_CREDIT).toFixed(2);
  const vidsLeft = Math.floor(balance / CREDITS_PER_10S_VIDEO);

  const { creditsPerDay, topAgents, daysTracked } = getLogStats();
  const daysLeft = creditsPerDay > 0 ? Math.round(balance / creditsPerDay) : null;

  const lines = [
    `💳 *Runway credits*`,
    `Purchased ${PURCHASE_CREDITS.toLocaleString()} credits for $${PURCHASE_USD} on ${formatPurchaseDate(PURCHASE_DATE)}`,
    taskLine,
    `*Balance remaining:* ${balance.toLocaleString()} credits ($${balUsd}) · ~${vidsLeft} × 10s videos left`,
    `*Total spent:* ${spent.toLocaleString()} credits ($${spentUsd}) over ${daysTracked} days`,
  ];

  if (creditsPerDay > 0) {
    const burnUsd = (creditsPerDay * COST_PER_CREDIT).toFixed(2);
    lines.push(`*Burn rate:* ~${Math.round(creditsPerDay)} cr/day ($${burnUsd}/day) · ~${daysLeft} days left`);
  }

  if (topAgents.length > 0) {
    lines.push(`*Top agents:* ${topAgents.map(a => `${a.agent} (${a.credits.toLocaleString()}cr $${(a.credits * COST_PER_CREDIT).toFixed(2)})`).join(' · ')}`);
  }

  return lines.join('\n');
}

module.exports = { getCostSummary, fetchBalance, estimateCredits, logRunwayCost, getLogStats, CREDITS_PER_10S_VIDEO, COST_PER_CREDIT };
