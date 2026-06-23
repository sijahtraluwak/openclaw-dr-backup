// CK-521: Hardened Tool Registry
// Created by CK-587 repair — tools.js requires this module but it was missing.
// CK-610: Audit hooks injected into dispatch() — zero changes to tool handlers.

const crypto = require('crypto');
const https  = require('https');
const url    = require('url');

// Lazy-load to avoid circular deps at startup
let _audit  = null;
let _tagger = null;
function getAudit()  { if (!_audit)  _audit  = require('./audit-logger');          return _audit; }
function getTagger() { if (!_tagger) _tagger = require('./sensitive-data-tagger'); return _tagger; }

class ToolRegistry {
  constructor() {
    this._tools = new Map();
    this._sealed = false;
  }

  register(def) {
    if (this._sealed) throw new Error('[ToolRegistry] Cannot register after seal()');
    if (!def.name) throw new Error('[ToolRegistry] Tool must have a name');
    if (!def.handler) throw new Error(`[ToolRegistry] Tool "${def.name}" must have a handler`);
    // Normalize: accept both "parameters" and "input_schema"
    if (!def.input_schema && def.parameters) {
      def.input_schema = def.parameters;
    }
    if (!def.input_schema) {
      def.input_schema = { type: "object", properties: {} };
    }
    this._tools.set(def.name, def);
  }

  seal() {
    this._sealed = true;
  }

  getToolCount() {
    return this._tools.size;
  }

  getDefinitions() {
    return Array.from(this._tools.values()).map(({ name, description, input_schema }) => ({
      name,
      description,
      input_schema
    }));
  }

  getPermissions() {
    const perms = {};
    for (const [name, def] of this._tools) {
      perms[name] = def.permission || 'auto';
    }
    return perms;
  }

  async dispatch(name, params, agentId) {
    const tool = this._tools.get(name);
    if (!tool) {
      // CK-610: log denied dispatch for unknown tool
      try {
        const { auditLogger } = getAudit();
        const correlationId = params?._correlation_id || crypto.randomUUID();
        auditLogger.toolDenied(agentId || 'unknown', name, `UNKNOWN_TOOL: "${name}"`, correlationId);
      } catch {}
      throw new Error(`[ToolRegistry] Unknown tool: ${name}`);
    }

    let correlationId, auditLogger, tagResult;
    try {
      const audit  = getAudit();
      const tagger = getTagger();
      auditLogger   = audit.auditLogger;
      correlationId = params?._correlation_id || crypto.randomUUID();

      // Classify inputs for sensitivity
      const inputText = [name, ...Object.values(params || {}).map(v => String(v).slice(0, 200))];
      tagResult = tagger.tag(inputText, { agentId: agentId || 'unknown', toolName: name });

      // Log tool start
      auditLogger.toolStarted(agentId || 'unknown', name, params?.task_id || '', params, correlationId);
    } catch {}

    const t0 = Date.now();
    try {
      const result = await tool.handler(params, agentId);
      const duration = Date.now() - t0;

      try {
        if (auditLogger && tagResult) {
          const { shouldLogSensitiveAccess, formatSlackAlert } = getTagger();

          if (shouldLogSensitiveAccess(tagResult)) {
            auditLogger.sensitiveAccessed(
              agentId || 'unknown', name, Object.keys(params || {}),
              params?.task_id || '', tagResult.sensitivity_level,
              tagResult.sensitivity_categories, correlationId
            );
          }

          auditLogger.toolCompleted(
            agentId || 'unknown', name, params?.task_id || '',
            duration, result, correlationId, tagResult.sensitivity_level
          );

          if (tagResult.suspicious_alerts?.length) {
            for (const alert of tagResult.suspicious_alerts) {
              console.warn('[AUDIT ALERT]', JSON.stringify(alert));
              _emitSlackAlert(formatSlackAlert(alert)).catch(() => {});
            }
          }
        }
      } catch {}

      return result;
    } catch (err) {
      const duration = Date.now() - t0;
      try {
        if (auditLogger) {
          auditLogger.toolFailed(agentId || 'unknown', name, params?.task_id || '', err.message, correlationId);
        }
      } catch {}
      throw err;
    }
  }
}

// CK-610: Slack alert adapter
async function _emitSlackAlert(payload) {
  const webhook = process.env.AUDIT_ALERT_SLACK_WEBHOOK;
  if (!webhook) return;
  try {
    const parsed = url.parse(webhook);
    const body   = JSON.stringify(payload);
    await new Promise((resolve) => {
      const req = https.request({
        hostname: parsed.hostname, path: parsed.path, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, res => { res.resume(); resolve(); });
      req.on('error', resolve);
      req.write(body); req.end();
    });
  } catch {}
}

module.exports = { ToolRegistry };
