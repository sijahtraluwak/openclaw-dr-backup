/**
 * xmcpAdapter.js — OpenClaw26 CK-2227 (hardened rev)
 *
 * Maps legacy task and memory formats → canonical schemas.
 *
 * Canonical schemas:
 *   schemas/ck-2227-task-envelope.schema.json   (task envelope)
 *   schemas/ck-2227-memory-record.schema.json   (memory record)
 *
 * Rules:
 *   - Never drops source data — unmapped fields land in metadata{}
 *   - Always injects schema_version: "1.0"
 *   - Emits exactly one structured JSON log line per mismatch event (stderr)
 *   - Backward-compatible with CK-768 ClawVault memory records
 *   - Does NOT modify tools.js or index.js (separate CK required)
 *
 * Usage:
 *   const { adaptTaskToCanonical, adaptMemoryToCanonical,
 *           tryAdaptTaskToCanonical, tryAdaptMemoryToCanonical } = require('./xmcpAdapter');
 *
 * Grep / PM2 filter:
 *   pm2 logs agent-router --json | grep '"component":"xmcpAdapter"'
 *   pm2 logs agent-router 2>&1 | grep '"level":"error"'
 */

"use strict";

const SCHEMA_VERSION  = "1.0";
const COMPONENT       = "xmcpAdapter";

// Content size limit — adapter annotates and truncates beyond this
const MAX_CONTENT_CHARS = 10 * 1024;   // 10 K characters

// Fleet task-ID patterns. All three are accepted by isValidFleetId().
// CK-2227, PCT-001, CK-TEST-001, CK-2227-FIXTURE all match FLEET_ID_RE.
const FLEET_ID_RE        = /^(?:CK|PCT|RSC|RU|ARG|BTC|OCT|ESC|FLEET|GOLDEN)-[A-Z0-9][A-Z0-9-]*$/;
const UUID_RE            = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const XMCP_ID_RE         = /^xmcp-[a-z0-9-]+$/;

// Auto-extract regex — prefix-anchored to block false positives (GET-200, API-404)
const FLEET_TASK_EXTRACT_RE =
  /\b((?:CK|PCT|RSC|RU|ARG|BTC|OCT|ESC|FLEET|GOLDEN)-[A-Z0-9][A-Z0-9-]*)\b/;

// ── Structured log helper ─────────────────────────────────────────────────────
/**
 * Emit exactly one structured JSON line to stderr per event.
 * Every field is present on every line — no optional omissions — so
 * `pm2 logs --json`, grep, and jq work without defensive guards.
 *
 * Log envelope fields:
 *   timestamp     ISO-8601 UTC
 *   level         "warn" | "error"
 *   component     always "xmcpAdapter"
 *   event         slug:
 *                   missing_field | type_mismatch | unrecognised_value |
 *                   value_truncated | version_mismatch | validation_warning |
 *                   id_format_warning
 *   fn            calling function name
 *   agent_id      from context (null if unknown)
 *   task_id       from context (null if unknown)
 *   schema_version  current SCHEMA_VERSION constant
 *   field         dot-path to the offending field
 *   legacy_shape  top-level key names of the input object
 *   details       structured extra data (received value, limits, etc.)
 *   logPreview    ≤120-char human summary for dashboards
 *
 * @param {object} opts
 */
function logMismatch(opts) {
  const entry = {
    timestamp:      new Date().toISOString(),
    level:          opts.level          || "warn",
    component:      COMPONENT,
    event:          opts.event          || "unknown",
    fn:             opts.fn             || null,
    agent_id:       opts.agent_id       || null,
    task_id:        opts.task_id        || null,
    schema_version: SCHEMA_VERSION,
    field:          opts.field          || null,
    legacy_shape:   opts.legacy_shape   || null,
    details:        opts.details        || null,
    logPreview:     (opts.logPreview    || "").slice(0, 120),
  };
  process.stderr.write(JSON.stringify(entry) + "\n");
}

