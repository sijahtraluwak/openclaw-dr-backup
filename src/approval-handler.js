class ApprovalHandler {
  constructor(slackClient, agentRouter) {
    this.slack = slackClient;
    this.router = agentRouter;
    this.pendingApprovals = new Map(); // taskId → { channel, timeout, resolve }
  }

  async requestApproval(taskId, message, timeoutSec = 1800) {
    const dmChannelId = 'D0AGXDG8RM2'; // OpenClaw Agent DM channel

    try {
      const msg = await this.slack.sendMessage(dmChannelId, message);

      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.pendingApprovals.delete(taskId);
          reject(new Error('Approval timeout after 30 min'));
        }, timeoutSec * 1000);

        this.pendingApprovals.set(taskId, { resolve, timeout, threadTs: msg.ts });
      });
    } catch (err) {
      console.error(`[ApprovalHandler] Failed to send approval request: ${err.message}`);
      throw err;
    }
  }

  async handleDMResponse(event) {
    // Listen for APPROVE or REJECT in DMs
    if (!event.text) return;

    const match = event.text.match(/^(APPROVE|REJECT)\s+(\w+)/i);
    if (!match) return;

    const [, action, taskId] = match;
    const pending = this.pendingApprovals.get(taskId);

    if (!pending) {
      try {
        await this.slack.sendMessage(event.channel, `❌ No pending approval for ${taskId}`);
      } catch (err) {
        console.error(`[ApprovalHandler] Failed to send response: ${err.message}`);
      }
      return;
    }

    clearTimeout(pending.timeout);
    this.pendingApprovals.delete(taskId);

    if (action.toUpperCase() === 'APPROVE') {
      try {
        await this.slack.react(event.channel, pending.threadTs, 'white_check_mark');
      } catch (err) {
        console.error(`[ApprovalHandler] Failed to react: ${err.message}`);
      }
      pending.resolve(true);
    } else {
      try {
        await this.slack.react(event.channel, pending.threadTs, 'x');
      } catch (err) {
        console.error(`[ApprovalHandler] Failed to react: ${err.message}`);
      }
      pending.resolve(false);
    }
  }
}

module.exports = ApprovalHandler;
