const fs = require('fs');
const path = require('path');
const http = require('http');

// Phase 4: Slack posting via slack-gateway
// Agent-router calls slack-gateway's /post-approval-message endpoint
// Fallback to file logging if slack-gateway unavailable

const LOG_FILE = '/var/log/agent-router-approvals.log';
const SLACK_GATEWAY_HOST = process.env.SLACK_GATEWAY_HOST || 'localhost';
const SLACK_GATEWAY_PORT = process.env.SLACK_GATEWAY_PORT || 18790;

/**
 * Call slack-gateway to post approval message, fallback to file logging
 */
async function postApprovalRequest(requestId, agentId, action, target, justification, taskId, expiresAt) {
  try {
    const expiryDate = new Date(expiresAt);
    const hoursRemaining = Math.round((expiryDate - Date.now()) / (1000 * 60 * 60));

    const requestData = {
      requestId,
      agentId,
      action,
      target,
      justification,
      taskId: taskId || null,
      expiresAt
    };

    // Try to post to slack-gateway
    try {
      const result = await postToSlackGateway('/post-approval-message', requestData);
      if (result.ok) {
        console.log(`[approvalNotifier] Posted approval to Slack: ${requestId}`);
        // Also log to file for audit trail
        logApprovalEvent('approval_request', {
          request_id: requestId,
          agent_id: agentId,
          action,
          target,
          task_id: taskId,
          hours_remaining: hoursRemaining,
          message_ts: result.messageTs
        });
        return { ok: true, success: true, messageTs: result.messageTs, channelId: result.channelId };
      }
    } catch (slackErr) {
      console.warn(`[approvalNotifier] Slack gateway unavailable, falling back to file logging: ${slackErr.message}`);
    }

    // Fallback: file logging only
    logApprovalEvent('approval_request', {
      request_id: requestId,
      agent_id: agentId,
      action,
      target,
      task_id: taskId,
      hours_remaining: hoursRemaining
    });

    return {
      ok: true,
      success: true,
      messageTs: `pending_${requestId}`,
      channelId: 'openclaw-approvals'
    };

  } catch (err) {
    console.error('[approvalNotifier] Failed to post approval request:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Log approval decision
 */
function updateApprovalDecision(messageTs, decision, approver) {
  return new Promise((resolve) => {
    try {
      logApprovalEvent('approval_decision', {
        message_ts: messageTs,
        decision,
        approver
      });

      console.log(`[approvalNotifier] Updated approval decision: ${decision}`);
      resolve({ success: true });

    } catch (err) {
      console.error('[approvalNotifier] Failed to log approval decision:', err);
      resolve({ success: false, error: err.message });
    }
  });
}

/**
 * Log execution result
 */
function postExecutionResult(messageTs, requestId, executionResult) {
  return new Promise((resolve) => {
    try {
      logApprovalEvent('execution_result', {
        request_id: requestId,
        message_ts: messageTs,
        success: executionResult.success,
        result: executionResult.success ? 'success' : 'failed',
        error: executionResult.error || null
      });

      console.log(`[approvalNotifier] Logged execution result for ${requestId}`);
      resolve({ success: true });

    } catch (err) {
      console.error('[approvalNotifier] Failed to log execution result:', err);
      resolve({ success: false, error: err.message });
    }
  });
}

/**
 * Log escalation for expired requests
 */
function postEscalation(requestId, context) {
  try {
    logApprovalEvent('escalation', {
      request_id: requestId,
      agent_id: context.agentId,
      action: context.action,
      target: context.target,
      task_id: context.taskId,
      created_at: context.createdAt,
      expired_at: context.expiresAt
    });

    console.log(`[approvalNotifier] Logged escalation for expired ${requestId}`);
    return {
      success: true,
      slack_message_ts: `escalated_${requestId}`
    };

  } catch (err) {
    console.error('[approvalNotifier] Failed to log escalation:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Helper: log event to file
 */
function logApprovalEvent(type, data) {
  const event = {
    type,
    ...data,
    timestamp: new Date().toISOString()
  };
  const logEntry = `[${event.timestamp}] ${JSON.stringify(event)}\n`;
  fs.appendFileSync(LOG_FILE, logEntry);
}

/**
 * Helper: POST to slack-gateway with timeout
 */
function postToSlackGateway(endpoint, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const options = {
      hostname: SLACK_GATEWAY_HOST,
      port: SLACK_GATEWAY_PORT,
      path: endpoint,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      },
      timeout: 5000
    };

    const req = http.request(options, (res) => {
      let responseBody = '';
      res.on('data', d => { responseBody += d; });
      res.on('end', () => {
        try {
          const result = JSON.parse(responseBody);
          if (result.ok) {
            resolve(result);
          } else {
            reject(new Error(result.error || 'Slack gateway returned error'));
          }
        } catch (e) {
          reject(new Error(`Invalid JSON response from Slack gateway: ${e.message}`));
        }
      });
    });

    req.on('error', (err) => {
      reject(new Error(`Slack gateway connection failed: ${err.message}`));
    });

    req.on('timeout', () => {
      req.abort();
      reject(new Error('Slack gateway request timeout'));
    });

    req.write(body);
    req.end();
  });
}

module.exports = {
  postApprovalRequest,
  updateApprovalDecision,
  postExecutionResult,
  postEscalation
};
