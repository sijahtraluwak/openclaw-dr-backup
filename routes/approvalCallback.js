/**
 * Approval Callback Handler
 * Handles button clicks from approval requests
 * POST /approval-callback
 */

const approvalQueue = require('../utils/approvalQueue');
const approvalNotifier = require('../utils/approvalNotifier');
const approvalAudit = require('../utils/approvalAudit');
const executeApproved = require('../utils/executeApproved');

// Optional: Verify Slack signature (disabled for Phase 3 testing, enable in Phase 4)
function verifySlackSignature(req) {
  // TODO: Implement proper Slack signature verification
  // For Phase 3, we just log the callback
  return true;
}

// Handle Slack interactive message (button click) or direct approval
async function handle(req, res) {
  try {
    const body = req.body;
    
    if (process.env.APPROVAL_DEBUG === '1') {
      console.log('[APPROVAL_DEBUG] /approval-callback received:', {
        request_id: body.request_id,
        decision: body.decision,
        approver: body.approver || body.user_id
      });
    }

    // Support two formats:
    // 1. Slack interactive message payload
    // 2. Direct JSON with { request_id, decision, approver }

    let requestId, decision, userId, userName;

    if (body.payload) {
      // Slack format
      const payload = typeof body.payload === 'string' ? JSON.parse(body.payload) : body.payload;
      const action = payload.actions?.[0];
      const actionValue = action?.value;

      if (!actionValue) {
        return res.status(400).json({ error: 'No action value' });
      }

      const parts = actionValue.split('_');
      decision = parts[0]; // "approve" or "reject"
      requestId = parts.slice(1).join('_'); // Rest is request ID
      userId = payload.user?.id || 'slack-user';
      userName = payload.user?.username || payload.user?.id || 'slack-user';
    } else {
      // Direct format
      requestId = body.request_id;
      decision = body.decision;
      userId = body.user_id || 'test-user';
      userName = body.approver || 'test-user';
    }

    if (!requestId || !['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid request_id or decision' });
    }

    // Get queued request
    const queueResult = approvalQueue.get(requestId);
    if (!queueResult.found) {
      console.error('[approvalCallback] Request not found:', requestId);
      return res.status(404).json({ error: 'Request not found' });
    }

    const queueEntry = queueResult.data;
    const agentId = queueEntry.agent_id;

    // Log the decision
    approvalAudit.log(agentId, requestId, decision, { userId, userName });

    if (decision === 'approve') {
      // Approve the request
      const approveResult = approvalQueue.approve(requestId, userName);
      if (!approveResult.success) {
        return res.status(500).json({ error: 'Failed to approve request' });
      }
      
      if (process.env.APPROVAL_DEBUG === '1') {
        console.log('[APPROVAL_DEBUG] Request approved, updating queue', {
          request_id: requestId,
          approver: userName
        });
      }

      // Execute the approved request
      const execResult = await executeApproved.execute(requestId);
      if (execResult.success) {
        approvalQueue.setExecutionResult(requestId, execResult.data);
      }

      if (process.env.APPROVAL_DEBUG === '1') {
        console.log('[APPROVAL_DEBUG] Execution complete:', {
          request_id: requestId,
          success: execResult.success,
          execution_result: execResult.data?.raw_output || execResult.error
        });
      }
      
      approvalAudit.log(agentId, requestId, 'execute', {
        userId,
        userName,
        result: execResult.success ? 'success' : 'failed',
        error: execResult.error
      });

      return res.status(200).json({ status: 'approved', request_id: requestId, result: execResult });

    } else if (decision === 'reject') {
      // Reject the request
      const rejectResult = approvalQueue.reject(requestId, 'Rejected by ' + userName);
      if (!rejectResult.success) {
        return res.status(500).json({ error: 'Failed to reject request' });
      }

      return res.status(200).json({ status: 'rejected', request_id: requestId });
    }

  } catch (err) {
    console.error('[approvalCallback] Error processing callback:', err);
    return res.status(500).json({ error: err.message });
  }
}

module.exports = {
  handle
};
