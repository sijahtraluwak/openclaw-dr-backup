/**
 * NUCLEUS.md Injection — CK-504 Task Dependencies Preflight Check
 *
 * This code replaces the pseudocode blocking gates in NUCLEUS.md
 * Copy this into agent soul files as the task readiness check.
 *
 * Usage:
 *   1. Place dependency-resolver.js in /opt/agent-router/lib/
 *   2. Load in agent soul: const { checkTaskReady } = require('./lib/NUCLEUS-injection');
 *   3. Call before claiming task: if (!await checkTaskReady(taskId, notion)) { return; }
 */

const resolver = require('./dependency-resolver');

/**
 * NUCLEUS Task Readiness Check (CK-504)
 *
 * Before claiming any task, agent MUST verify:
 * 1. Dependency Check: All blockers are Done
 * 2. Blocker Metadata Check: If Status=Blocked, verify metadata
 * 3. Status Readiness Check: Skip tasks in Needs_Info state
 *
 * @param {string} taskId - Task ID to check (e.g., 'CK-001')
 * @param {object} notion - Notion client instance
 * @returns {Promise<object>} { ready: bool, reason: string, task: object }
 */
async function checkTaskReady(taskId, notion) {
  try {
    // Fetch task details
    const task = await resolver.fetchTask(taskId);

    // CHECK 1: Dependency Check (CK-504)
    const blockers = task.blockedBy || [];
    for (const blockerId of blockers) {
      let blockerTask;
      try {
        blockerTask = await resolver.fetchTask(blockerId);
      } catch (err) {
        console.error(`[NUCLEUS] Could not fetch blocker ${blockerId}`);
        return {
          ready: false,
          reason: `Blocker task ${blockerId} not accessible`,
          task,
        };
      }

      if (blockerTask.status !== 'Done') {
        console.log(
          `[NUCLEUS] Task ${taskId} blocked by ${blockerId} (status: ${blockerTask.status})`
        );
        return {
          ready: false,
          reason: `Blocked by ${blockerId} (${blockerTask.status})`,
          task,
        };
      }
    }

    // All blocking tasks are Done — continue to next check

    // CHECK 2: Blocker Metadata Check (CK-503)
    if (task.status === 'Blocked') {
      // Task is explicitly blocked — verify metadata
      // Note: Blocker_Type and Blocker_Reason would need to be fetched from Notion
      // This is a placeholder for the metadata validation logic
      console.warn(
        `[NUCLEUS] Task ${taskId} is Blocked — verify Blocker_Type and Blocker_Reason are set`
      );
      return {
        ready: false,
        reason: 'Task explicitly blocked — metadata check required',
        task,
      };
    }

    // CHECK 3: Status Readiness Check (CK-503)
    // Skip tasks with Needs_Info or other blocking readiness states
    // This would be based on Status_Readiness field
    // Placeholder for future status readiness logic

    // All checks passed
    return {
      ready: true,
      reason: 'All dependencies satisfied, ready to execute',
      task,
    };
  } catch (error) {
    console.error(`[NUCLEUS] Error checking task readiness for ${taskId}:`, error.message);
    return {
      ready: false,
      reason: `Error checking readiness: ${error.message}`,
      task: null,
    };
  }
}

/**
 * NUCLEUS Dependency Resolution Helper
 *
 * Get full dependency chain for a task (for reporting/logging)
 *
 * @param {string} taskId
 * @returns {Promise<array>} Ordered dependency chain
 */
async function getDependencyChain(taskId) {
  try {
    const result = await resolver.resolveDependencies(taskId);
    if (result.hasCycle) {
      console.warn(`[NUCLEUS] Circular dependency detected in chain for ${taskId}`);
    }
    return result.chain;
  } catch (error) {
    console.error(`[NUCLEUS] Error resolving dependencies for ${taskId}:`, error.message);
    return [taskId];
  }
}

/**
 * NUCLEUS Escalation Helper
 *
 * Check for and handle stale blockers
 * Typically run as a cron job (e.g., hourly or daily)
 *
 * @returns {Promise<object>} { escalated: number, alerts: array }
 */
async function checkForStaleBlocfers() {
  try {
    return await resolver.escalateStaleBlocfers(7);
  } catch (error) {
    console.error('[NUCLEUS] Error checking for stale blockers:', error.message);
    return { escalated: 0, alerts: [] };
  }
}

/**
 * NUCLEUS Circular Dependency Detector
 *
 * Run weekly to verify task graph is acyclic
 * Alert if any cycles found
 *
 * @returns {Promise<array>} Array of cycles found
 */
async function detectCycles() {
  try {
    const cycles = await resolver.detectCircularDependencies();
    if (cycles.length > 0) {
      console.warn(`[NUCLEUS] ${cycles.length} circular dependencies detected!`);
      cycles.forEach((cycle) => {
        console.warn(`[NUCLEUS] Cycle: ${cycle.join(' → ')}`);
      });
    }
    return cycles;
  } catch (error) {
    console.error('[NUCLEUS] Error detecting cycles:', error.message);
    return [];
  }
}

// ============================================================================
// MINIMAL AGENT INTEGRATION (3-5 lines)
// ============================================================================
//
// Add to agent soul/main loop:
//
//   const { checkTaskReady } = require('./lib/NUCLEUS-injection');
//   ...
//   for (const task of taskQueue) {
//     const readiness = await checkTaskReady(task.id, notion);
//     if (!readiness.ready) {
//       console.log(`Skipping: ${readiness.reason}`);
//       continue;
//     }
//     await executeTask(task);
//   }
//

module.exports = {
  checkTaskReady,
  getDependencyChain,
  checkForStaleBlocfers,
  detectCycles,
};
