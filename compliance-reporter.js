// ── CK-610: Compliance Reporter ───────────────────────────────────────────────
// Generates SOC 2, GDPR, and HIPAA-style compliance reports from the audit log.
// Output: structured JSON + Markdown summary.
// PDF export hook is defined but deferred to a future pass.

'use strict';

const fs   = require('fs');
const path = require('path');
const { auditLogger, EVENT_TYPES, SENSITIVITY } = require('./audit-logger');

// ── Helpers ───────────────────────────────────────────────────────────────────

function iso(d) {
  return d instanceof Date ? d.toISOString() : d;
}

function dateRange(days) {
  const end   = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

function group(entries, keyFn) {
  const map = {};
  for (const e of entries) {
    const k = keyFn(e);
    if (!map[k]) map[k] = [];
    map[k].push(e);
  }
  return map;
}

function unique(arr) {
  return [...new Set(arr)];
}

function markdownTable(headers, rows) {
  const h = `| ${headers.join(' | ')} |`;
  const d = `| ${headers.map(() => '---').join(' | ')} |`;
  const r = rows.map(row => `| ${row.join(' | ')} |`).join('\n');
  return [h, d, r].join('\n');
}

// ── SOC 2 Report ──────────────────────────────────────────────────────────────

function generateSOC2(options = {}) {
  const { days = 30, startDate, endDate } = options;
  const range = startDate && endDate
    ? { start: startDate, end: endDate }
    : dateRange(days);

  const entries = auditLogger.queryLog({ startDate: range.start, endDate: range.end, limit: 5000 });

  const changes    = entries.filter(e => [EVENT_TYPES.TOOL_COMPLETED, EVENT_TYPES.DATA_WRITE].includes(e.event_type));
  const approvals  = entries.filter(e => [EVENT_TYPES.APPROVAL_GRANTED, EVENT_TYPES.APPROVAL_DENIED, EVENT_TYPES.APPROVAL_REQUESTED].includes(e.event_type));
  const incidents  = entries.filter(e => [EVENT_TYPES.TOOL_FAILED, EVENT_TYPES.GOVERNANCE_BLOCKED, EVENT_TYPES.POLICY_FAILED].includes(e.event_type));
  const denials    = entries.filter(e => e.action_status === 'denied' || e.action_status === 'blocked');
  const governance = entries.filter(e => [EVENT_TYPES.GOVERNANCE_BLOCKED, EVENT_TYPES.POLICY_PASSED, EVENT_TYPES.POLICY_FAILED, EVENT_TYPES.ESCALATION_TRIGGERED, EVENT_TYPES.ESCALATION_RESOLVED].includes(e.event_type));

  const byActor = group(entries, e => e.actor_id);
  const topActors = Object.entries(byActor)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 10)
    .map(([id, evts]) => ({ actor_id: id, event_count: evts.length }));

  const json = {
    report_type:      'SOC_2',
    schema_version:   '1.0.0',
    generated_at:     new Date().toISOString(),
    period_start:     range.start,
    period_end:       range.end,
    summary: {
      total_events:       entries.length,
      total_changes:      changes.length,
      total_approvals:    approvals.length,
      approvals_granted:  approvals.filter(e => e.event_type === EVENT_TYPES.APPROVAL_GRANTED).length,
      approvals_denied:   approvals.filter(e => e.event_type === EVENT_TYPES.APPROVAL_DENIED).length,
      total_incidents:    incidents.length,
      denied_actions:     denials.length,
      governance_events:  governance.length,
      unique_actors:      unique(entries.map(e => e.actor_id)).length,
    },
    trust_service_criteria: {
      CC6_1_logical_access: {
        description: 'Logical and physical access controls',
        denied_access_attempts: denials.length,
        governance_blocks: governance.filter(e => e.event_type === EVENT_TYPES.GOVERNANCE_BLOCKED).length,
      },
      CC6_3_access_removal: {
        description: 'Access removal on role change',
        note: 'Manual review required — no automated de-provisioning events in this period',
      },
      CC7_2_monitoring: {
        description: 'System monitoring and anomaly detection',
        policy_checks_passed: entries.filter(e => e.event_type === EVENT_TYPES.POLICY_PASSED).length,
        policy_checks_failed: entries.filter(e => e.event_type === EVENT_TYPES.POLICY_FAILED).length,
      },
      CC8_1_change_management: {
        description: 'Change management controls',
        changes: changes.length,
        approved_changes: approvals.filter(e => e.event_type === EVENT_TYPES.APPROVAL_GRANTED).length,
      },
    },
    top_actors:  topActors,
    incidents:   incidents.slice(0, 50).map(e => ({
      timestamp:    e.timestamp,
      event_type:   e.event_type,
      actor_id:     e.actor_id,
      target_id:    e.target_id,
      status:       e.action_status,
      component:    e.system_component,
      correlation:  e.correlation_id,
    })),
    denied_actions: denials.slice(0, 50).map(e => ({
      timestamp:  e.timestamp,
      actor_id:   e.actor_id,
      target_id:  e.target_id,
      event_type: e.event_type,
      reason:     e.details?.reason || e.details?.error || '',
    })),
  };

  const md = `# SOC 2 Compliance Report
**Type:** Security, Availability, and Confidentiality
**Period:** ${range.start.slice(0,10)} → ${range.end.slice(0,10)}
**Generated:** ${json.generated_at}

---

## Executive Summary

| Metric | Count |
|--------|-------|
| Total audit events | ${json.summary.total_events} |
| System changes | ${json.summary.total_changes} |
| Approval requests | ${json.summary.total_approvals} |
| Approvals granted | ${json.summary.approvals_granted} |
| Approvals denied | ${json.summary.approvals_denied} |
| Incidents / failures | ${json.summary.total_incidents} |
| Denied/blocked actions | ${json.summary.denied_actions} |
| Unique actors | ${json.summary.unique_actors} |

---

## Trust Service Criteria Coverage

### CC6.1 — Logical Access Controls
- Denied access attempts: **${json.trust_service_criteria.CC6_1_logical_access.denied_access_attempts}**
- Governance blocks: **${json.trust_service_criteria.CC6_1_logical_access.governance_blocks}**

### CC7.2 — System Monitoring
- Policy checks passed: **${json.trust_service_criteria.CC7_2_monitoring.policy_checks_passed}**
- Policy checks failed: **${json.trust_service_criteria.CC7_2_monitoring.policy_checks_failed}**

### CC8.1 — Change Management
- Total changes logged: **${json.trust_service_criteria.CC8_1_change_management.changes}**
- Approved changes: **${json.trust_service_criteria.CC8_1_change_management.approved_changes}**

---

## Top Actors by Event Volume

${markdownTable(['Actor ID', 'Events'], topActors.map(a => [a.actor_id, String(a.event_count)]))}

---

## Recent Incidents (last 10)

${markdownTable(
  ['Timestamp', 'Event Type', 'Actor', 'Target', 'Status'],
  incidents.slice(0, 10).map(e => [e.timestamp.slice(0,19), e.event_type, e.actor_id, e.target_id, e.action_status])
)}

---

## Recent Denied Actions (last 10)

${markdownTable(
  ['Timestamp', 'Actor', 'Target', 'Reason'],
  denials.slice(0, 10).map(e => [e.timestamp.slice(0,19), e.actor_id, e.target_id, (e.details?.reason || '').slice(0, 60)])
)}

---

*Report generated by CK-610 Compliance Reporter. Hash chain integrity must be verified separately.*
`;

  return { json, markdown: md };
}

