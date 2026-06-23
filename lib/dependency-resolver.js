// CK-504: Task Dependencies Engine
// Uses direct Notion API (HTTPS) pattern from notionApprovalSync.js

const https = require('https');

const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const NOTION_DB_ID = '2dd28547-eaa7-81f5-9f3f-e71e7632284f'; // Tasks DB

class DependencyResolver {
  constructor() {
    this.cache = {};
    this.resolving = new Set();
  }

  /**
   * Make direct HTTPS request to Notion API
   */
  notionRequest(method, path, body) {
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
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  }

  /**
   * Resolve all tasks blocked by taskId
   */
  async resolveDependencies(taskId) {
    if (this.cache[taskId]) return this.cache[taskId];
    if (this.resolving.has(taskId)) throw new Error(`[CK-504] Circular dependency: ${taskId}`);
    
    this.resolving.add(taskId);
    try {
      const task = await this.notionRequest('GET', `/v1/pages/${taskId}`, null);
      const blockedByProp = task.properties?.Blocked_By?.relation || [];
      const chain = [];
      
      for (const blocker of blockedByProp) {
        const subChain = await this.resolveDependencies(blocker.id);
        chain.push(...subChain);
      }
      
      chain.push(taskId);
      this.resolving.delete(taskId);
      this.cache[taskId] = chain;
      return chain;
    } catch (err) {
      this.resolving.delete(taskId);
      throw err;
    }
  }

  /**
   * Update Blocking_Status for a single task
   */
  async updateBlockingStatus(taskId, blockedTasks) {
    const isBlocked = blockedTasks.length > 0;
    const newStatus = isBlocked ? 'Blocked' : 'Ready';
    
    try {
      await this.notionRequest('PATCH', `/v1/pages/${taskId}`, {
        properties: {
          'Blocking_Status': {
            'select': { 'name': newStatus }
          }
        }
      });
      return { taskId, status: newStatus };
    } catch (err) {
      console.error(`[CK-504] Failed to update ${taskId}: ${err.message}`);
      throw err;
    }
  }

  /**
   * Get all tasks that depend on taskId (inverse relation)
   */
  async getBlockingTasks(taskId) {
    try {
      const query = {
        filter: {
          property: 'Blocked_By',
          relation: {
            contains: taskId
          }
        }
      };
      
      const response = await this.notionRequest('POST', `/v1/databases/${NOTION_DB_ID}/query`, query);
      return response.results.map(r => r.id);
    } catch (err) {
      console.error(`[CK-504] Failed to query blocking tasks: ${err.message}`);
      return [];
    }
  }
}

module.exports = DependencyResolver;
