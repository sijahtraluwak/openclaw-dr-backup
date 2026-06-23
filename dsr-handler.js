#!/usr/bin/env node
// ── CK-610: GDPR Data Subject Request (DSR) Handler ──────────────────────────
// Handles Right-of-Access and Right-of-Erasure requests.
//
// Usage:
//   node dsr-handler.js access  <subject_id>          # produce access report
//   node dsr-handler.js erasure <subject_id> [reason]  # redact & log deletion
//
// <subject_id> is matched against actor_id and any data_fields_accessed that
// contain the subject identifier. Matching is case-insensitive substring.
//
// IMPORTANT: This script does NOT delete data silently. It:
//   1. Scans all audit logs for entries referencing <subject_id>
//   2. For ERASURE: writes an audit entry documenting the erasure request,
//      then redacts PII fields from matched entries (replaces with [REDACTED])
//      while preserving the hash chain's structural integrity (hashes of
//      redacted entries will no longer verify — this is expected and documented).
//   3. Prints a full report of actions taken.
//
// The audit log hash chain will show broken links for redacted entries.
// This is correct behaviour — it proves the data was modified, which is itself
// part of the audit trail under GDPR Art. 17.

'use strict';

const fs   = require('fs');
const path = require('path');
const os   = require('os');

const AUDIT_DIR = process.env.AUDIT_LOG_DIR || '/opt/openclaw/audit';
const PII_FIELDS = ['actor_id', 'target_id', 'data_fields_accessed', 'details'];

// ── Argument parsing ──────────────────────────────────────────────────────────

const [,, mode, subjectId, ...rest] = process.argv;
const reason = rest.join(' ') || 'GDPR Art. 17 erasure request';

if (!['access', 'erasure'].includes(mode) || !subjectId) {
  console.error('Usage: node dsr-handler.js <access|erasure> <subject_id> [reason]');
  process.exit(1);
}

// ── Scan all audit log files ──────────────────────────────────────────────────

function getAllLogFiles() {
  const dirs = [AUDIT_DIR, path.join(AUDIT_DIR, 'archive')];
  const files = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    fs.readdirSync(dir)
      .filter(f => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
      .forEach(f => files.push(path.join(dir, f)));
  }
  return files.sort();
}

function matchesSubject(entry, id) {
  const lower = id.toLowerCase();
  const str   = JSON.stringify(entry).toLowerCase();
  return str.includes(lower);
}

function redactEntry(entry, id) {
  const redacted = JSON.parse(JSON.stringify(entry));
  const lower = id.toLowerCase();

  for (const field of PII_FIELDS) {
    if (!redacted[field]) continue;
    const val = typeof redacted[field] === 'string' ? redacted[field] : JSON.stringify(redacted[field]);
    if (val.toLowerCase().includes(lower)) {
      redacted[field] = typeof redacted[field] === 'string'
        ? redacted[field].replace(new RegExp(id, 'gi'), '[REDACTED]')
        : '[REDACTED]';
    }
  }
  redacted._dsr_redacted = true;
  redacted._dsr_redacted_at = new Date().toISOString();
  redacted._dsr_subject = '[REDACTED]';
  return redacted;
}

// ── Access report ─────────────────────────────────────────────────────────────

function runAccess() {
  const files   = getAllLogFiles();
  const matches = [];

  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (matchesSubject(entry, subjectId)) matches.push({ file: path.basename(file), entry });
      } catch {}
    }
  }

  console.log(`\n=== GDPR Data Subject Access Report ===`);
  console.log(`Subject ID : ${subjectId}`);
  console.log(`Generated  : ${new Date().toISOString()}`);
  console.log(`Files scanned: ${files.length}`);
  console.log(`Entries found: ${matches.length}`);
  console.log(`\n--- Matching Audit Entries ---\n`);

  for (const { file, entry } of matches) {
    console.log(`[${file}] ${entry.timestamp} | ${entry.event_type} | actor=${entry.actor_id} | target=${entry.target_id} | sensitivity=${entry.sensitivity_level}`);
    if (entry.details) console.log(`  details: ${JSON.stringify(entry.details)}`);
  }

  const outFile = path.join(os.tmpdir(), `dsr-access-${subjectId.replace(/[^a-z0-9]/gi, '_')}-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify({ subject_id: subjectId, generated_at: new Date().toISOString(), entries: matches }, null, 2));
  console.log(`\nFull report saved: ${outFile}`);
}

// ── Erasure ───────────────────────────────────────────────────────────────────

function runErasure() {
  const files = getAllLogFiles();
  let totalRedacted = 0;

  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    let changed = false;
    const newLines = lines.map(line => {
      try {
        const entry = JSON.parse(line);
        if (matchesSubject(entry, subjectId)) {
          changed = true;
          totalRedacted++;
          return JSON.stringify(redactEntry(entry, subjectId));
        }
        return line;
      } catch { return line; }
    });

    if (changed) {
      fs.writeFileSync(file, newLines.join('\n') + '\n');
      console.log(`  Redacted entries in: ${path.basename(file)}`);
    }
  }

  // Write an erasure event to today's audit log
  const todayFile = path.join(AUDIT_DIR, `audit-${new Date().toISOString().slice(0,10)}.jsonl`);
  const erasureEvent = {
    schema_version: '1.0.0',
    event_id:       require('crypto').randomUUID(),
    timestamp:      new Date().toISOString(),
    event_type:     'log_archived',
    actor_id:       'dsr-handler',
    target_id:      '[REDACTED-SUBJECT]',
    system_component: 'dsr-handler',
    action_status:  'success',
    details: {
      dsr_type:        'erasure',
      reason,
      entries_redacted: totalRedacted,
      files_scanned:   files.length,
      note:            'GDPR Art. 17 — hash chain will show broken links for redacted entries (expected)',
    },
    previous_hash: '(not chained — standalone DSR event)',
    entry_hash:    '(not chained — standalone DSR event)',
  };
  fs.appendFileSync(todayFile, JSON.stringify(erasureEvent) + '\n');

  console.log(`\n=== GDPR Erasure Complete ===`);
  console.log(`Subject ID     : ${subjectId}`);
  console.log(`Entries redacted: ${totalRedacted}`);
  console.log(`Reason         : ${reason}`);
  console.log(`Erasure logged to: ${path.basename(todayFile)}`);
  console.log(`\nNote: Hash chain will show broken links for redacted entries.`);
  console.log(`This is expected and is itself part of the audit trail (GDPR Art. 17).`);
}

// ── Run ───────────────────────────────────────────────────────────────────────

if (mode === 'access')  runAccess();
if (mode === 'erasure') runErasure();
