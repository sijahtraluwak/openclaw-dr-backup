#!/usr/bin/env node
/**
 * tavily-cron.js — Daily cron for Tavily credit management
 * Runs: cycle reset check, Notion sync, burn check with Slack alerts
 * Schedule: daily at 06:00 UTC via PM2 cron or system cron
 */
try { require('dotenv').config({ path: '/opt/openclaw.env' }); } catch {}

const credits = require('./tavily-credits');

(async () => {
  console.log('[tavily-cron] Starting daily credit management run...');
  const ts = new Date().toISOString();

  // 1. Check and reset any expired cycles
  console.log('[tavily-cron] Checking cycle resets...');
  credits.checkAndResetCycles();

  // 2. Sync all agents to Notion
  console.log('[tavily-cron] Syncing to Notion...');
  await credits.syncAllToNotion();

  // 3. Run burn check (alerts underutilized agents near end of month)
  console.log('[tavily-cron] Running burn check...');
  const burnAgents = await credits.runBurnCheck();
  console.log(`[tavily-cron] Burn check: ${burnAgents.length} agents flagged`);

  // 4. Fleet summary
  const summary = credits.getFleetSummary();
  const totalUsed = summary.reduce((s, a) => s + a.used, 0);
  const totalCap = summary.reduce((s, a) => s + a.total, 0);
  console.log(`[tavily-cron] Fleet: ${totalUsed}/${totalCap} credits used (${Math.round(totalUsed/totalCap*100)}%), ${summary.length} agents tracked`);

  console.log(`[tavily-cron] Complete at ${ts}`);
})().catch(e => {
  console.error('[tavily-cron] Fatal:', e);
  process.exit(1);
});
