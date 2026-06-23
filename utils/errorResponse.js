/**
 * Governance Error Response Formatter
 * Provides consistent JSON error formatting for Phase 1 blocking
 */

const ERROR_CODES = {
  SECRET_IN_SLACK: {
    code: 'ERROR_SECRET_IN_SLACK',
    message: 'Secrets cannot be requested or accepted in Slack messages.',
    remediation: 'Use the execution_request endpoint for sensitive operations.',
    httpStatus: 403
  },
  DENIED_TOOL: {
    code: 'ERROR_DENIED_TOOL',
    message: 'This tool is not available in your current configuration.',
    remediation: 'Contact your administrator or use execution_request for restricted operations.',
    httpStatus: 403
  },
  UNVERIFIED_CLAIM: {
    code: 'ERROR_UNVERIFIED_CLAIM',
    message: 'Action claims must be accompanied by execution proof.',
    remediation: 'Use execution_request endpoint to execute actions with proper verification.',
    httpStatus: 403
  }
};

/**
 * Format a governance violation as a structured error response
 * @param {string} errorType - One of: SECRET_IN_SLACK, DENIED_TOOL, UNVERIFIED_CLAIM
 * @param {string} agentId - Agent ID
 * @param {string} details - Additional violation details
 * @returns {object} { statusCode, response: JSON error object }
 */
function format(errorType, agentId, details = '') {
  const errorSpec = ERROR_CODES[errorType];
  if (!errorSpec) {
    return {
      statusCode: 500,
      response: {
        error: 'INTERNAL_ERROR',
        message: 'Unknown error type: ' + errorType,
        agent_id: agentId,
        timestamp: new Date().toISOString()
      }
    };
  }

  return {
    statusCode: errorSpec.httpStatus,
    response: {
      error: errorSpec.code,
      message: errorSpec.message,
      remediation: errorSpec.remediation,
      agent_id: agentId,
      details: details || undefined,
      timestamp: new Date().toISOString()
    }
  };
}

/**
 * Log a governance block to the log file
 * @param {string} agentId - Agent ID
 * @param {string} errorType - Error type
 * @param {string} details - Violation details
 */
function logBlock(agentId, errorType, details) {
  const fs = require('fs');
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const logEntry = `[${timestamp}] GATE=BLOCKED | AGENT=${agentId} | BLOCK_TYPE=${errorType} | DETAILS="${details}"\n`;
  fs.appendFile('/var/log/agent-router.log', logEntry, 'utf8', (err) => {
    if (err) console.error('[errorResponse] Logging error:', err.message);
  });
}

module.exports = { format, logBlock, ERROR_CODES };
