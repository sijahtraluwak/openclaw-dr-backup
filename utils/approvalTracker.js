const fs = require('fs');
const path = require('path');
const approvalAudit = require('../utils/approvalAudit');
const approvalNotifier = require('../utils/approvalNotifier');

const QUEUE_DIR = '/opt/agent-router/queues';
const CHECK_INTERVAL = 60 * 60 * 1000; // 1 hour in milliseconds

let checkIntervalId = null;

/**
 * Check if a request has expired (24h timeout)
 * @param {string} requestId - Request ID to check
 * @returns {object} { expired: boolean, hoursRemaining: number }
 */
function checkExpired(requestId) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);
    if (!fs.existsSync(queueFile)) {
      return { expired: true, reason: 'request_not_found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    const expiresAt = new Date(queueEntry.expires_at);
    const now = new Date();

    const hoursRemaining = (expiresAt - now) / (1000 * 60 * 60);
    const expired = now > expiresAt;

    return {
      expired: expired,
      hoursRemaining: Math.max(0, Math.round(hoursRemaining * 10) / 10),
      expiresAt: queueEntry.expires_at,
      createdAt: queueEntry.created_at
    };
  } catch (err) {
    console.error('[approvalTracker] Failed to check expiry:', err);
    return {
      expired: false,
      error: err.message
    };
  }
}

/**
 * Mark a request as expired in the queue file
 * @param {string} requestId - Request ID to expire
 */
function markExpired(requestId) {
  try {
    const queueFile = path.join(QUEUE_DIR, `${requestId}.json`);
    if (!fs.existsSync(queueFile)) {
      return { success: false, error: 'Request not found' };
    }

    const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));

    // Update status
    queueEntry.approval_status = 'expired';
    queueEntry.expired_at = new Date().toISOString();

    // Write back to file
    fs.writeFileSync(queueFile, JSON.stringify(queueEntry, null, 2));

    return { success: true };
  } catch (err) {
    console.error('[approvalTracker] Failed to mark expired:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Scan all pending requests and auto-reject expired ones
 * @returns {object} { checked: number, expired: number }
 */
async function checkExpiredApprovals() {
  let checkedCount = 0;
  let expiredCount = 0;

  try {
    if (!fs.existsSync(QUEUE_DIR)) {
      return { checked: 0, expired: 0 };
    }

    const files = fs.readdirSync(QUEUE_DIR);

    for (const file of files) {
      if (!file.endsWith('.json')) {
        continue;
      }

      const requestId = file.replace('.json', '');
      checkedCount++;

      try {
        const queueFile = path.join(QUEUE_DIR, file);
        const queueEntry = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));

        // Skip if not pending
        if (queueEntry.approval_status !== 'pending') {
          continue;
        }

        // Check expiry
        const expiryStatus = checkExpired(requestId);
        if (!expiryStatus.expired) {
          continue;
        }

        // Mark as expired
        expiredCount++;
        markExpired(requestId);

        const agentId = queueEntry.agent_id;
        const action = queueEntry.action;
        const target = queueEntry.target;
        const taskId = queueEntry.task_id || 'unknown';

        // Log the auto-rejection
        approvalAudit.log(agentId, requestId, 'auto_reject', {
          reason: 'timeout_24h',
          createdAt: queueEntry.created_at,
          expiresAt: queueEntry.expires_at
        });

        // Post escalation notice to Slack
        try {
          await approvalNotifier.postEscalation(requestId, {
            agentId: agentId,
            action: action,
            target: target,
            taskId: taskId,
            createdAt: queueEntry.created_at,
            expiresAt: queueEntry.expires_at
          });
        } catch (err) {
          console.error('[approvalTracker] Failed to post escalation:', err);
          // Don't fail the loop, continue checking others
        }

      } catch (err) {
        console.error(`[approvalTracker] Error processing ${file}:`, err);
      }
    }

  } catch (err) {
    console.error('[approvalTracker] Failed to check expired approvals:', err);
  }

  return { checked: checkedCount, expired: expiredCount };
}

/**
 * Start the approval timeout checker interval
 */
function startTimeoutChecker() {
  console.log('[approvalTracker] Starting approval timeout checker (1-hour interval)');

  // Check immediately on startup
  checkExpiredApprovals().then(result => {
    console.log(`[approvalTracker] Initial check: ${result.checked} checked, ${result.expired} expired`);
  });

  // Then check every hour
  checkIntervalId = setInterval(() => {
    checkExpiredApprovals().then(result => {
      if (result.expired > 0) {
        console.log(`[approvalTracker] Interval check: ${result.checked} checked, ${result.expired} expired`);
      }
    });
  }, CHECK_INTERVAL);
}

/**
 * Stop the approval timeout checker interval
 */
function stopTimeoutChecker() {
  if (checkIntervalId) {
    clearInterval(checkIntervalId);
    checkIntervalId = null;
    console.log('[approvalTracker] Approval timeout checker stopped');
  }
}

module.exports = {
  checkExpired,
  markExpired,
  checkExpiredApprovals,
  startTimeoutChecker,
  stopTimeoutChecker
};
