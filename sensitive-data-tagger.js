// ── CK-610: Sensitive Data Tagger ─────────────────────────────────────────────
// Classifies tasks and agent actions by data sensitivity.
// Returns sensitivity level, categories, and matched rules.
// Also detects suspicious access patterns and emits alert payloads.
//
// Sensitivity levels: none → low → medium → high → critical

'use strict';

// ── Classification rules ──────────────────────────────────────────────────────
// Each rule: { id, category, level, patterns[] (regex or string) }

const RULES = [
  // ── CRITICAL: credentials / secrets ──────────────────────────────────────
  { id: 'CRED-001', category: 'credential', level: 'critical',
    patterns: [/password/i, /passwd/i, /secret/i, /api[_-]?key/i, /bearer/i, /auth[_-]?token/i, /private[_-]?key/i, /signing[_-]?key/i] },
  { id: 'CRED-002', category: 'credential', level: 'critical',
    patterns: [/\.env/i, /\.pem/i, /\.pfx/i, /keystore/i, /credentials/i] },
  { id: 'CRED-003', category: 'credential', level: 'critical',
    patterns: [/ssh[_-]?key/i, /gpg/i, /certificate/i, /client[_-]?secret/i] },

  // ── HIGH: financial data ──────────────────────────────────────────────────
  { id: 'FIN-001', category: 'financial', level: 'high',
    patterns: [/credit[_-]?card/i, /card[_-]?number/i, /cvv/i, /expiry/i, /payment/i] },
  { id: 'FIN-002', category: 'financial', level: 'high',
    patterns: [/bank[_-]?account/i, /routing[_-]?number/i, /iban/i, /swift/i, /bsb/i] },
  { id: 'FIN-003', category: 'financial', level: 'high',
    patterns: [/invoice/i, /billing/i, /revenue/i, /financial[_-]?data/i, /transaction/i] },
  { id: 'FIN-004', category: 'financial', level: 'medium',
    patterns: [/price/i, /cost/i, /budget/i, /salary/i, /payroll/i, /commission/i] },

  // ── HIGH: health / HIPAA-relevant ────────────────────────────────────────
  { id: 'HEALTH-001', category: 'health', level: 'high',
    patterns: [/medical/i, /health[_-]?record/i, /diagnosis/i, /prescription/i, /patient/i] },
  { id: 'HEALTH-002', category: 'health', level: 'high',
    patterns: [/hipaa/i, /phi/i, /ehr/i, /emr/i, /clinical/i, /lab[_-]?result/i] },
  { id: 'HEALTH-003', category: 'health', level: 'medium',
    patterns: [/appointment/i, /symptom/i, /therapy/i, /doctor/i, /hospital/i] },

  // ── HIGH: PII ─────────────────────────────────────────────────────────────
  { id: 'PII-001', category: 'pii', level: 'high',
    patterns: [/social[_-]?security/i, /ssn/i, /national[_-]?id/i, /passport[_-]?number/i, /driver[_-]?licen/i] },
  { id: 'PII-002', category: 'pii', level: 'high',
    patterns: [/date[_-]?of[_-]?birth/i, /dob\b/i, /biometric/i, /fingerprint/i, /retina/i, /face[_-]?scan/i] },
  { id: 'PII-003', category: 'pii', level: 'medium',
    patterns: [/\bemail\b/i, /phone[_-]?number/i, /mobile[_-]?number/i, /address/i, /postcode/i, /zip[_-]?code/i] },
  { id: 'PII-004', category: 'pii', level: 'medium',
    patterns: [/full[_-]?name/i, /first[_-]?name/i, /last[_-]?name/i, /surname/i, /user[_-]?profile/i] },
  { id: 'PII-005', category: 'pii', level: 'low',
    patterns: [/username/i, /user[_-]?id/i, /account[_-]?id/i, /member[_-]?id/i] },

  // ── MEDIUM: location data ─────────────────────────────────────────────────
  { id: 'LOC-001', category: 'location', level: 'medium',
    patterns: [/gps/i, /geoloc/i, /latitude/i, /longitude/i, /location[_-]?data/i, /tracking/i] },

  // ── MEDIUM: legal / compliance ────────────────────────────────────────────
  { id: 'LEGAL-001', category: 'legal', level: 'medium',
    patterns: [/contract/i, /nda/i, /confidential/i, /proprietary/i, /trade[_-]?secret/i] },
  { id: 'LEGAL-002', category: 'legal', level: 'medium',
    patterns: [/litigation/i, /lawsuit/i, /settlement/i, /subpoena/i] },

  // ── LOW: internal business data ───────────────────────────────────────────
  { id: 'BIZ-001', category: 'business', level: 'low',
    patterns: [/internal/i, /roadmap/i, /strategy/i, /competitor/i, /acquisition/i] },
];

