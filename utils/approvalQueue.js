const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const QUEUE_DIR = '/opt/agent-router/queues';
const QUEUE_RETENTION_HOURS = 24;

// Ensure queue directory exists
if (!fs.existsSync(QUEUE_DIR)) {
  fs.mkdirSync(QUEUE_DIR, { recursive: true });
}

/**
 * Generate a request ID
 */
function generateRequestId() {
  return 'req-' + crypto.randomBytes(8).toString('hex').toUpperCase();
}

/**
 * Queue a HIGH_RISK request for approval
 */
function queue(requestId, agentId, action, target, justification, taskId) {
  try {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24h from now

    const queueEntry = {
      request_id: requestId,
      agent_id: agentId,
      action: action,
      target: target,
      task_id: taskId || null,
      justification: justification,
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      approval_status: 'pending',
      approved_at: null,
      approver: null,
      approver_user_id: null,
      execution_result: null,
      slack_message_ts: null,
      error_message: null
    };

    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);
    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    console.log(`[approvalQueue] Queued request: ${requestId}`);
    return { success: true, request_id: requestId };

  } catch (err) {
    console.error('[approvalQueue] Failed to queue request:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Get a queued request
 */
function get(requestId) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);

    if (!fs.existsSync(queueFile)) {
      return { found: false };
    }

    const data = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    return { found: true, data: data };

  } catch (err) {
    console.error('[approvalQueue] Failed to get request:', err);
    return { found: false, error: err.message };
  }
}

/**
 * Mark a request as approved
 */
function approve(requestId, approverName, approverUserId) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);

    if (!fs.existsSync(queueFile)) {
      return { success: false, error: 'Request not found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    queueEntry.approval_status = 'approved';
    queueEntry.approved_at = new Date().toISOString();
    queueEntry.approver = approverName;
    queueEntry.approver_user_id = approverUserId;

    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    console.log(`[approvalQueue] Approved request: ${requestId}`);
    return { success: true };

  } catch (err) {
    console.error('[approvalQueue] Failed to approve request:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Mark a request as rejected
 */
function reject(requestId, reason) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);

    if (!fs.existsSync(queueFile)) {
      return { success: false, error: 'Request not found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    queueEntry.approval_status = 'rejected';
    queueEntry.error_message = reason;

    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    console.log(`[approvalQueue] Rejected request: ${requestId}`);
    return { success: true };

  } catch (err) {
    console.error('[approvalQueue] Failed to reject request:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Store execution result for a request
 */
function setExecutionResult(requestId, executionResult) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);

    if (!fs.existsSync(queueFile)) {
      return { success: false, error: 'Request not found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    queueEntry.execution_result = executionResult;

    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    console.log(`[approvalQueue] Set execution result for: ${requestId}`);
    return { success: true };

  } catch (err) {
    console.error('[approvalQueue] Failed to set execution result:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Store Slack message timestamp for a request
 */
function setSlackMessageTs(requestId, messageTs, channelId) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);

    if (!fs.existsSync(queueFile)) {
      return { success: false, error: 'Request not found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    queueEntry.slack_message_ts = messageTs;
    queueEntry.slack_channel_id = channelId;

    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    return { success: true };

  } catch (err) {
    console.error('[approvalQueue] Failed to set Slack message ts:', err);
    return { success: false, error: err.message };
  }
}

/**
 * List all pending requests
 */
function listPending() {
  try {
    if (!fs.existsSync(QUEUE_DIR)) {
      return [];
    }

    const files = fs.readdirSync(QUEUE_DIR);
    const pending = [];

    for (const file of files) {
      if (!file.endsWith('.json')) {
        continue;
      }

      const queueFile = path.join(QUEUE_DIR, file);
      const data = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));

      if (data.approval_status === 'pending') {
        pending.push(data);
      }
    }

    return pending;

  } catch (err) {
    console.error('[approvalQueue] Failed to list pending requests:', err);
    return [];
  }
}

/**
 * Clean up old queue files (older than 24h)
 */
function cleanup() {
  try {
    if (!fs.existsSync(QUEUE_DIR)) {
      return { cleaned: 0 };
    }

    const files = fs.readdirSync(QUEUE_DIR);
    const now = Date.now();
    let cleanedCount = 0;

    for (const file of files) {
      if (!file.endsWith('.json')) {
        continue;
      }

      const queueFile = path.join(QUEUE_DIR, file);
      const stat = fs.statSync(queueFile);
      const ageHours = (now - stat.mtime.getTime()) / (1000 * 60 * 60);

      // Delete files older than retention period
      if (ageHours > QUEUE_RETENTION_HOURS) {
        fs.unlinkSync(queueFile);
        cleanedCount++;
      }
    }

    if (cleanedCount > 0) {
      console.log(`[approvalQueue] Cleaned up ${cleanedCount} old queue files`);
    }

    return { cleaned: cleanedCount };

  } catch (err) {
    console.error('[approvalQueue] Cleanup failed:', err);
    return { cleaned: 0, error: err.message };
  }
}

module.exports = {
  generateRequestId,
  queue,
  get,
  approve,
  reject,
  setExecutionResult,
  setSlackMessageTs,
  listPending,
  cleanup
};
