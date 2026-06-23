const https = require('https');

const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const NOTION_DB_ID = '2dd28547-eaa7-81f5-9f3f-e71e7632284f'; // Tasks DB

/**
 * Map approval status to Notion enum value
 */
const STATUS_MAP = {
  'pending': 'Pending',
  'approved': 'Approved',
  'rejected': 'Rejected',
  'expired': 'Expired'
};

/**
 * Make an HTTPS request to Notion API
 */
function notionRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.notion.com',
      port: 443,
      path: path,
      method: method,
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json'
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) {
            reject(new Error(`Notion API error ${res.statusCode}: ${data}`));
          } else {
            resolve(parsed);
          }
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on('error', reject);

    if (body) {
      req.write(JSON.stringify(body));
    }

    req.end();
  });
}

/**
 * Find page in Notion by task_id
 * @param {string} taskId - Task ID to search for
 * @returns {string|null} Page ID if found, null otherwise
 */
async function findPageByTaskId(taskId) {
  try {
    const body = {
      filter: {
        property: 'Task_ID',
        rich_text: {
          equals: taskId
        }
      }
    };

    const response = await notionRequest(
      'POST',
      `/v1/databases/${NOTION_DB_ID}/query`,
      body
    );

    if (response.results && response.results.length > 0) {
      return response.results[0].id;
    }

    return null;
  } catch (err) {
    console.error('[notionApprovalSync] Failed to find page by task_id:', err);
    return null;
  }
}

/**
 * Update approval status in Notion
 * @param {string} taskId - Task ID or page ID
 * @param {string} status - approval_status (pending|approved|rejected|expired)
 * @param {string} approver - Approver name/email (optional)
 * @param {string} notes - Additional notes (optional)
 * @returns {object} { success: boolean, error?: string }
 */
async function updateApprovalStatus(taskId, status, approver, notes) {
  try {
    // Find the page by task_id first
    let pageId = taskId;
    if (!taskId.match(/^[a-f0-9]{32}$|^[a-f0-9-]{36}$/)) {
      // taskId is not a Notion page ID, search for it
      pageId = await findPageByTaskId(taskId);
      if (!pageId) {
        console.warn(`[notionApprovalSync] Task ID not found in Notion: ${taskId}`);
        return { success: false, error: 'Task not found in Notion' };
      }
    }

    // Build properties to update
    const properties = {};

    // Set Approval_Status enum
    if (STATUS_MAP[status]) {
      properties['Approval_Status'] = {
        status: {
          name: STATUS_MAP[status]
        }
      };
    }

    // Set Approval_Decision_At date
    if (status !== 'pending') {
      properties['Approval_Decision_At'] = {
        date: {
          start: new Date().toISOString().split('T')[0]
        }
      };
    }

    // Set Approval_Notes text
    if (approver || notes) {
      let noteText = '';
      if (approver) {
        noteText += `Approved by ${approver} at ${new Date().toISOString()}\n`;
      }
      if (notes) {
        noteText += notes;
      }

      properties['Approval_Notes'] = {
        rich_text: [
          {
            text: {
              content: noteText.trim()
            }
          }
        ]
      };
    }

    if (Object.keys(properties).length === 0) {
      return { success: false, error: 'No properties to update' };
    }

    // Update the page
    const response = await notionRequest(
      'PATCH',
      `/v1/pages/${pageId}`,
      { properties }
    );

    console.log(`[notionApprovalSync] Updated page ${pageId}: status=${status}`);
    return { success: true, pageId };

  } catch (err) {
    console.error('[notionApprovalSync] Failed to update approval status:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Log approval event (fire-and-forget)
 */
async function logApprovalEvent(taskId, status, approver, notes) {
  try {
    await updateApprovalStatus(taskId, status, approver, notes);
  } catch (err) {
    // Fire-and-forget: log but don't throw
    console.error('[notionApprovalSync] Failed to log approval event:', err);
  }
}

module.exports = {
  updateApprovalStatus,
  logApprovalEvent,
  findPageByTaskId
};
