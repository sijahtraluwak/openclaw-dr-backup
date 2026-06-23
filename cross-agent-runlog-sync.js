#!/usr/bin/env node
// ── CK-607: Cross-Agent RunLog Sync Worker ───────────────────────────────────
// Reads new entries from cross-agent-messages.jsonl → writes to Notion Audit DB
// Runs as PM2 cron job every 2 minutes. Idempotent via cursor file.

require('dotenv').config({ path: '/root/.env' });
const fs = require('fs');
const https = require('https');
const path = require('path');

const LOG_FILE    = '/var/log/openclaw/cross-agent-messages.jsonl';
const CURSOR_FILE = '/var/log/openclaw/.runlog-sync-cursor';
const ERROR_LOG   = '/var/log/openclaw/runlog-sync-errors.log';
const AUDIT_DB_ID = process.env.AUDIT_NOTION_DB_ID || '9be05b5c-bb5f-418a-806d-e67b6f08b534';
const NOTION_TOKEN = process.env.NOTION_TOKEN;
const BATCH_SIZE  = 10;

function logError(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { fs.appendFileSync(ERROR_LOG, line); } catch (e) { console.error(line); }
}

function readCursor() {
  try { return parseInt(fs.readFileSync(CURSOR_FILE, 'utf8').trim(), 10) || 0; }
  catch (e) { return 0; }
}

function writeCursor(offset) {
  fs.writeFileSync(CURSOR_FILE, String(offset));
}

function notionCreate(entry) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      parent: { database_id: AUDIT_DB_ID },
      properties: {
        Name:             { title: [{ text: { content: `${entry.fromAgent} → ${entry.toAgent} [${entry.messageType}]` } }] },
        Event_Type:       { select: { name: 'cross_agent_message' } },
        Event_ID:         { rich_text: [{ text: { content: entry.messageId || '' } }] },
        Actor_ID:         { rich_text: [{ text: { content: entry.fromAgent || '' } }] },
        Actor_Type:       { select: { name: 'agent' } },
        Target_ID:        { rich_text: [{ text: { content: entry.toAgent || '' } }] },
        Target_Type:      { select: { name: 'agent' } },
        Correlation_ID:   { rich_text: [{ text: { content: entry.correlationId || '' } }] },
        Summary:          { rich_text: [{ text: { content: `${entry.event}: ${entry.messageType} | task=${entry.taskId || 'none'} | status=${entry.status}` } }] },
        Action_Status:    { select: { name: entry.status === 'delivered' ? 'success' : (entry.status === 'failed' ? 'failure' : 'pending') } },
        Sensitivity_Level:{ select: { name: 'internal' } },
        System_Component: { rich_text: [{ text: { content: 'cross-agent-comms' } }] },
        Schema_Version:   { rich_text: [{ text: { content: '1.0' } }] },
        Timestamp:        { date: { start: entry.ts || new Date().toISOString() } },
      },
    });

    const req = https.request({
      hostname: 'api.notion.com',
      path: '/v1/pages',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 15000,
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
        } else {
          reject(new Error(`Notion ${res.statusCode}: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Notion timeout')); });
    req.write(body);
    req.end();
  });
}

async function main() {
  if (!NOTION_TOKEN) {
    logError('NOTION_TOKEN not set — aborting');
    process.exit(1);
  }
  if (!fs.existsSync(LOG_FILE)) {
    console.log('[runlog-sync] No log file yet, nothing to sync');
    process.exit(0);
  }

  const cursor = readCursor();
  const stat = fs.statSync(LOG_FILE);
  if (stat.size <= cursor) {
    console.log('[runlog-sync] No new entries');
    process.exit(0);
  }

  // Read new bytes from cursor
  const fd = fs.openSync(LOG_FILE, 'r');
  const buf = Buffer.alloc(stat.size - cursor);
  fs.readSync(fd, buf, 0, buf.length, cursor);
  fs.closeSync(fd);

  const lines = buf.toString('utf8').split('\n').filter(l => l.trim());
  const entries = [];
  for (const line of lines) {
    try { entries.push(JSON.parse(line)); } catch (e) { /* skip malformed */ }
  }

  // Only sync CREATED and DELIVERED events (not duplicated validation failures)
  const syncable = entries.filter(e => e.event === 'CREATED' || e.event === 'DELIVERED');
  const batch = syncable.slice(0, BATCH_SIZE);

  console.log(`[runlog-sync] ${entries.length} new entries, ${syncable.length} syncable, processing ${batch.length}`);

  let synced = 0;
  for (const entry of batch) {
    try {
      const result = await notionCreate(entry);
      synced++;
      console.log(`[runlog-sync] Synced: ${entry.messageId} (${entry.event})`);
    } catch (err) {
      logError(`Failed to sync ${entry.messageId}: ${err.message}`);
      // Stop batch on first failure — don't advance cursor past unsynced entries
      break;
    }
  }

  if (synced > 0 || syncable.length === 0) {
    // Advance cursor to end of file (we processed or skipped everything)
    writeCursor(stat.size);
    console.log(`[runlog-sync] Cursor advanced to ${stat.size} (synced ${synced})`);
  }
}

main().catch(err => {
  logError(`Unhandled: ${err.message}`);
  process.exit(1);
});