// ── GDPR Report ───────────────────────────────────────────────────────────────

function generateGDPR(options = {}) {
  const { days = 30, startDate, endDate } = options;
  const range = startDate && endDate
    ? { start: startDate, end: endDate }
    : dateRange(days);

  const entries = auditLogger.queryLog({ startDate: range.start, endDate: range.end, limit: 5000 });

  // GDPR focus: personal data access, sensitive data events, deletion-related
  const piiAccess     = entries.filter(e =>
    e.sensitivity_level && ['medium', 'high', 'critical'].includes(e.sensitivity_level) &&
    (e.details?.sensitivity_categories || []).includes('pii')
  );
  const sensitiveAny  = entries.filter(e => e.event_type === EVENT_TYPES.SENSITIVE_ACCESSED);
  const deletions     = entries.filter(e => e.event_type === EVENT_TYPES.DATA_DELETED);
  const dataWrites    = entries.filter(e => e.event_type === EVENT_TYPES.DATA_WRITE);

  const byActor = group(sensitiveAny, e => e.actor_id);
  const accessByActor = Object.entries(byActor).map(([id, evts]) => ({
    actor_id:            id,
    sensitive_accesses:  evts.length,
    data_categories:     unique(evts.flatMap(e => e.details?.sensitivity_categories || [])),
    last_access:         evts[evts.length - 1]?.timestamp,
  }));

  const json = {
    report_type:    'GDPR',
    schema_version: '1.0.0',
    generated_at:   new Date().toISOString(),
    period_start:   range.start,
    period_end:     range.end,
    retention_policy: {
      audit_log_retention_years: 7,
      personal_data_categories:  ['pii', 'health', 'location', 'financial'],
      archive_policy:            'Daily JSONL rolls, annual archive after 12 months, purge after 7 years',
    },
    summary: {
      total_pii_accesses:      piiAccess.length,
      sensitive_access_events: sensitiveAny.length,
      data_deletion_events:    deletions.length,
      data_write_events:       dataWrites.length,
      unique_actors_pii:       unique(piiAccess.map(e => e.actor_id)).length,
    },
    lawful_basis_note:      'Audit logging is conducted under legitimate interest (security monitoring). No personal data is stored in audit records beyond actor IDs and correlation IDs.',
    data_subject_rights:    {
      access_requests:   'Handled manually — no automated DSR flow in this period',
      deletion_requests: deletions.length,
      rectification:     'No automated rectification events recorded',
    },
    access_by_actor:   accessByActor,
    pii_access_log:    piiAccess.slice(0, 100).map(e => ({
      timestamp:    e.timestamp,
      actor_id:     e.actor_id,
      tool:         e.target_id,
      sensitivity:  e.sensitivity_level,
      categories:   e.details?.sensitivity_categories || [],
      correlation:  e.correlation_id,
    })),
    deletion_log: deletions.map(e => ({
      timestamp:  e.timestamp,
      actor_id:   e.actor_id,
      target_id:  e.target_id,
      correlation: e.correlation_id,
    })),
  };

  const md = `# GDPR Compliance Report
**Period:** ${range.start.slice(0,10)} → ${range.end.slice(0,10)}
**Generated:** ${json.generated_at}

---

## Summary

| Metric | Value |
|--------|-------|
| PII access events | ${json.summary.total_pii_accesses} |
| Sensitive data access events | ${json.summary.sensitive_access_events} |
| Data deletion events | ${json.summary.data_deletion_events} |
| Data write events | ${json.summary.data_write_events} |
| Unique actors accessing PII | ${json.summary.unique_actors_pii} |

---

## Retention Policy

- Audit logs retained for **7 years**
- Daily JSONL rolling files
- Annual archive after 12 months
- Purge after 7 years (logged as \`log_archived\` event)

---

## Lawful Basis

${json.lawful_basis_note}

---

## Data Subject Rights Log

| Right | Status |
|-------|--------|
| Access requests | ${json.data_subject_rights.access_requests} |
| Deletion requests | ${json.data_subject_rights.deletion_requests} events logged |
| Rectification | ${json.data_subject_rights.rectification} |

---

## PII Access by Actor

${markdownTable(
  ['Actor ID', 'PII Accesses', 'Categories', 'Last Access'],
  accessByActor.slice(0, 20).map(a => [
    a.actor_id,
    String(a.sensitive_accesses),
    a.data_categories.join(', ') || 'none',
    (a.last_access || '').slice(0, 19),
  ])
)}

---

## Recent PII Access Events (last 10)

${markdownTable(
  ['Timestamp', 'Actor', 'Tool', 'Sensitivity', 'Categories'],
  piiAccess.slice(0, 10).map(e => [
    e.timestamp.slice(0, 19),
    e.actor_id,
    e.target_id,
    e.sensitivity_level,
    (e.details?.sensitivity_categories || []).join(', '),
  ])
)}

---

*Report generated by CK-610 Compliance Reporter.*
`;

  return { json, markdown: md };
}