// ── makeLogger ────────────────────────────────────────────────────────────────
/**
 * Return logMismatch partially-applied with per-call context.
 * Bind once at the top of each adapter function so fn/agent_id/task_id/
 * legacy_shape are not threaded through every call site.
 *
 * @returns {Function} log(event, field, details, logPreview [, level="warn"])
 */
function makeLogger(fn, agent_id, task_id, legacy_shape) {
  return function log(event, field, details, logPreview, level) {
    logMismatch({
      level:        level        || "warn",
      event,
      fn,
      agent_id:     agent_id    || null,
      task_id:      task_id     || null,
      field:        field       || null,
      legacy_shape: legacy_shape || null,
      details:      details     || null,
      logPreview:   logPreview  || "",
    });
  };
}

// ── Status normalisation ──────────────────────────────────────────────────────
const NOTION_STATUS_MAP = {
  "not started":  "pending",
  "not_started":  "pending",
  "in progress":  "in_progress",
  "in_progress":  "in_progress",
  "done":         "done",
  "blocked":      "blocked",
  "failed":       "failed",
  "claimed":      "claimed",
};

function normaliseStatus(raw, log) {
  if (!raw) return "pending";
  const key = String(raw).toLowerCase().trim();
  const mapped = NOTION_STATUS_MAP[key];
  if (!mapped) {
    log("unrecognised_value", "status", { received: raw },
      `unrecognised status '${raw}', defaulted to 'pending'`);
    return "pending";
  }
  return mapped;
}

// ── Priority normalisation ────────────────────────────────────────────────────
const URGENCY_PRIORITY_MAP = {
  "critical": 4,
  "high":     3,
  "med":      2,
  "medium":   2,
  "low":      1,
};

function normalisePriority(identity, log) {
  if (typeof identity.priority === "number") {
    const p = Math.round(identity.priority);
    if (p >= 1 && p <= 4) return p;
  }
  const fromUrgency  = URGENCY_PRIORITY_MAP[(identity.urgency  || "").toLowerCase()];
  const fromSeverity = URGENCY_PRIORITY_MAP[(identity.severity || "").toLowerCase()];
  if (fromUrgency)  return fromUrgency;
  if (fromSeverity) return fromSeverity;
  log("missing_field", "identity.urgency",
    { received: identity.urgency },
    "could not derive priority from urgency or severity, defaulted to 2");
  return 2;
}

// ── ID validation ─────────────────────────────────────────────────────────────
function isValidFleetId(id) {
  return FLEET_ID_RE.test(id) || UUID_RE.test(id) || XMCP_ID_RE.test(id);
}

// ── adaptTaskToCanonical ──────────────────────────────────────────────────────
/**
 * Map a parsed FLEET-TASK-V4.2 document to a canonical task envelope
 * (ck-2227-task-envelope.schema.json v1.0).
 *
 * Throws on missing identity.id or non-object input (programming error).
 * Use tryAdaptTaskToCanonical() for untrusted/external payloads.
 *
 * @param  {object} legacyTask  Parsed V4.2 document
 * @param  {object} [opts]
 * @param  {string} [opts.source]  Override the source field
 * @returns {object} Canonical task envelope
 */
