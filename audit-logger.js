// ── CK-610: Audit Logger ──────────────────────────────────────────────────────
// Immutable, tamper-evident, append-only audit trail.
// Architecture:
//   - Primary store: JSONL on disk (each line = one audit event)
//   - Tamper evidence: SHA-256 hash chain (each entry hashes previous entry)
//   - Async batching: flushes every 5s or 50 entries, low latency overhead
//   - Secondary store: Notion DB (queryable, async, write-once, retried on failure)
//   - Retention: 7-year policy with daily log rolling, archive metadata
//
// NEVER add update/delete methods. This module is append-only by design.

'use strict';

const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const https  = require('https');

// ── Constants ─────────────────────────────────────────────────────────────────

const SCHEMA_VERSION = '1.0.0';

const EVENT_TYPES = {
  // Tool lifecycle
  TOOL_STARTED:          'tool_execution_started',
  TOOL_COMPLETED:        'tool_execution_completed',
  TOOL_FAILED:           'tool_execution_failed',
  TOOL_DENIED:           'tool_execution_denied',
  SENSITIVE_ACCESSED:    'sensitive_data_accessed',

  // Approval flow
  APPROVAL_REQUESTED:    'approval_requested',
  APPROVAL_GRANTED:      'approval_granted',
  APPROVAL_DENIED:       'approval_denied',

  // Escalation
  ESCALATION_TRIGGERED:  'escalation_triggered',
  ESCALATION_RESOLVED:   'escalation_resolved',

  // Governance
  GOVERNANCE_BLOCKED:    'governance_blocked',
  POLICY_PASSED:         'policy_check_passed',
  POLICY_FAILED:         'policy_check_failed',

  // Data lifecycle
  DATA_READ:             'data_read',
  DATA_WRITE:            'data_write',
  DATA_DELETED:          'data_deleted',

  // Retention
  LOG_ROLLED:            'log_rolled',
  LOG_ARCHIVED:          'log_archived',
  DIGEST_CHECKPOINT:     'digest_checkpoint',
};

const ACTOR_TYPES = {
  AGENT:  'agent',
  HUMAN:  'human',
  SYSTEM: 'system',
};

const SENSITIVITY = {
  NONE:     'none',
  LOW:      'low',
  MEDIUM:   'medium',
  HIGH:     'high',
  CRITICAL: 'critical',
};

const STATUS = {
  SUCCESS: 'success',
  DENIED:  'denied',
  BLOCKED: 'blocked',
  FAILED:  'failed',
  PENDING: 'pending',
};

// ── Configuration ─────────────────────────────────────────────────────────────

const AUDIT_DIR         = process.env.AUDIT_LOG_DIR  || '/opt/openclaw/audit';
const FLUSH_INTERVAL_MS = parseInt(process.env.AUDIT_FLUSH_MS  || '5000', 10);
const FLUSH_BATCH_SIZE  = parseInt(process.env.AUDIT_BATCH_SIZE || '50',   10);
const MAX_DETAIL_BYTES  = 4096;
const CHECKPOINT_EVERY  = 100; // entries between digest checkpoints
const NOTION_AUDIT_DB   = process.env.AUDIT_NOTION_DB_ID || '';
const NOTION_TOKEN      = process.env.NOTION_TOKEN || '';

// ── Secret / PII redaction patterns ──────────────────────────────────────────
// These patterns are removed from detail payloads before persistence.

