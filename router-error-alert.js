// router-error-alert.js — fires Slack alert to #openclaw-errors on router failures
// Uses native fetch (Node 18+) and SLACK_CRANSFORD_BOT_TOKEN from env

const SLACK_CHANNEL = 'C0AP3KPBWEB'; // #openclaw-errors

// Only alert on these categories — skip user-caused and transient provider issues
const ALERT_CATEGORIES = new Set([
  'internal_error',
  'auth_error',
  'network_error',
  'tool_loop_crash',
]);

async function sendRouterErrorAlert({ agentId, phase, lastTool, errorCategory, errorDetail, corrId }) {
  if (!ALERT_CATEGORIES.has(errorCategory)) return;
  const token = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  if (!token) return;

  const lines = [
    `⚠️  *OpenClaw26 Router Error*`,
    `• Agent:    \`${agentId || 'unknown'}\``,
    `• Phase:    \`${phase || 'unknown'}\``,
    lastTool   ? `• Last tool: \`${lastTool}\`` : null,
    corrId && corrId !== 'none' ? `• Corr:     \`${corrId}\`` : null,
    `• Category: \`${errorCategory}\``,
    `• Detail:   ${(errorDetail || 'no detail').slice(0, 300)}`,
    `• Fix:      \`pm2 logs agent-router --lines 40\``,
  ].filter(Boolean).join('\n');

  try {
    const resp = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ channel: SLACK_CHANNEL, text: lines }),
    });
    const body = await resp.json();
    if (!body.ok) console.error('[SLACK_ALERT] post failed:', body.error);
  } catch (e) {
    console.error('[SLACK_ALERT] fetch error:', e.message);
  }
}

module.exports = { sendRouterErrorAlert };
