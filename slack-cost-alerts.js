// slack-cost-alerts.js — CK-FLEET-COST-002 Slack alerting for fleet cost-control events
//
// SETUP: Set OPENCLAW_COST_WEBHOOK in the runtime environment.
//   Example: OPENCLAW_COST_WEBHOOK=https://hooks.slack.com/services/T.../B.../...
//   Recommended channel: #openclaw-cost-events
//   If the env var is absent, all alerts are silently suppressed — no crash, no error.
//
// Usage:
//   const costAlerts = require('./slack-cost-alerts');
//   costAlerts.costEventAlert('prompt_cache_applied', { agent: 'cransford', model: 'claude-haiku-4-5-20251001' });

'use strict';

const https = require('https');
const url   = require('url');

const WEBHOOK_URL   = process.env.OPENCLAW_COST_WEBHOOK || '';
const TIMEOUT_MS    = 4000;   // max wait for webhook response
const THROTTLE_MS   = 30 * 60 * 1000; // 30 minutes between same-key sends

// Throttle state — in-memory per process lifetime
const _sentKeys   = new Set();   // tracks all keys ever sent (first-activation detection)
const _lastSentMs = new Map();   // key → timestamp of last send

// ── postToSlack ───────────────────────────────────────────────────────────────
// Fire-and-forget POST to the configured Slack webhook.
// Returns a Promise that resolves when done; never rejects — errors go to console.
function postToSlack(payload) {
  if (!WEBHOOK_URL) return Promise.resolve();

  const body = JSON.stringify({
    username:   'OpenClaw Cost Sentinel',
    icon_emoji: ':chart_with_downwards_trend:',
    ...payload,
  });

  return new Promise(function(resolve) {
    let parsedUrl;
    try { parsedUrl = url.parse(WEBHOOK_URL); } catch (e) {
      console.error('[slack-cost-alerts] Invalid OPENCLAW_COST_WEBHOOK URL:', e.message);
      return resolve();
    }

    const req = https.request({
      hostname: parsedUrl.hostname,
      path:     parsedUrl.path,
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout:  TIMEOUT_MS,
    }, function(res) {
      res.resume(); // drain response body
      resolve();
    });

    req.on('timeout', function() {
      console.warn('[slack-cost-alerts] webhook timeout after', TIMEOUT_MS, 'ms');
      req.destroy();
      resolve();
    });
    req.on('error', function(e) {
      console.warn('[slack-cost-alerts] webhook error:', e.message);
      resolve();
    });

    req.write(body);
    req.end();
  });
}

// ── _shouldSend ───────────────────────────────────────────────────────────────
// Returns true if this key should be sent now (first activation or throttle expired).
function _shouldSend(key) {
  const now = Date.now();
  if (!_sentKeys.has(key)) {
    // First activation for this key — always send
    _sentKeys.add(key);
    _lastSentMs.set(key, now);
    return true;
  }
  const last = _lastSentMs.get(key) || 0;
  if ((now - last) >= THROTTLE_MS) {
    _lastSentMs.set(key, now);
    return true;
  }
  // Throttled
  console.log(JSON.stringify({ event: 'slack_alert_suppressed', key, reason: 'throttled' }));
  return false;
}

// ── costEventAlert ────────────────────────────────────────────────────────────
// Build a human-readable Slack message for each cost-control event type and send it.
// fields: the event fields (agent, tool, action, model, file, etc.)
function costEventAlert(eventName, fields) {
  if (!WEBHOOK_URL) return; // no webhook configured — silent no-op

  const f = fields || {};
  let key, text;

  switch (eventName) {
    case 'prompt_cache_applied':
      key  = 'prompt_cache_applied:' + f.agent;
      text = '⚡ Prompt caching active for *' + f.agent + '* on ' + (f.model || 'unknown model') + '. Static system prompt was sent in cacheable form to reduce repeated input-token cost.';
      break;

    case 'tool_result_processed':
      key  = 'tool_result_processed:' + f.agent + ':' + f.tool + ':' + f.action;
      if (f.action === 'summarised') {
        text = '🔍 Tool result summarised for *' + f.agent + '* (' + f.tool + '). Rough size: ~' + f.original_tokens_est + ' tokens → compact summary added to keep context small and future calls cheaper.';
      } else {
        text = 'ℹ️ Tool result passed through for *' + f.agent + '* (' + f.tool + '). Result was small (~' + f.original_tokens_est + ' tokens), so no summarisation was needed.';
      }
      break;

    case 'context_compressed':
      key  = 'context_compressed:' + f.agent;
      text = '🧠 Context compressed for *' + f.agent + '*. Prior history was ~' + f.prior_context_tokens_est + ' tokens and was collapsed into a compact digest (~' + f.digest_tokens_est + ' tokens) to reduce future API cost.';
      break;

    case 'vault_read_guard':
      key  = 'vault_read_guard:' + f.agent + ':' + f.file + ':' + f.action;
      if (f.action === 'cache_hit') {
        text = '📦 Vault re-read skipped for *' + f.agent + '*. File `' + f.file + '` was already in context, so we avoided an extra tool/API round.';
      } else {
        text = '📥 Vault file loaded for *' + f.agent + '*: `' + f.file + '`. First read this session; repeated reads of the same file will now be skipped.';
      }
      break;

    case 'session_skipped':
      key  = 'session_skipped:' + f.agent;
      text = '⏰ Scheduled session skipped for *' + f.agent + '*. Daily automated-session cap was reached, preventing extra cost while leaving normal user-triggered conversations unaffected.';
      break;

    default:
      return; // unknown event — ignore
  }

  if (!_shouldSend(key)) return;

  // Fire-and-forget — don't await; never blocks the caller
  postToSlack({ text }).catch(function() {});
}

// ── sendTestAlert ─────────────────────────────────────────────────────────────
// Send a one-time startup confirmation. Called once from deployment script.
function sendTestAlert() {
  return postToSlack({
    text: '🧪 OpenClaw cost alerting is live. Slack notifications for prompt caching, summarisation, context compression, vault re-read prevention, and session caps are now enabled.'
  });
}

module.exports = { postToSlack, costEventAlert, sendTestAlert };