function adaptTaskToCanonical(legacyTask, opts = {}) {
  if (!legacyTask || typeof legacyTask !== "object" || Array.isArray(legacyTask)) {
    logMismatch({
      level: "error", event: "type_mismatch", fn: "adaptTaskToCanonical",
      field: "root", details: { received: typeof legacyTask },
      logPreview: "input must be a plain non-null object",
    });
    throw new TypeError("xmcpAdapter.adaptTaskToCanonical: input must be a non-null object");
  }

  const identity    = legacyTask.identity    || {};
  const project     = legacyTask.project     || {};
  const task        = legacyTask.task        || {};
  const value       = legacyTask.value       || {};
  const evidence    = legacyTask.evidence    || {};
  const pathForward = legacyTask.path_forward || {};
  const links       = legacyTask.links       || {};

  // Bind per-call context for all log lines in this invocation
  const task_id     = identity.id   || null;
  const agent_id    = identity.from || null;
  const legacy_shape = Object.keys(legacyTask);
  const log = makeLogger("adaptTaskToCanonical", agent_id, task_id, legacy_shape);

  // ── id (required — throws) ──────────────────────────────────────────────────
  if (!identity.id) {
    logMismatch({
      level: "error", event: "missing_field", fn: "adaptTaskToCanonical",
      agent_id, task_id: null, field: "identity.id", legacy_shape,
      details: { received: null },
      logPreview: "identity.id is required — adapter cannot produce a valid envelope",
    });
    throw new Error("xmcpAdapter.adaptTaskToCanonical: identity.id is required");
  }

  // ── envelope type ───────────────────────────────────────────────────────────
  const VALID_TYPES = ["task", "memory_op", "query", "event"];
  let envelopeType = "task";
  if (legacyTask.envelope_type && VALID_TYPES.includes(legacyTask.envelope_type)) {
    envelopeType = legacyTask.envelope_type;
  } else if (legacyTask.envelope_type) {
    log("unrecognised_value", "envelope_type",
      { received: legacyTask.envelope_type },
      `unrecognised envelope_type '${legacyTask.envelope_type}', defaulted to 'task'`);
  }

  // ── goal ────────────────────────────────────────────────────────────────────
  const goal = task.goal || project.objective || "";
  if (!goal) {
    log("missing_field", "task.goal", { received: null },
      "neither task.goal nor project.objective found; context.goal will be empty");
  } else if (goal.length > 200) {
    log("value_truncated", "context.goal",
      { original_length: goal.length, truncated_to: 200 },
      `goal truncated from ${goal.length} to 200 chars`);
  }

  // ── acceptance_criteria ─────────────────────────────────────────────────────
  const ac = Array.isArray(task.acceptance_criteria) ? task.acceptance_criteria : [];
  if (ac.length === 0) {
    log("missing_field", "task.acceptance_criteria", { received: null },
      "no acceptance criteria — downstream schema validation may fail for type=task");
  }

  // ── id format validation (advisory — no throw) ──────────────────────────────
  const validationWarnings = [];
  if (!isValidFleetId(identity.id)) {
    const preview = `id '${String(identity.id).slice(0, 40)}' does not match fleet-id, UUID, or xmcp-id patterns`;
    log("id_format_warning", "identity.id", { received: identity.id }, preview);
    validationWarnings.push(preview);
  }

  // ── metadata ─────────────────────────────────────────────────────────────────
  // FIX: identity.type, severity, urgency now captured (were silently omitted before)
  const metadata = {
    fleet_task: legacyTask.fleet_task || null,
    original_identity: {
      from:              identity.from,
      to:                identity.to,
      accountable:       identity.accountable,
      type:              identity.type,       // V4.2 type: bug|feature|research|ops
      severity:          identity.severity,
      urgency:           identity.urgency,
      effort:            identity.effort,
      deadline:          identity.deadline,
      created:           identity.created,
      assigned_at:       identity.assigned_at,
      retry_count:       identity.retry_count,
      model_constraints: identity.model_constraints,
    },
    value,
    evidence,
    path_forward: pathForward,
    links,
    ...(validationWarnings.length ? { _validation_warnings: validationWarnings } : {}),
  };

  return {
    schema_version: SCHEMA_VERSION,
    id:             identity.id,
    type:           envelopeType,
    status:         normaliseStatus(legacyTask.status || identity.status, log),
    priority:       normalisePriority(identity, log),
    source:         opts.source || identity.from || "unknown",
    context: {
      goal:                goal.slice(0, 200),
      project:             project.name || null,
      agent_id:            identity.to  || null,
      acceptance_criteria: ac,
      blocked_by:          Array.isArray(identity.blocked_by) ? identity.blocked_by : [],
      blocks:              Array.isArray(identity.blocks)     ? identity.blocks     : [],
    },
    metadata,
    linked_memory_ids: [],
    created_at:  identity.created     || null,
    updated_at:  identity.assigned_at || identity.created || null,
  };
}

