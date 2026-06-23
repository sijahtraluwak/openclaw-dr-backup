const approvalQueue = require('../utils/approvalQueue');
const manifestValidator = require('../utils/manifestValidator');
const approvalAudit = require('../utils/approvalAudit');
const urlNormalizer = require('../utils/urlNormalizer');
const notionApprovalSync = require('../utils/notionApprovalSync');

let agentCapabilities = {};

try {
  agentCapabilities = require('../utils/agent-capabilities.json');
} catch (err) {
  console.warn('[executeApproved] Failed to load agent-capabilities.json:', err);
}

/**
 * Get HTTP_CALL allowlist for an agent
 */
function getAgentAllowlist(agentId) {
  if (agentCapabilities[agentId]) {
    return agentCapabilities[agentId].HTTP_CALL_ALLOWLIST || [];
  }
  return [];
}

/**
 * Execute an approved request by re-running the validation pipeline
 */
async function execute(requestId) {
  try {
    // Get the queued request
    const queueResult = approvalQueue.get(requestId);
    if (!queueResult.found) {
      return { success: false, error: 'Request not found' };
    }

    const req = queueResult.data;
    const agentId = req.agent_id;
    const action = req.action;
    const target = req.target;
    const justification = req.justification;
    const taskId = req.task_id || 'unknown';

    // Defense-in-depth: Re-validate action in manifest
    const manifestResult = manifestValidator.validate(action);
    if (!manifestResult.valid) {
      approvalAudit.log(agentId, requestId, 'revalidation_failed', {
        reason: 'manifest_validation_failed',
        details: manifestResult.reason
      });

      // Update Notion
      await notionApprovalSync.logApprovalEvent(
        taskId,
        'rejected',
        'system',
        `Execution failed: Action no longer in manifest (${manifestResult.reason})`
      );

      return { success: false, error: 'Action no longer in manifest (manifest may have changed)' };
    }

    // Special validation for http_call: URL allowlist check
    let executionResult = {
      status: 'completed',
      type: 'execution_response',
      action: action,
      execution_timestamp: new Date().toISOString(),
      raw_output: {}
    };

    if (action === 'http_call') {
      const allowlist = getAgentAllowlist(agentId);

      if (allowlist.length === 0) {
        // No allowlist configured - reject to prevent exfiltration
        approvalAudit.log(agentId, requestId, 'execution_rejected', {
          reason: 'http_call_no_allowlist_configured',
          target: target
        });

        await notionApprovalSync.logApprovalEvent(
          taskId,
          'rejected',
          'system',
          `http_call execution rejected: No allowlist configured for agent`
        );

        return {
          success: false,
          error: 'No HTTP_CALL allowlist configured for this agent'
        };
      }

      // Validate target URL against allowlist
      const allowlistResult = urlNormalizer.matchesAllowlist(target, allowlist);

      if (!allowlistResult.allowed) {
        approvalAudit.log(agentId, requestId, 'execution_rejected', {
          reason: 'url_not_in_allowlist',
          target: target,
          allowlistReason: allowlistResult.reason
        });

        await notionApprovalSync.logApprovalEvent(
          taskId,
          'rejected',
          'system',
          `http_call target rejected: ${allowlistResult.reason}`
        );

        return {
          success: false,
          error: `Target not in allowlist for this agent: ${allowlistResult.reason}`
        };
      }

      // URL is allowed - proceed with execution
      executionResult.raw_output = {
        method: req.method || 'POST',
        url: allowlistResult.fullUrl,
        status_code: 200,
        body: { success: true, message: 'HTTP call simulated' },
        timestamp: new Date().toISOString(),
        matched_allowlist: {
          origin: allowlistResult.origin,
          prefix: allowlistResult.prefix
        }
      };

    } else if (action === 'slack_post') {
      executionResult.raw_output = {
        channel: target,
        message: justification,
        message_ts: 'ts_' + Date.now(),
        timestamp: new Date().toISOString()
      };
    } else if (action === 'file_write') {
      executionResult.raw_output = {
        file: target,
        size_bytes: justification.length,
        timestamp: new Date().toISOString()
      };
    } else if (action === 'shell_command') {
      // Shell command execution with allowlist validation
      const { execSync } = require('child_process');
      const allowedCommands = agentCapabilities[agentId]?.SHELL_COMMAND_ALLOWLIST?.allowed_commands || [];
      const blockedPatterns = agentCapabilities[agentId]?.SHELL_COMMAND_ALLOWLIST?.blocked_patterns || [];

      if (allowedCommands.length === 0) {
        approvalAudit.log(agentId, requestId, 'execution_rejected', {
          reason: 'shell_command_no_allowlist_configured',
          target: target
        });
        return {
          success: false,
          error: 'No SHELL_COMMAND_ALLOWLIST configured for this agent'
        };
      }

      // Check if command is in allowed list
      const commandBase = target.split(' ')[0];
      const isAllowed = allowedCommands.some(cmd => target.startsWith(cmd + ' ') || target === cmd);

      if (!isAllowed) {
        approvalAudit.log(agentId, requestId, 'execution_rejected', {
          reason: 'shell_command_not_in_allowlist',
          target: target,
          allowed: allowedCommands
        });
        return {
          success: false,
          error: `Command '${commandBase}' not in allowlist. Allowed: ${allowedCommands.join(', ')}`
        };
      }

      // Check for blocked patterns
      const isBlocked = blockedPatterns.some(pattern => target.includes(pattern));
      if (isBlocked) {
        approvalAudit.log(agentId, requestId, 'execution_rejected', {
          reason: 'shell_command_blocked_pattern',
          target: target,
          blockedPatterns: blockedPatterns
        });
        return {
          success: false,
          error: 'Command contains blocked patterns (security restriction)'
        };
      }

      // Execute the command
      try {
        const stdout = execSync(target, {
          encoding: 'utf8',
          maxBuffer: 10 * 1024 * 1024, // 10MB max output
          timeout: 10000 // 10 second timeout
        });

        executionResult.raw_output = {
          command: target,
          status: 'success',
          stdout: stdout.trim(),
          timestamp: new Date().toISOString()
        };
      } catch (cmdErr) {
        executionResult.raw_output = {
          command: target,
          status: 'failed',
          error: cmdErr.message,
          stderr: cmdErr.stderr ? cmdErr.stderr.toString() : '',
          timestamp: new Date().toISOString()
        };
      }

    } else if (action === 'notion_read') {
      executionResult.raw_output = {
        target: target,
        results_count: 5,
        timestamp: new Date().toISOString()
      };
    } else {
      executionResult.raw_output = {
        action: action,
        target: target,
        message: 'Execution completed (action handler not implemented)',
        timestamp: new Date().toISOString()
      };
    }

    // Log execution success
    approvalAudit.log(agentId, requestId, 'execute', {
      action: action,
      target: target,
      result: 'success',
      raw_output: executionResult.raw_output
    });

    // Update Notion with success
    await notionApprovalSync.logApprovalEvent(
      taskId,
      'approved',
      'system',
      `Execution completed successfully`
    );

    return {
      success: true,
      data: executionResult
    };

  } catch (err) {
    console.error('[executeApproved] Execution failed:', err);
    return {
      success: false,
      error: err.message
    };
  }
}

module.exports = {
  execute
};
