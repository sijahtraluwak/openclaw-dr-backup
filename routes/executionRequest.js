/**
 * Execution Request Handler
 * POST /execution-request/{agentId}
 * Validates and executes (or queues) execution requests
 */

const { validate: validateManifest } = require('../utils/manifestValidator');
const path = require('path');
const { validate: validateScope } = require('../utils/scopeValidator');
const { classify } = require('../utils/riskClassifier');
const { logExecution, logValidation, logRiskClassification } = require('../utils/blockMetrics');
const approvalQueue = require('../utils/approvalQueue');
const approvalNotifier = require('../utils/approvalNotifier');

/**
 * Handle execution request
 * @param {object} req - Express request
 * @param {object} res - Express response
 */
async function handle(req, res) {
  const agentId = req.params.agentId;
  const { task_id, action, target, command, justification } = req.body;

  // Validate required fields
  if (!action || !target) {
    logExecution(agentId, action || 'UNKNOWN', 'INVALID_REQUEST', 'Missing required fields');
    return res.status(400).json({
      error: 'INVALID_REQUEST',
      message: 'Required fields: action, target, command, justification',
      agent_id: agentId
    });
  }

  // Step 1: Manifest Validation
  const manifestResult = validateManifest(action);
  logValidation('manifest', agentId, action, target, manifestResult.valid, manifestResult.reason);

  if (!manifestResult.valid) {
    logExecution(agentId, action, 'MANIFEST_BLOCKED', manifestResult.reason);
    return res.status(403).json({
      error: 'ACTION_OUT_OF_SCOPE',
      message: `Action '${action}' is not available.`,
      available_actions: ['notion_read', 'slack_post', 'execution_request'],
      agent_id: agentId
    });
  }

  // Step 2: Scope Validation
  const scopeResult = await validateScope(action, target, task_id);
  logValidation('scope', agentId, action, target, scopeResult.valid, scopeResult.reason);

  if (!scopeResult.valid) {
    logExecution(agentId, action, 'SCOPE_BLOCKED', scopeResult.reason);
    const errorType = scopeResult.reason === 'CHANNEL_OUT_OF_SCOPE' ? 'CHANNEL_OUT_OF_SCOPE' : 'DB_OUT_OF_SCOPE';
    return res.status(403).json({
      error: errorType,
      message: `Target '${target}' is not in scope for this action.`,
      agent_id: agentId
    });
  }

  // Step 3: Risk Classification
  const riskResult = classify(action, target);
  logRiskClassification(action, target, riskResult.riskLevel, riskResult.reason);

  // Step 4: Check if this action requires approval for this agent (Phase 4)
  let requiresApproval = false;
  
  if (riskResult.riskLevel === 'HIGH') {
    // Load agent-specific approval requirements
    try {
      const agentCapabilitiesPath = path.join(__dirname, '../utils/agent-capabilities.json');
      const agentCapabilities = require(agentCapabilitiesPath);
      const agentConfig = agentCapabilities[agentId] || {};
      
      // Check if this agent requires approval for this action
      if (agentConfig.APPROVAL_REQUIRED_ACTIONS && 
          agentConfig.APPROVAL_REQUIRED_ACTIONS.includes(action)) {
        requiresApproval = true;
        console.log(`[executionRequest] Agent ${agentId} requires approval for ${action}`);
      } else if (agentConfig.APPROVAL_REQUIRED === true) {
        // Fallback: if agent has blanket APPROVAL_REQUIRED
        requiresApproval = true;
        console.log(`[executionRequest] Agent ${agentId} has blanket approval requirement`);
      }
    } catch (err) {
      console.warn(`[executionRequest] Could not load agent-capabilities for ${agentId}, defaulting to no approval:`, err.message);
      requiresApproval = false; // Default: don't require approval if config not found
    }
  }

  // Step 5: Execute or Queue
  const shouldQueue = riskResult.riskLevel === 'HIGH' && requiresApproval;
  
  if (!shouldQueue) {
    // Execute immediately (LOW_RISK or HIGH_RISK without approval requirement)
    logExecution(agentId, action, 'EXECUTED', riskResult.riskLevel === 'LOW' ? 'LOW_RISK auto-executed' : 'HIGH_RISK but no approval required for this agent');

    return res.status(200).json({
      type: 'execution_response',
      status: 'completed',
      action: action,
      risk_level: riskResult.riskLevel,
      raw_output: {
        action: action,
        target: target,
        executed_at: new Date().toISOString(),
        result: 'pending'
      },
      execution_timestamp: new Date().toISOString()
    });
  } else {
    // HIGH_RISK + APPROVAL_REQUIRED: Queue for approval (Phase 4)
    const requestId = approvalQueue.generateRequestId();
    const queueResult = approvalQueue.queue(requestId, agentId, action, target, justification || 'No justification provided', task_id);

    if (!queueResult.success) {
      logExecution(agentId, action, 'QUEUE_FAILED', queueResult.error);
      return res.status(500).json({
        error: 'QUEUE_ERROR',
        message: 'Failed to queue approval request',
        agent_id: agentId
      });
    }

    // Post approval notification to Slack (async, don't block response)
    const queueEntry = approvalQueue.get(requestId).data;
    approvalNotifier.postApprovalRequest(requestId, agentId, action, target, justification || 'No justification provided', task_id, queueEntry.expires_at)
      .then(slackResult => {
        if (slackResult.ok) {
          approvalQueue.setSlackMessageTs(requestId, slackResult.messageTs, slackResult.channelId);
          console.log('[executionRequest] Approval notification posted:', requestId);
        } else {
          console.error('[executionRequest] Failed to post approval notification:', slackResult.error);
        }
      })
      .catch(err => {
        console.error('[executionRequest] Error posting approval notification:', err);
      });

    logExecution(agentId, action, 'QUEUED', `HIGH_RISK pending approval (request_id=${requestId})`);

    return res.status(202).json({
      type: 'execution_queued',
      status: 'pending_approval',
      action: action,
      risk_level: 'HIGH',
      request_id: requestId,
      queue_message: `High-risk action queued for approval. Check #openclaw-approvals for status. Request ID: ${requestId}`,
      task_id: task_id || 'unknown',
      agent_id: agentId
    });
  }
}

module.exports = { handle };
