// CK-624: Slack Transport Context Tool
// Exposes stored transport context via tool interface for agents

const { getContext } = require("./ck623-transport-context");

// ─────────────────────────────────────────────────────────────────────
// FUNCTION: Validate correlation_id format
// ─────────────────────────────────────────────────────────────────────
function validateCorrelationId(correlationId) {
  if (!correlationId || typeof correlationId !== "string") {
    return { valid: false, error: "correlation_id must be a non-empty string" };
  }

  // Validate CK-623 format: CK-623-<timestamp>-<random>
  if (!/^CK-623-\d+-[a-z0-9]+$/.test(correlationId)) {
    return { valid: false, error: "Invalid correlation_id format. Expected: CK-623-<timestamp>-<random>" };
  }

  return { valid: true };
}

// ─────────────────────────────────────────────────────────────────────
// FUNCTION: Get Slack transport context by correlation_id
// ─────────────────────────────────────────────────────────────────────
async function slackTransportContextGetTool(input) {
  // Validate input shape
  if (!input || typeof input !== "object") {
    return {
      status: "error",
      message: "Input must be an object with correlation_id"
    };
  }

  const { correlation_id } = input;

  // Validate correlation_id
  const validation = validateCorrelationId(correlation_id);
  if (!validation.valid) {
    return {
      status: "error",
      message: validation.error
    };
  }

  // Retrieve context from CK-623 store
  const ctx = getContext(correlation_id);

  if (ctx === null || ctx === undefined) {
    // Could not distinguish between "not found" and "expired"
    // Default to not_found; if TTL tracking is added later, can refine
    return {
      status: "not_found",
      message: "No context found for correlation_id. Context may have expired (5 min TTL)."
    };
  }

  // Context found - return sanitized response
  // Do NOT log full context object to avoid leaking identifiers
  console.log(`[CK-624] ✅ Context retrieved: ${correlation_id}`);

  return {
    status: "ok",
    context: {
      channel: ctx.channel || null,
      user: ctx.user || null,
      thread_ts: ctx.thread_ts || null,
      team_id: ctx.team_id || null,
      agent_id: ctx.agent_id || null
    }
  };
}

module.exports = {
  slackTransportContextGetTool,
  validateCorrelationId
};
