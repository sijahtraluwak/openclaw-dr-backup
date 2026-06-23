// ── CK-610: Audit Log Roller ──────────────────────────────────────────────────
// Runs nightly (02:00 UTC) via PM2 cron_restart.
// 1. Finds JSONL logs older than today.
// 2. Logs a log_rolled event to the CURRENT day's file for each rolled file.
// 3. Moves files older than 12 months to /opt/openclaw/audit/archive/.
// 4. Logs a log_archived event when a file is archived.
// 5. Exits 0 when done (PM2 cron_restart will relaunch next night).

'use strict';

const fs   = require('fs');
const path = require('path');

const AUDIT_DIR   = process.env.AUDIT_LOG_DIR   || '/opt/openclaw/audit';
const ARCHIVE_DIR = path.join(AUDIT_DIR, 'archive');
const SEVEN_YEARS_MS  = 7 * 365.25 * 24 * 60 * 60 * 1000;
const TWELVE_MONTHS_MS = 12 * 30 * 24 * 60 * 60 * 1000;

// Minimal inline logger — avoids circular dep with audit-logger.js singleton
const { auditLogger } = require('./audit-logger');

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

async function run() {
  auditLogger.init();

  const today = todayStr();
  const files = fs.readdirSync(AUDIT_DIR).filter(f => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f));

  let rolled = 0;
  let archived = 0;
  let purged = 0;

  for (const file of files) {
    const dateStr = file.replace('audit-', '').replace('.jsonl', '');
    if (dateStr >= today) continue; // skip today's active file

    const filePath  = path.join(AUDIT_DIR, file);
    const stat      = fs.statSync(filePath);
    const ageMs     = Date.now() - stat.mtimeMs;

    // Purge files older than 7 years
    if (ageMs > SEVEN_YEARS_MS) {
      auditLogger.log({
        event_type:  'log_archived',
        actor_id:    'audit-roller',
        target_id:   file,
        details:     { reason: 'PURGED: exceeded 7-year retention', file, date: dateStr },
        action_status: 'success',
      });
      fs.unlinkSync(filePath);
      purged++;
      continue;
    }

    // Archive files older than 12 months
    if (ageMs > TWELVE_MONTHS_MS) {
      fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
      const dest = path.join(ARCHIVE_DIR, file);
      fs.renameSync(filePath, dest);
      auditLogger.log({
        event_type:  'log_archived',
        actor_id:    'audit-roller',
        target_id:   file,
        details:     { reason: 'ARCHIVED: older than 12 months', file, date: dateStr, archive_path: dest },
        action_status: 'success',
      });
      archived++;
      continue;
    }

    // Log a rolled event for all other past-day files (marks them as processed)
    auditLogger.log({
      event_type:  'log_rolled',
      actor_id:    'audit-roller',
      target_id:   file,
      details:     { file, date: dateStr, size_bytes: stat.size, age_days: Math.floor(ageMs / 86400000) },
      action_status: 'success',
    });
    rolled++;
  }

  auditLogger._flushSync();
  console.log(`[audit-roller] Done. rolled=${rolled} archived=${archived} purged=${purged}`);
  process.exit(0);
}

run().catch(err => {
  console.error('[audit-roller] FATAL:', err.message);
  process.exit(1);
});