const LEVEL_ORDER = ['none', 'low', 'medium', 'high', 'critical'];

// ── Suspicious pattern detection ──────────────────────────────────────────────
// Ring buffer: tracks recent access events per agent for anomaly detection.

const RECENT_ACCESS = new Map(); // agentId → [ { ts, toolName, sensitivity } ]
const ACCESS_WINDOW_MS  = 5 * 60 * 1000;  // 5-minute rolling window
const BULK_ACCESS_LIMIT = 20;              // default accesses of any sensitivity in window
const BULK_ACCESS_OVERRIDES = { nowtrax: 50, salestool: 50, dolphinsintuition: 50, boxingtool: 60, ballsandbikes: 50, cransford: 80 }; // agentic agents — high tool-call volume per session
// Per-agent override for bulk HIGH/CRITICAL access threshold (default: 5).
// Agentic research/ops agents legitimately read health, financial, and PII-adjacent content.
const BULK_SENSITIVE_OVERRIDES = { dolphinsintuition: 25, cransford: 30, salestool: 20, nowtrax: 20, brainintuition: 20, sijahtra: 20, holodive: 20 };
// Agents that run autonomously at any hour — suppress off-hours alerts for these.
const OFF_HOURS_EXEMPT_AGENTS  = new Set(['dolphinsintuition', 'brainintuition', 'salestool', 'nowtrax', 'sijahtra', 'holodive', 'lovecats', 'testingnt69', 'testingnt7']);
// Alert deduplication: track last alert fire time per agentId+type to avoid per-call floods.
const LAST_ALERT_FIRED = new Map(); // key: agentId+type → timestamp
const ALERT_DEDUP_MS   = ACCESS_WINDOW_MS; // don't re-fire same alert within the same 5-min window
const OFF_HOURS_START   = 0;              // midnight UTC
const OFF_HOURS_END     = 5;             // 5 AM UTC

function recordAccess(agentId, toolName, sensitivityLevel) {
  const now = Date.now();
  if (!RECENT_ACCESS.has(agentId)) RECENT_ACCESS.set(agentId, []);
  const history = RECENT_ACCESS.get(agentId);

  // Trim old entries
  const cutoff = now - ACCESS_WINDOW_MS;
  while (history.length && history[0].ts < cutoff) history.shift();

  history.push({ ts: now, toolName, sensitivityLevel });
}

function detectSuspiciousPatterns(agentId, sensitivityLevel) {
  const alerts = [];
  const now    = Date.now();
  const hour   = new Date().getUTCHours();

  const history = RECENT_ACCESS.get(agentId) || [];
  const cutoff  = now - ACCESS_WINDOW_MS;
  const recent  = history.filter(e => e.ts >= cutoff);

  // Bulk access
  const agentLimit = BULK_ACCESS_OVERRIDES[agentId] || BULK_ACCESS_LIMIT;
  if (recent.length > agentLimit) {
    alerts.push({
      type:    'bulk_access',
      message: `Agent ${agentId} made ${recent.length} accesses in the last 5 minutes (threshold: ${agentLimit})`,
      severity: 'high',
      agent_id: agentId,
      count:   recent.length,
    });
  }

  // Bulk high-sensitivity access — per-agent threshold + dedup within window
  const sensitiveThreshold = BULK_SENSITIVE_OVERRIDES[agentId] || 5;
  const highCount = recent.filter(e => ['high', 'critical'].includes(e.sensitivityLevel)).length;
  const dedupKeyBulk = agentId + ':bulk_sensitive_access';
  const lastBulkFired = LAST_ALERT_FIRED.get(dedupKeyBulk) || 0;
  if (highCount >= sensitiveThreshold && (now - lastBulkFired) > ALERT_DEDUP_MS) {
    LAST_ALERT_FIRED.set(dedupKeyBulk, now);
    alerts.push({
      type:    'bulk_sensitive_access',
      message: `Agent ${agentId} accessed high/critical sensitivity data ${highCount} times in 5 minutes`,
      severity: 'critical',
      agent_id: agentId,
      count:   highCount,
    });
  }

  // Off-hours access of sensitive data — exempt autonomous agents running 24/7
  const dedupKeyOff = agentId + ':off_hours_sensitive_access';
  const lastOffFired = LAST_ALERT_FIRED.get(dedupKeyOff) || 0;
  if (['high', 'critical'].includes(sensitivityLevel) &&
      !OFF_HOURS_EXEMPT_AGENTS.has(agentId) &&
      (hour >= OFF_HOURS_START && hour < OFF_HOURS_END) &&
      (now - lastOffFired) > ALERT_DEDUP_MS) {
    LAST_ALERT_FIRED.set(dedupKeyOff, now);
    alerts.push({
      type:    'off_hours_sensitive_access',
      message: `Agent ${agentId} accessed ${sensitivityLevel}-sensitivity data at ${hour}:00 UTC (off-hours window 00:00–05:00)`,
      severity: 'high',
      agent_id: agentId,
      utc_hour: hour,
    });
  }

  return alerts;
}