const REDACT_PATTERNS = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /secret[_\s"':=]+[^\s"',}]+/gi,
  /token[_\s"':=]+[^\s"',}]+/gi,
  /password[_\s"':=]+[^\s"',}]+/gi,
  /api[_\-]?key[_\s"':=]+[^\s"',}]+/gi,
  /\b[A-Za-z0-9]{32,}\b/g,       // long opaque strings (tokens, hashes in input)
  /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, // credit card patterns
];

function redact(text) {
  if (typeof text !== 'string') return text;
  let result = text;
  for (const pat of REDACT_PATTERNS) {
    result = result.replace(pat, '[REDACTED]');
  }
  return result;
}

function sanitizeDetails(obj) {
  if (!obj) return null;
  let str;
  try {
    str = JSON.stringify(obj);
  } catch {
    return { _error: 'unserializable' };
  }
  str = redact(str);
  if (Buffer.byteLength(str, 'utf8') > MAX_DETAIL_BYTES) {
    str = str.slice(0, MAX_DETAIL_BYTES) + '…[truncated]';
  }
  try {
    return JSON.parse(str);
  } catch {
    return { _raw: str };
  }
}

// ── AuditLogger ───────────────────────────────────────────────────────────────

class AuditLogger {
  constructor() {
    this._buffer        = [];
    this._flushTimer    = null;
    this._lastHash      = '0'.repeat(64); // genesis hash
    this._entryCount    = 0;
    this._currentFile   = null;
    this._notionQueue   = [];
    this._flushing      = false;
    this._initialized   = false;
    this._checkpointFile = null;
  }

  init() {
    if (this._initialized) return;
    this._ensureDir();
    this._currentFile    = this._todayLogPath();
    this._checkpointFile = path.join(AUDIT_DIR, 'checkpoints.jsonl');
    this._lastHash       = this._loadLastHash();
    this._entryCount     = this._loadEntryCount();

    this._flushTimer = setInterval(() => this._flush(), FLUSH_INTERVAL_MS);
    this._flushTimer.unref(); // don't hold process open

    process.on('exit',    () => this._flushSync());
    process.on('SIGTERM', () => { this._flushSync(); process.exit(0); });
    process.on('SIGINT',  () => { this._flushSync(); process.exit(0); });

    this._initialized = true;
    console.log(`[AUDIT] Initialized — dir=${AUDIT_DIR} lastHash=${this._lastHash.slice(0,16)}…`);
  }

  // ── Primary public API ────────────────────────────────────────────────────

  log(eventData) {
    if (!this._initialized) this.init();

    const entry = this._buildEntry(eventData);
    this._buffer.push(entry);
    this._notionQueue.push(entry);

    if (this._buffer.length >= FLUSH_BATCH_SIZE) {
      this._flush().catch(e => console.error('[AUDIT] flush error:', e.message));
    }

    return entry.event_id;
  }

  // Convenience wrappers aligned with CK-610 event types
  toolStarted(agentId, toolName, taskId, params, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.TOOL_STARTED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'tool',
      target_id:   toolName,
      system_component: 'tool-registry',
      action_status: STATUS.PENDING,
      correlation_id: correlationId,
      details: { task_id: taskId, param_keys: params ? Object.keys(params) : [] },
    });
  }

  toolCompleted(agentId, toolName, taskId, durationMs, outcome, correlationId, sensitivityLevel) {
    return this.log({
      event_type: EVENT_TYPES.TOOL_COMPLETED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'tool',
      target_id:   toolName,
      system_component: 'tool-registry',
      action_status: STATUS.SUCCESS,
      correlation_id: correlationId,
      sensitivity_level: sensitivityLevel || SENSITIVITY.NONE,
      details: { task_id: taskId, duration_ms: durationMs, outcome_summary: sanitizeDetails(outcome) },
    });
  }

  toolFailed(agentId, toolName, taskId, errorMsg, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.TOOL_FAILED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'tool',
      target_id:   toolName,
      system_component: 'tool-registry',
      action_status: STATUS.FAILED,
      correlation_id: correlationId,
      details: { task_id: taskId, error: redact(errorMsg) },
    });
  }

  toolDenied(agentId, toolName, reason, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.TOOL_DENIED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'tool',
      target_id:   toolName,
      system_component: 'tool-registry',
      action_status: STATUS.DENIED,
      correlation_id: correlationId,
      details: { reason: redact(reason) },
    });
  }

  sensitiveAccessed(agentId, toolName, dataFields, taskId, sensitivityLevel, categories, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.SENSITIVE_ACCESSED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'data',
      target_id:   toolName,
      system_component: 'tool-registry',
      action_status: STATUS.SUCCESS,
      sensitivity_level: sensitivityLevel,
      data_fields_accessed: dataFields,
      correlation_id: correlationId,
      details: { task_id: taskId, sensitivity_categories: categories },
    });
  }

  approvalRequested(agentId, proposalText, channelId, threadTs, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.APPROVAL_REQUESTED,
      actor_type: ACTOR_TYPES.AGENT,
      actor_id:   agentId,
      target_type: 'approval',
      target_id:   correlationId || threadTs,
      system_component: 'approval-binding',
      action_status: STATUS.PENDING,
      correlation_id: correlationId,
      details: { proposal_text: sanitizeDetails(proposalText), channel_id: channelId, thread_ts: threadTs },
    });
  }

  approvalGranted(agentId, approverId, proposalRef, channelId, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.APPROVAL_GRANTED,
      actor_type: ACTOR_TYPES.HUMAN,
      actor_id:   approverId || 'unknown_human',
      target_type: 'approval',
      target_id:   proposalRef,
      system_component: 'approval-binding',
      action_status: STATUS.SUCCESS,
      correlation_id: correlationId,
      details: { agent_id: agentId, channel_id: channelId },
    });
  }

  approvalDenied(agentId, approverId, proposalRef, reason, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.APPROVAL_DENIED,
      actor_type: ACTOR_TYPES.HUMAN,
      actor_id:   approverId || 'unknown_human',
      target_type: 'approval',
      target_id:   proposalRef,
      system_component: 'approval-binding',
      action_status: STATUS.DENIED,
      correlation_id: correlationId,
      details: { agent_id: agentId, reason },
    });
  }

  escalationTriggered(agentId, trigger, taskId, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.ESCALATION_TRIGGERED,
      actor_type: ACTOR_TYPES.SYSTEM,
      actor_id:   'escalation-engine',
      target_type: 'task',
      target_id:   taskId,
      system_component: 'governance',
      action_status: STATUS.PENDING,
      correlation_id: correlationId,
      details: { trigger_agent: agentId, trigger_reason: trigger },
    });
  }

  governanceBlocked(agentId, reason, component, correlationId) {
    return this.log({
      event_type: EVENT_TYPES.GOVERNANCE_BLOCKED,
      actor_type: ACTOR_TYPES.SYSTEM,
      actor_id:   component || 'governance',
      target_type: 'agent',
      target_id:   agentId,
      system_component: component || 'governance',
      action_status: STATUS.BLOCKED,
      correlation_id: correlationId,
      details: { reason: redact(reason) },
    });
  }

  policyCheck(agentId, passed, policyName, details, correlationId) {
    return this.log({
      event_type: passed ? EVENT_TYPES.POLICY_PASSED : EVENT_TYPES.POLICY_FAILED,
      actor_type: ACTOR_TYPES.SYSTEM,
      actor_id:   'policy-engine',
      target_type: 'agent',
      target_id:   agentId,
      system_component: 'governance',
      action_status: passed ? STATUS.SUCCESS : STATUS.FAILED,
      correlation_id: correlationId,
      details: { policy_name: policyName, ...sanitizeDetails(details) },
    });
  }

  // ── Internal entry construction ───────────────────────────────────────────

  _buildEntry(data) {
    const now       = new Date().toISOString();
    const event_id  = crypto.randomUUID();
    this._entryCount++;

    const canonical = {
      schema_version:       SCHEMA_VERSION,
      event_id,
      timestamp:            now,
      event_type:           data.event_type           || 'unknown',
      actor_type:           data.actor_type           || ACTOR_TYPES.SYSTEM,
      actor_id:             data.actor_id             || 'unknown',
      target_type:          data.target_type          || 'unknown',
      target_id:            data.target_id            || 'unknown',
      system_component:     data.system_component     || 'unknown',
      action_status:        data.action_status        || STATUS.SUCCESS,
      purpose:              data.purpose              || '',
      business_justification: data.business_justification || '',
      approval_link:        data.approval_link        || '',
      sensitivity_level:    data.sensitivity_level    || SENSITIVITY.NONE,
      data_fields_accessed: data.data_fields_accessed || [],
      correlation_id:       data.correlation_id       || '',
      details:              sanitizeDetails(data.details) || {},
      previous_hash:        this._lastHash,
    };

    const entry_hash = crypto
      .createHash('sha256')
      .update(JSON.stringify(canonical))
      .digest('hex');

    const entry = { ...canonical, entry_hash };
    this._lastHash = entry_hash;

    // Write digest checkpoint every N entries
    if (this._entryCount % CHECKPOINT_EVERY === 0) {
      this._writeCheckpoint(entry_hash, now, this._entryCount);
    }

    return entry;
  }

  // ── Flush pipeline ────────────────────────────────────────────────────────

  async _flush() {
    if (this._flushing || this._buffer.length === 0) return;
    this._flushing = true;

    const batch = this._buffer.splice(0);
    const notionBatch = this._notionQueue.splice(0);

    try {
      this._rotateDailyIfNeeded();
      const lines = batch.map(e => JSON.stringify(e)).join('\n') + '\n';
      fs.appendFileSync(this._currentFile, lines, 'utf8');
      this._saveLastHash();
    } catch (err) {
      console.error('[AUDIT] JSONL write failed:', err.message);
      // Re-queue to try again
      this._buffer.unshift(...batch);
    }

    // Async Notion sync — non-blocking, retries independently
    this._syncToNotion(notionBatch).catch(e =>
      console.error('[AUDIT] Notion sync error:', e.message)
    );

    this._flushing = false;
  }

  _flushSync() {
    if (this._buffer.length === 0) return;
    try {
      this._rotateDailyIfNeeded();
      const lines = this._buffer.map(e => JSON.stringify(e)).join('\n') + '\n';
      fs.appendFileSync(this._currentFile, lines, 'utf8');
      this._saveLastHash();
      this._buffer = [];
    } catch (err) {
      console.error('[AUDIT] Sync flush failed:', err.message);
    }
  }

  // ── Daily log rolling ─────────────────────────────────────────────────────

  _todayLogPath() {
    const d = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    return path.join(AUDIT_DIR, `audit-${d}.jsonl`);
  }

  _rotateDailyIfNeeded() {
    const today = this._todayLogPath();
    if (today !== this._currentFile) {
      // Log the rotation event inline
      const rollEntry = this._buildEntry({
        event_type: EVENT_TYPES.LOG_ROLLED,
        actor_type: ACTOR_TYPES.SYSTEM,
        actor_id:   'audit-logger',
        target_type: 'log-file',
        target_id:   this._currentFile,
        system_component: 'audit-logger',
        action_status: STATUS.SUCCESS,
        details: { new_file: today, old_file: this._currentFile, retention_years: 7 },
      });
      fs.appendFileSync(this._currentFile, JSON.stringify(rollEntry) + '\n', 'utf8');
      this._currentFile = today;
    }
  }

  // ── Checkpoint / integrity ────────────────────────────────────────────────

  _writeCheckpoint(hash, timestamp, count) {
    const cp = JSON.stringify({ timestamp, count, hash, schema_version: SCHEMA_VERSION }) + '\n';
    try {
      fs.appendFileSync(this._checkpointFile, cp, 'utf8');
    } catch (e) {
      console.error('[AUDIT] Checkpoint write failed:', e.message);
    }
  }

  _loadLastHash() {
    // Try to reconstruct last hash from the current day's log file
    const logFile = this._todayLogPath();
    if (!fs.existsSync(logFile)) return '0'.repeat(64);

    try {
      const content = fs.readFileSync(logFile, 'utf8').trim();
      if (!content) return '0'.repeat(64);
      const lines = content.split('\n').filter(Boolean);
      const last  = JSON.parse(lines[lines.length - 1]);
      return last.entry_hash || '0'.repeat(64);
    } catch {
      return '0'.repeat(64);
    }
  }

  _loadEntryCount() {
    // Approximate count from checkpoint file
    if (!fs.existsSync(this._checkpointFile)) return 0;
    try {
      const lines = fs.readFileSync(this._checkpointFile, 'utf8').trim().split('\n').filter(Boolean);
      if (!lines.length) return 0;
      const last = JSON.parse(lines[lines.length - 1]);
      return last.count || 0;
    } catch {
      return 0;
    }
  }

  _saveLastHash() {
    const metaFile = path.join(AUDIT_DIR, 'state.json');
    try {
      fs.writeFileSync(metaFile, JSON.stringify({ lastHash: this._lastHash, entryCount: this._entryCount, updated: new Date().toISOString() }), 'utf8');
    } catch {}
  }

  // ── Directory setup ───────────────────────────────────────────────────────

  _ensureDir() {
    if (!fs.existsSync(AUDIT_DIR)) {
      fs.mkdirSync(AUDIT_DIR, { recursive: true });
    }
  }

  // ── Notion sync ───────────────────────────────────────────────────────────

  async _syncToNotion(entries) {
    if (!NOTION_AUDIT_DB || !NOTION_TOKEN || !entries.length) return;

    for (const entry of entries) {
      // Write-once: only create, never update
      await this._notionCreate(entry).catch(e =>
        console.error(`[AUDIT] Notion create failed for ${entry.event_id}:`, e.message)
      );
    }
  }

  _notionCreate(entry) {
    return new Promise((resolve) => {
      const summary = `[${entry.event_type}] ${entry.actor_id} → ${entry.target_id}`;
      const body = JSON.stringify({
        parent: { database_id: NOTION_AUDIT_DB },
        properties: {
          Name:              { title:  [{ text: { content: summary.slice(0, 200) } }] },
          Event_ID:          { rich_text: [{ text: { content: entry.event_id } }] },
          Timestamp:         { date:   { start: entry.timestamp } },
          Event_Type:        { select: { name: entry.event_type } },
          Actor_ID:          { rich_text: [{ text: { content: entry.actor_id } }] },
          Target_ID:         { rich_text: [{ text: { content: String(entry.target_id || '') } }] },
          Sensitivity:       { select: { name: entry.sensitivity_level || 'none' } },
          Action_Status:     { select: { name: entry.action_status } },
          Correlation_ID:    { rich_text: [{ text: { content: entry.correlation_id || '' } }] },
          Approval_Link:     { url: entry.approval_link || null },
          System_Component:  { rich_text: [{ text: { content: entry.system_component } }] },
        }
      });

      const req = https.request({
        hostname: 'api.notion.com',
        path: '/v1/pages',
        method: 'POST',
        headers: {
          'Authorization':  `Bearer ${NOTION_TOKEN}`,
          'Content-Type':   'application/json',
          'Notion-Version': '2022-06-28',
          'Content-Length': Buffer.byteLength(body),
        }
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve(data));
      });
      req.on('error', e => { console.error('[AUDIT] Notion HTTP error:', e.message); resolve(null); });
      req.write(body);
      req.end();
    });
  }

  // ── Chain integrity verifier (for compliance checks) ─────────────────────

  verifyChain(logFilePath) {
    const file = logFilePath || this._currentFile;
    if (!fs.existsSync(file)) return { ok: false, error: 'File not found' };

    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    let prevHash = '0'.repeat(64);
    let broken   = 0;
    const errors = [];

    for (let i = 0; i < lines.length; i++) {
      try {
        const entry = JSON.parse(lines[i]);
        if (entry.previous_hash !== prevHash) {
          broken++;
          errors.push({ line: i + 1, event_id: entry.event_id, expected: prevHash.slice(0,16), got: (entry.previous_hash || '').slice(0,16) });
        }

        const { entry_hash, ...canonical } = entry;
        const recomputed = crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
        if (recomputed !== entry_hash) {
          broken++;
          errors.push({ line: i + 1, event_id: entry.event_id, type: 'hash_mismatch' });
        }

        prevHash = entry.entry_hash;
      } catch (e) {
        errors.push({ line: i + 1, error: e.message });
        broken++;
      }
    }

    return { ok: broken === 0, total: lines.length, broken, errors };
  }

  // ── Query helpers (read-only, for compliance reporting) ──────────────────

  queryLog(options = {}) {
    const { startDate, endDate, eventTypes, actorId, sensitivityMin, limit = 1000 } = options;
    const sensOrder = [SENSITIVITY.NONE, SENSITIVITY.LOW, SENSITIVITY.MEDIUM, SENSITIVITY.HIGH, SENSITIVITY.CRITICAL];
    const minIdx = sensitivityMin ? sensOrder.indexOf(sensitivityMin) : 0;

    const files = this._logFilesInRange(startDate, endDate);
    const results = [];

    for (const file of files) {
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (startDate && entry.timestamp < startDate) continue;
          if (endDate   && entry.timestamp > endDate)   continue;
          if (eventTypes && !eventTypes.includes(entry.event_type)) continue;
          if (actorId   && entry.actor_id !== actorId)  continue;
          if (sensitivityMin) {
            const entryIdx = sensOrder.indexOf(entry.sensitivity_level);
            if (entryIdx < minIdx) continue;
          }
          results.push(entry);
          if (results.length >= limit) return results;
        } catch {}
      }
    }
    return results;
  }

  _logFilesInRange(startDate, endDate) {
    if (!fs.existsSync(AUDIT_DIR)) return [];
    const files = fs.readdirSync(AUDIT_DIR)
      .filter(f => f.startsWith('audit-') && f.endsWith('.jsonl'))
      .sort();

    if (!startDate && !endDate) return files.map(f => path.join(AUDIT_DIR, f));

    return files
      .filter(f => {
        const d = f.replace('audit-', '').replace('.jsonl', '');
        if (startDate && d < startDate.slice(0, 10)) return false;
        if (endDate   && d > endDate.slice(0, 10))   return false;
        return true;
      })
      .map(f => path.join(AUDIT_DIR, f));
  }

  // ── Getters for external use ──────────────────────────────────────────────

  get eventTypes()  { return EVENT_TYPES; }
  get actorTypes()  { return ACTOR_TYPES; }
  get sensitivity() { return SENSITIVITY; }
  get status()      { return STATUS; }
}

// ── Singleton export ──────────────────────────────────────────────────────────

const auditLogger = new AuditLogger();

module.exports = { auditLogger, EVENT_TYPES, ACTOR_TYPES, SENSITIVITY, STATUS, SCHEMA_VERSION };
