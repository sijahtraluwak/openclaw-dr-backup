// ── CK-607: Cross-Agent Communications Layer ─────────────────────────────────
// Mediated inter-agent messaging through agent-router
// Created: 2026-05-06 | Phase 3 implementation
// Architecture: Brokered — router is system-of-record and transport layer

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MESSAGE_TYPES = Object.freeze({
  TASK_HANDOFF:  'TASK_HANDOFF',
  STATUS_UPDATE: 'STATUS_UPDATE',
  REQUEST:       'REQUEST',
  RESPONSE:      'RESPONSE',
});

const MESSAGE_STATUSES = Object.freeze({
  QUEUED:    'queued',
  SENT:      'sent',
  DELIVERED: 'delivered',
  ACKED:     'acked',
  FAILED:    'failed',
});

// ── Known agents — derived from NOTION_WRITE_WHITELIST in index.js ───────────
// Lazy-loaded on first call to avoid circular dependency
let _knownAgents = null;
function getKnownAgents() {
  if (_knownAgents) return _knownAgents;
  // Read from index.js whitelist keys at runtime
  try {
    const indexSrc = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
    const matches = indexSrc.match(/"([a-z0-9-]+)":\s*"[0-9a-f-]+"/g);
    if (matches) {
      _knownAgents = new Set(matches.map(m => m.match(/"([^"]+)"/)[1]));
      return _knownAgents;
    }
  } catch (e) {
    console.error('[CK-607] Failed to load known agents:', e.message);
  }
  // Fallback: accept any agent ID that looks valid
  _knownAgents = null;
  return null;
}

function isKnownAgent(agentId) {
  const known = getKnownAgents();
  if (!known) return /^[a-z0-9-]+$/.test(agentId); // permissive fallback
  return known.has(agentId);
}

// ── Message log (file-backed, survives restarts) ─────────────────────────────
const LOG_DIR = '/var/log/openclaw';
const MSG_LOG = path.join(LOG_DIR, 'cross-agent-messages.jsonl');

function logMessage(event, envelope, extra = {}) {
  const entry = {
    event,
    messageId: envelope.messageId,
    correlationId: envelope.correlationId,
    fromAgent: envelope.fromAgent,
    toAgent: envelope.toAgent,
    messageType: envelope.messageType,
    taskId: envelope.taskId,
    status: envelope.status,
    ts: new Date().toISOString(),
    ...extra,
  };
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(MSG_LOG, JSON.stringify(entry) + '\n');
  } catch (e) {
    console.error('[CK-607] Log write failed:', e.message);
  }
  console.log(`[CK-607] ${event}: ${envelope.fromAgent} → ${envelope.toAgent} [${envelope.messageType}] mid=${envelope.messageId}`);
}

// ── Envelope creation ────────────────────────────────────────────────────────
function createEnvelope(fromAgent, toAgent, messageType, payload, opts = {}) {
  return {
    messageId:     crypto.randomUUID(),
    correlationId: opts.correlationId || crypto.randomUUID(),
    messageType,
    fromAgent,
    toAgent,
    taskId:        opts.taskId || null,
    timestamp:     new Date().toISOString(),
    requiresAck:   opts.requiresAck || false,
    payload,
    status:        MESSAGE_STATUSES.QUEUED,
  };
}

// ── Validation ───────────────────────────────────────────────────────────────
function validateEnvelope(env) {
  const errors = [];
  if (!env.fromAgent || typeof env.fromAgent !== 'string')
    errors.push('fromAgent is required (string)');
  if (!env.toAgent || typeof env.toAgent !== 'string')
    errors.push('toAgent is required (string)');
  if (!env.messageType || !Object.values(MESSAGE_TYPES).includes(env.messageType))
    errors.push(`messageType must be one of: ${Object.values(MESSAGE_TYPES).join(', ')}`);
  if (!env.payload || typeof env.payload !== 'object')
    errors.push('payload is required (object)');
  if (env.fromAgent === env.toAgent)
    errors.push('Self-send not allowed: fromAgent === toAgent');
  if (env.fromAgent && !isKnownAgent(env.fromAgent))
    errors.push(`Unknown fromAgent: ${env.fromAgent}`);
  if (env.toAgent && !isKnownAgent(env.toAgent))
    errors.push(`Unknown toAgent: ${env.toAgent}`);
  return errors.length ? { valid: false, errors } : { valid: true };
}

// ── Send (called by endpoint) ────────────────────────────────────────────────
async function sendToAgent(fromAgent, toAgent, messageType, payload, opts = {}) {
  const envelope = createEnvelope(fromAgent, toAgent, messageType, payload, opts);
  const validation = validateEnvelope(envelope);

  if (!validation.valid) {
    envelope.status = MESSAGE_STATUSES.FAILED;
    logMessage('VALIDATION_FAILED', envelope, { errors: validation.errors });
    return { success: false, errors: validation.errors, envelope };
  }

  logMessage('CREATED', envelope);

  // ── Deliver via internal HTTP to /:toAgent ────────────────────────────────
  // Format as a system-level notification the target agent can understand
  const notificationText = `[CROSS-AGENT MESSAGE]\nFrom: ${fromAgent}\nType: ${messageType}\nTask: ${envelope.taskId || 'none'}\nMessage ID: ${envelope.messageId}\n\n${JSON.stringify(payload, null, 2)}`;

  try {
    const http = require('http');
    const deliveryPayload = JSON.stringify({
      text: notificationText,
      user: `agent:${fromAgent}`,
      source: 'cross-agent-comms',
      cross_agent_envelope: envelope,
    });

    const result = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: 18800,
        path: `/${toAgent}`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(deliveryPayload) },
        timeout: 30000,
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch (e) { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Delivery timeout (30s)')); });
      req.write(deliveryPayload);
      req.end();
    });

    if (result.status >= 200 && result.status < 300) {
      envelope.status = MESSAGE_STATUSES.DELIVERED;
      logMessage('DELIVERED', envelope, { httpStatus: result.status });
      return { success: true, envelope, response: result.body };
    } else {
      envelope.status = MESSAGE_STATUSES.FAILED;
      logMessage('DELIVERY_FAILED', envelope, { httpStatus: result.status, body: typeof result.body === 'string' ? result.body.slice(0, 200) : result.body });
      return { success: false, error: `Delivery failed: HTTP ${result.status}`, envelope };
    }
  } catch (err) {
    envelope.status = MESSAGE_STATUSES.FAILED;
    logMessage('DELIVERY_ERROR', envelope, { error: err.message });
    return { success: false, error: `Delivery error: ${err.message}`, envelope };
  }
}

// ── Receive handler (for future inbox/ACK support) ───────────────────────────
function receiveFromAgent(message) {
  const validation = validateEnvelope(message);
  if (!validation.valid) {
    return { accepted: false, errors: validation.errors };
  }
  logMessage('RECEIVED', message);
  return { accepted: true, messageId: message.messageId };
}

module.exports = {
  MESSAGE_TYPES,
  MESSAGE_STATUSES,
  createEnvelope,
  validateEnvelope,
  sendToAgent,
  receiveFromAgent,
  isKnownAgent,
};
