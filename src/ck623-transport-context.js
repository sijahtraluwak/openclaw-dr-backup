// CK-623: Transport Context Extraction & Management  
// Fixed: Removed /root/test_ck_623.log (EACCES permission error)

const contextStore = new Map();
const CONTEXT_TTL = 5 * 60 * 1000;

function generateCorrelationId() {
  const timestamp = Date.now();
  const random = Math.random().toString(36).slice(2, 9);
  return `CK-623-${timestamp}-${random}`;
}

function extractTransportContext(payload, agentId) {
  if (!payload || typeof payload !== "object") {
    throw new Error("CK-623: payload must be an object");
  }
  const ctx = {
    correlation_id: generateCorrelationId(),
    agent_id: agentId,
    channel: payload.channel || null,
    user: payload.user || null,
    thread_ts: payload.thread_ts || null,
    message_ts: payload.message_ts || null,
    team_id: payload.team_id || null,
    extracted_at: new Date().toISOString(),
    slack_metadata: {
      is_threaded: !!payload.thread_ts,
      has_history: !!payload.history,
      strict_reply_only: payload.strictReplyOnly === true
    }
  };
  return ctx;
}

function validateTransportContext(ctx) {
  if (!ctx || typeof ctx !== "object") {
    throw new Error("CK-623: context must be an object");
  }
  const required = ["correlation_id", "agent_id", "extracted_at"];
  for (const field of required) {
    if (!ctx[field]) {
      throw new Error(`CK-623: missing required field "${field}"`);
    }
  }
  if (!/^CK-623-\d+-[a-z0-9]+$/.test(ctx.correlation_id)) {
    throw new Error(`CK-623: invalid correlation_id format: ${ctx.correlation_id}`);
  }
  if (isNaN(new Date(ctx.extracted_at).getTime())) {
    throw new Error(`CK-623: invalid extracted_at timestamp`);
  }
  if (ctx.channel && typeof ctx.channel !== "string") {
    throw new Error("CK-623: channel must be a string");
  }
  if (ctx.user && typeof ctx.user !== "string") {
    throw new Error("CK-623: user must be a string");
  }
  if (ctx.thread_ts && typeof ctx.thread_ts !== "string") {
    throw new Error("CK-623: thread_ts must be a string");
  }
  return true;
}

function storeContext(ctx) {
  if (!ctx.correlation_id) {
    throw new Error("CK-623: cannot store context without correlation_id");
  }
  const key = ctx.correlation_id;
  contextStore.set(key, ctx);
  setTimeout(() => {
    if (contextStore.has(key)) {
      contextStore.delete(key);
    }
  }, CONTEXT_TTL);
  return key;
}

function getContext(correlationId) {
  return contextStore.get(correlationId) || null;
}

function logContext(action, ctx, note = "") {
  console.log(`[CK-623] ${action}: correlation_id=${ctx.correlation_id || "N/A"}`);
}

function processTransportContext(payload, agentId) {
  try {
    const ctx = extractTransportContext(payload, agentId);
    validateTransportContext(ctx);
    storeContext(ctx);
    console.log(`[CK-623] ✅ Context extracted: ${ctx.correlation_id}`);
    return { success: true, context: ctx };
  } catch (err) {
    console.error(`[CK-623] ❌ Error: ${err.message}`);
    return { success: false, error: err.message };
  }
}

module.exports = {
  generateCorrelationId,
  extractTransportContext,
  validateTransportContext,
  storeContext,
  getContext,
  logContext,
  processTransportContext,
  contextStore
};
