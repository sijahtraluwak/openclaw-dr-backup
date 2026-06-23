const fs = require('fs');

const LOG_FILE = '/var/log/agent-router.log';

// Format timestamp for logs
function formatTimestamp() {
  return new Date().toISOString().replace('T', ' ').substr(0, 19);
}

// Log approval event
function log(agentId, requestId, action, details) {
  try {
    const timestamp = formatTimestamp();
    const detailsStr = typeof details === 'string' ? details : JSON.stringify(details);

    const logEntry = `[${timestamp}] APPROVAL | REQUEST_ID=${requestId} | ACTION=${action} | AGENT=${agentId} | DETAILS=${detailsStr}`;

    fs.appendFileSync(LOG_FILE, logEntry + '\n');
  } catch (err) {
    console.error('[approvalAudit] Failed to write log:', err);
  }
}

// Log approval request posted
function logApprovalRequested(agentId, requestId, action, target) {
  log(agentId, requestId, 'request_posted', {
    action: action,
    target: target,
    timestamp: new Date().toISOString()
  });
}

// Log approval decision
function logApprovalDecision(agentId, requestId, decision, approver) {
  log(agentId, requestId, decision, {
    approver: approver,
    timestamp: new Date().toISOString()
  });
}

// Log execution
function logExecution(agentId, requestId, result, details) {
  log(agentId, requestId, 'execute', {
    result: result,
    ...details
  });
}

module.exports = {
  log,
  logApprovalRequested,
  logApprovalDecision,
  logExecution
};