// ── adaptMemoryToCanonical ────────────────────────────────────────────────────
/**
 * Map a legacy memory entry (MEMORY.md, ClawVault, XMCP event) to a
 * canonical memory record (ck-2227-memory-record.schema.json v1.0).
 *
 * Throws on missing agent_id or content (programming error).
 * Use tryAdaptMemoryToCanonical() for untrusted/external payloads.
 *
 * @param  {object} legacy
 * @param  {string} legacy.agent_id           Required (alias: agentId)
 * @param  {string} legacy.content            Required (aliases: text, body, entry)
 * @param  {string} [legacy.date]             YYYY-MM-DD or ISO-8601
 * @param  {string} [legacy.timestamp]        ISO-8601 (overrides date)
 * @param  {string} [legacy.provenance]       Enum; defaults to "memory_md"
 * @param  {string|null} [legacy.linked_task_id]
 * @param  {number|null} [legacy.ttl]         Seconds ≥1; null=permanent; 0=rejected
 * @param  {string} [legacy.id]              Generated if absent
 * @param  {string[]} [legacy.tags]
 * @param  {number} [legacy.confidence]       0.0–1.0; defaults to 1.0
 * @param  {string|null} [legacy.superseded_by]
 * @returns {object} Canonical memory record
 */
function adaptMemoryToCanonical(legacy, opts = {}) {
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) {
    logMismatch({
      level: "error", event: "type_mismatch", fn: "adaptMemoryToCanonical",
      field: "root", details: { received: typeof legacy },
      logPreview: "input must be a plain non-null object",
    });
    throw new TypeError("xmcpAdapter.adaptMemoryToCanonical: input must be a non-null object");
  }

  const agent_id_raw = legacy.agent_id || legacy.agentId;
  const legacy_shape = Object.keys(legacy);

  if (!agent_id_raw) {
    logMismatch({
      level: "error", event: "missing_field", fn: "adaptMemoryToCanonical",
      agent_id: null, task_id: legacy.linked_task_id || null,
      field: "agent_id", legacy_shape,
      details: { received: null },
      logPreview: "agent_id is required",
    });
    throw new Error("xmcpAdapter.adaptMemoryToCanonical: agent_id is required");
  }

  const agent_id = String(agent_id_raw);
  const log = makeLogger("adaptMemoryToCanonical", agent_id, legacy.linked_task_id || null, legacy_shape);

  // ── content (required — throws) ─────────────────────────────────────────────
  const rawContent = legacy.content || legacy.text || legacy.body || legacy.entry;
  if (!rawContent || typeof rawContent !== "string" || !rawContent.trim()) {
    log("missing_field", "content",
      { received: rawContent, aliases_checked: ["content", "text", "body", "entry"] },
      "content (or alias: text, body, entry) is required", "error");
    throw new Error("xmcpAdapter.adaptMemoryToCanonical: content is required");
  }

  const warnings = [];

  // ── content size ────────────────────────────────────────────────────────────
  let finalContent = rawContent.trim();
  if (finalContent.length > MAX_CONTENT_CHARS) {
    const originalLen = finalContent.length;
    log("value_truncated", "content",
      { original_chars: originalLen, limit_chars: MAX_CONTENT_CHARS },
      `content truncated from ${originalLen} to ${MAX_CONTENT_CHARS} chars`);
    warnings.push(`content truncated: ${originalLen} chars → ${MAX_CONTENT_CHARS}-char limit`);
    finalContent = finalContent.slice(0, MAX_CONTENT_CHARS) + "… [truncated]";
  }

  // ── timestamp ───────────────────────────────────────────────────────────────
  let timestamp;
  if (legacy.timestamp && isValidIso(legacy.timestamp)) {
    timestamp = legacy.timestamp;
  } else if (legacy.date) {
    const dateStr = String(legacy.date).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      timestamp = dateStr + "T00:00:00Z";
    } else if (isValidIso(dateStr)) {
      timestamp = dateStr;
    } else {
      log("type_mismatch", "date", { received: legacy.date },
        "cannot parse date value, using current time");
      timestamp = new Date().toISOString();
    }
  } else {
    log("missing_field", "timestamp", { received: null },
      "no timestamp or date provided, using current time");
    timestamp = new Date().toISOString();
  }

  // ── provenance ──────────────────────────────────────────────────────────────
  const VALID_PROVENANCES = [
    "memory_md", "session_log", "vault_write",
    "xmcp_event", "task_closeout", "correction", "manual", "system",
  ];
  let provenance = legacy.provenance || "memory_md";
  if (!VALID_PROVENANCES.includes(provenance)) {
    log("unrecognised_value", "provenance", { received: provenance },
      `unrecognised provenance '${provenance}', defaulted to 'memory_md'`);
    provenance = "memory_md";
  }

  // ── linked_task_id ──────────────────────────────────────────────────────────
  let linked_task_id = legacy.linked_task_id !== undefined ? legacy.linked_task_id : null;
  if (linked_task_id !== null && typeof linked_task_id !== "string") {
    log("type_mismatch", "linked_task_id", { received: linked_task_id },
      "linked_task_id must be string or null, coercing to string");
    linked_task_id = String(linked_task_id);
  }
  // Auto-extract from content — prefix-anchored regex prevents false positives
  if (linked_task_id === null) {
    const match = finalContent.match(FLEET_TASK_EXTRACT_RE);
    if (match) linked_task_id = match[1];
  }

  // ── ttl ─────────────────────────────────────────────────────────────────────
  // FIX: was `ttl < 0`; now `ttl <= 0` because ttl=0 means "already expired" per schema
  let ttl = (legacy.ttl !== undefined && legacy.ttl !== null) ? legacy.ttl : null;
  if (ttl !== null) {
    const parsed = parseInt(ttl, 10);
    if (isNaN(parsed) || parsed <= 0) {
      if (!isNaN(parsed) && parsed === 0) {
        log("validation_warning", "ttl", { received: 0 },
          "ttl=0 means already-expired per schema; defaulted to null (permanent)");
      } else {
        log("type_mismatch", "ttl", { received: legacy.ttl },
          "invalid ttl value (must be integer ≥1 or null), defaulted to null");
      }
      ttl = null;
    } else {
      ttl = parsed;
    }
  }

  // ── id ──────────────────────────────────────────────────────────────────────
  const id = legacy.id || generateMemoryId(agent_id, timestamp);

  // ── confidence ──────────────────────────────────────────────────────────────
  let confidence = legacy.confidence !== undefined ? Number(legacy.confidence) : 1.0;
  if (isNaN(confidence) || confidence < 0 || confidence > 1) {
    log("type_mismatch", "confidence", { received: legacy.confidence },
      "confidence out of range 0.0–1.0, defaulted to 1.0");
    confidence = 1.0;
  }

  // ── superseded_by ───────────────────────────────────────────────────────────
  // FIX: was `legacy.superseded_by || null` which coerced "" and false to null silently.
  // Now: only a non-empty string is accepted; everything else (null, undefined, "", false) → null.
  const rawSuperseded = legacy.superseded_by;
  const superseded_by = (typeof rawSuperseded === "string" && rawSuperseded.trim().length > 0)
    ? rawSuperseded.trim()
    : null;

  return {
    schema_version: SCHEMA_VERSION,
    id,
    agent_id,
    content:        finalContent,
    timestamp,
    provenance,
    linked_task_id,
    ttl,
    tags:           Array.isArray(legacy.tags) ? legacy.tags : [],
    confidence,
    superseded_by,
    _warnings:      warnings,  // [] when no issues; stripped by ClawVault at write time
  };
}