// ── Tag function ──────────────────────────────────────────────────────────────

/**
 * Classify a string (task name, field list, tool params) for data sensitivity.
 *
 * @param {string|string[]} input  - text to classify (task name, field names, etc.)
 * @param {object}          opts
 * @param {string}          opts.agentId   - for suspicious pattern tracking
 * @param {string}          opts.toolName  - for context
 * @param {boolean}         opts.track     - whether to record this access (default true)
 * @returns {{ sensitivity_level, sensitivity_categories, matched_rules, suspicious_alerts }}
 */
function tag(input, opts = {}) {
  const { agentId = 'unknown', toolName = 'unknown', track = true } = opts;

  const texts = Array.isArray(input) ? input : [input];
  const combined = texts.join(' ');

  const matchedRules      = [];
  const categories        = new Set();
  let   highestLevelIdx   = 0;

  for (const rule of RULES) {
    for (const pattern of rule.patterns) {
      if (
        (pattern instanceof RegExp && pattern.test(combined)) ||
        (typeof pattern === 'string' && combined.toLowerCase().includes(pattern.toLowerCase()))
      ) {
        matchedRules.push({ id: rule.id, category: rule.category, level: rule.level });
        categories.add(rule.category);
        const idx = LEVEL_ORDER.indexOf(rule.level);
        if (idx > highestLevelIdx) highestLevelIdx = idx;
        break; // one match per rule is enough
      }
    }
  }

  const sensitivityLevel = LEVEL_ORDER[highestLevelIdx];

  // Track access and detect anomalies
  let suspiciousAlerts = [];
  if (track && agentId !== 'unknown') {
    recordAccess(agentId, toolName, sensitivityLevel);
    suspiciousAlerts = detectSuspiciousPatterns(agentId, sensitivityLevel);
  }

  return {
    sensitivity_level:       sensitivityLevel,
    sensitivity_categories:  Array.from(categories),
    matched_rules:           matchedRules,
    suspicious_alerts:       suspiciousAlerts,
  };
}

/**
 * Format a suspicious alert as a Slack-ready message block.
 */
function formatSlackAlert(alert) {
  const emoji = { critical: '🚨', high: '⚠️', medium: '⚡', low: 'ℹ️' }[alert.severity] || '⚠️';
  return {
    text:   `${emoji} *AUDIT ALERT [${alert.type.toUpperCase()}]*: ${alert.message}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${emoji} *AUDIT ALERT*\n*Type:* \`${alert.type}\`\n*Severity:* ${alert.severity.toUpperCase()}\n*Agent:* \`${alert.agent_id}\`\n*Detail:* ${alert.message}`
        }
      }
    ]
  };
}

/**
 * Determine whether a result from tag() warrants an audit log entry with
 * the SENSITIVE_ACCESSED event type.
 */
function shouldLogSensitiveAccess(tagResult) {
  return ['medium', 'high', 'critical'].includes(tagResult.sensitivity_level);
}

module.exports = { tag, formatSlackAlert, shouldLogSensitiveAccess, LEVEL_ORDER, RULES };