// ── HIPAA Report ──────────────────────────────────────────────────────────────

function generateHIPAA(options = {}) {
  const { days = 30, startDate, endDate } = options;
  const range = startDate && endDate
    ? { start: startDate, end: endDate }
    : dateRange(days);

  const entries = auditLogger.queryLog({ startDate: range.start, endDate: range.end, limit: 5000 });

  const phiAccess   = entries.filter(e =>
    (e.details?.sensitivity_categories || []).includes('health') ||
    (e.sensitivity_level && ['high', 'critical'].includes(e.sensitivity_level) &&
     (e.target_id || '').match(/patient|medical|health|clinical|ehr|emr/i))
  );
  const approvedPHI = phiAccess.filter(e => e.approval_link);
  const anomalies   = entries.filter(e =>
    e.event_type === EVENT_TYPES.SENSITIVE_ACCESSED &&
    (e.details?.sensitivity_categories || []).includes('health') &&
    e.action_status !== 'success'
  );

  const json = {
    report_type:    'HIPAA',
    schema_version: '1.0.0',
    generated_at:   new Date().toISOString(),
    period_start:   range.start,
    period_end:     range.end,
    summary: {
      phi_access_events:            phiAccess.length,
      phi_approved_access:          approvedPHI.length,
      phi_anomaly_events:           anomalies.length,
      unique_actors_phi:            unique(phiAccess.map(e => e.actor_id)).length,
    },
    safeguards: {
      administrative: {
        audit_controls: 'Implemented — all PHI access logged with actor, timestamp, and correlation ID',
        access_management: 'Agent-level whitelisting enforced via NOTION_WRITE_WHITELIST',
        workforce_training: 'Manual review required — no automated training records in audit log',
      },
      technical: {
        audit_log_encryption:  'At-rest encryption: depends on host OS disk encryption (not managed by audit logger)',
        hash_chain_integrity:  'Implemented — SHA-256 hash chain with periodic digest checkpoints',
        access_controls:       'Tool-level dispatch gating via tool-registry.js and capability-validator.js',
        transmission_security: 'HTTPS enforced for all Notion API calls; Slack transport uses TLS',
      },
      physical: {
        note: 'Physical safeguards for VPS are managed by DigitalOcean data centre policy',
      },
    },
    breach_procedures: {
      detection:       'Suspicious pattern alerts generated by sensitive-data-tagger.js',
      notification:    'Slack alert channel configured via AUDIT_ALERT_SLACK_WEBHOOK env var',
      documentation:   'Breach events would be logged as GOVERNANCE_BLOCKED or ESCALATION_TRIGGERED',
      note:            'Formal breach response SOP must be documented separately in business policies',
    },
    phi_access_log: phiAccess.slice(0, 100).map(e => ({
      timestamp:        e.timestamp,
      actor_id:         e.actor_id,
      actor_type:       e.actor_type,
      target:           e.target_id,
      sensitivity:      e.sensitivity_level,
      approval_link:    e.approval_link || 'none',
      correlation_id:   e.correlation_id,
      data_fields:      e.data_fields_accessed || [],
    })),
    anomaly_log: anomalies.map(e => ({
      timestamp:  e.timestamp,
      actor_id:   e.actor_id,
      event_type: e.event_type,
      status:     e.action_status,
      correlation: e.correlation_id,
    })),
  };

  const md = `# HIPAA-Style Compliance Report
**Period:** ${range.start.slice(0,10)} → ${range.end.slice(0,10)}
**Generated:** ${json.generated_at}

> ⚠️ This report covers AI agent activity logs. For full HIPAA compliance, supplement with formal policies, Business Associate Agreements, and physical safeguard documentation.

---

## Summary

| Metric | Value |
|--------|-------|
| PHI access events | ${json.summary.phi_access_events} |
| PHI access with approval link | ${json.summary.phi_approved_access} |
| PHI anomaly events | ${json.summary.phi_anomaly_events} |
| Unique actors accessing PHI | ${json.summary.unique_actors_phi} |

---

## Safeguards Status

### Administrative Safeguards
- **Audit Controls:** ${json.safeguards.administrative.audit_controls}
- **Access Management:** ${json.safeguards.administrative.access_management}
- **Workforce Training:** ${json.safeguards.administrative.workforce_training}

### Technical Safeguards
- **Hash Chain Integrity:** ${json.safeguards.technical.hash_chain_integrity}
- **Access Controls:** ${json.safeguards.technical.access_controls}
- **Transmission Security:** ${json.safeguards.technical.transmission_security}

### Physical Safeguards
${json.safeguards.physical.note}

---

## Breach Response Procedures

| Procedure | Status |
|-----------|--------|
| Detection | ${json.breach_procedures.detection} |
| Notification | ${json.breach_procedures.notification} |
| Documentation | ${json.breach_procedures.documentation} |

> ${json.breach_procedures.note}

---

## PHI Access Log (last 10)

${markdownTable(
  ['Timestamp', 'Actor', 'Target', 'Sensitivity', 'Approval'],
  phiAccess.slice(0, 10).map(e => [
    e.timestamp.slice(0, 19),
    e.actor_id,
    e.target_id,
    e.sensitivity_level,
    e.approval_link ? 'Yes' : 'None',
  ])
)}

---

## Anomaly Events

${anomalies.length === 0
  ? '_No PHI anomaly events in this period._'
  : markdownTable(
      ['Timestamp', 'Actor', 'Event Type', 'Status'],
      anomalies.slice(0, 10).map(e => [
        e.timestamp.slice(0, 19), e.actor_id, e.event_type, e.action_status
      ])
    )
}

---

*Report generated by CK-610 Compliance Reporter.*
`;

  return { json, markdown: md };
}