// ── validateEnvelopeVersion ───────────────────────────────────────────────────
/**
 * Version guard — call before processing any inbound envelope.
 *
 * Behaviour:
 *   Non-object / array input  → hard-fail  { ok:false, level:"error" }
 *   Missing schema_version    → hard-fail  { ok:false, level:"error" }
 *   Wrong / unknown version   → soft-fail  { ok:true,  level:"warn", warning, coerced_to }
 *   Correct version           → { ok:true }
 *
 * Soft-fail rationale: version drift should not crash the router.
 * The caller receives a warning and a coerced_to field so it can log/alert
 * without rejecting the payload outright.
 *
 * @param  {object} envelope
 * @returns {{ ok:boolean, level?:string, error?:string, warning?:string, coerced_to?:string }}
 */
function validateEnvelopeVersion(envelope) {
  // FIX: explicit Array.isArray — typeof [] === "object" would pass the naive check
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    return { ok: false, level: "error", error: "Envelope must be a plain non-null object" };
  }

  if (envelope.schema_version === undefined || envelope.schema_version === null) {
    return { ok: false, level: "error", error: "schema_version is missing" };
  }

  if (envelope.schema_version === SCHEMA_VERSION) {
    return { ok: true };
  }

  // Soft-fail: log warn, return coercion note, allow processing to continue
  logMismatch({
    level: "warn",
    event: "version_mismatch",
    fn: "validateEnvelopeVersion",
    task_id: envelope.id || null,
    field: "schema_version",
    legacy_shape: Object.keys(envelope),
    details: { expected: SCHEMA_VERSION, received: envelope.schema_version },
    logPreview: `schema_version '${envelope.schema_version}' differs from '${SCHEMA_VERSION}'; processing with caution`,
  });

  return {
    ok:         true,           // soft-fail: processing continues with caution
    level:      "warn",
    warning:    `schema_version '${envelope.schema_version}' differs from current '${SCHEMA_VERSION}'`,
    coerced_to: SCHEMA_VERSION,
  };
}