// ── Coverage Validator ────────────────────────────────────────────────────────

/**
 * Spot-check: given a list of task IDs / correlation IDs, verify that
 * audit log entries exist for each one.
 */
function validateCoverage(correlationIds, options = {}) {
  const { days = 7 } = options;
  const range = dateRange(days);
  const entries = auditLogger.queryLog({ startDate: range.start, endDate: range.end, limit: 10000 });

  const indexed = new Map();
  for (const e of entries) {
    if (e.correlation_id) {
      if (!indexed.has(e.correlation_id)) indexed.set(e.correlation_id, []);
      indexed.get(e.correlation_id).push(e);
    }
    if (e.details?.task_id) {
      const tid = e.details.task_id;
      if (!indexed.has(tid)) indexed.set(tid, []);
      indexed.get(tid).push(e);
    }
  }

  const results = correlationIds.map(id => ({
    id,
    found:       indexed.has(id),
    event_count: (indexed.get(id) || []).length,
    event_types: unique((indexed.get(id) || []).map(e => e.event_type)),
  }));

  const found   = results.filter(r => r.found).length;
  const missing = results.filter(r => !r.found);

  return {
    checked: correlationIds.length,
    found,
    missing: missing.length,
    coverage_pct: correlationIds.length > 0 ? Math.round(found / correlationIds.length * 100) : 100,
    results,
    missing_ids: missing.map(r => r.id),
  };
}

// ── Report writer (saves to disk) ────────────────────────────────────────────

function saveReport(name, reportData, outDir) {
  const dir  = outDir || process.env.AUDIT_REPORT_DIR || '/opt/openclaw/audit/reports';
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const ts   = new Date().toISOString().slice(0, 10);
  const base = path.join(dir, `${name}-${ts}`);

  fs.writeFileSync(`${base}.json`, JSON.stringify(reportData.json, null, 2), 'utf8');
  fs.writeFileSync(`${base}.md`,   reportData.markdown, 'utf8');

  return { json: `${base}.json`, markdown: `${base}.md` };
}

module.exports = { generateSOC2, generateGDPR, generateHIPAA, validateCoverage, saveReport };