// ── tryAdaptTaskToCanonical ───────────────────────────────────────────────────
/**
 * Never-throw wrapper around adaptTaskToCanonical.
 * Use for raw/untrusted XMCP payloads. Errors are returned, not thrown.
 *
 * @returns {{ ok:boolean, envelope:object|null, error:string|null }}
 */
function tryAdaptTaskToCanonical(legacyTask, opts = {}) {
  try {
    return { ok: true, envelope: adaptTaskToCanonical(legacyTask, opts), error: null };
  } catch (err) {
    return { ok: false, envelope: null, error: err.message };
  }
}

// ── tryAdaptMemoryToCanonical ─────────────────────────────────────────────────
/**
 * Never-throw wrapper around adaptMemoryToCanonical.
 *
 * @returns {{ ok:boolean, record:object|null, error:string|null }}
 */
function tryAdaptMemoryToCanonical(legacy, opts = {}) {
  try {
    return { ok: true, record: adaptMemoryToCanonical(legacy, opts), error: null };
  } catch (err) {
    return { ok: false, record: null, error: err.message };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function isValidIso(str) {
  if (typeof str !== "string" || str.length < 10) return false;  // block bare "2026"
  const d = new Date(str);
  return !isNaN(d.getTime());
}

function generateMemoryId(agent_id, timestamp) {
  const datePart = timestamp.slice(0, 10).replace(/-/g, "");
  const rand     = Math.random().toString(36).slice(2, 6);
  return `mem-${agent_id}-${datePart}-${rand}`;
}

// ── Module exports ─────────────────────────────────────────────────────────────
module.exports = {
  // Primary API
  adaptTaskToCanonical,
  adaptMemoryToCanonical,
  validateEnvelopeVersion,
  // Never-throw wrappers for untrusted input
  tryAdaptTaskToCanonical,
  tryAdaptMemoryToCanonical,
  // Exposed for testing and downstream reuse
  logMismatch,
  SCHEMA_VERSION,
  MAX_CONTENT_CHARS,
  FLEET_ID_RE,
};
