/**
 * cloudflareTools.js — Cloudflare Pages API tools for MPT site deployment
 * Account: myprivacytool@gmail.com (35cb17172c65a20f5cf1baf131485382)
 * Pages Project: wwwmyprivacytool
 * Token env: CLOUDFLARE_TOKEN_MPT (API Token with Pages write access)
 */

const https = require('https');

const CF_API = 'api.cloudflare.com';

// MPT Cloudflare config
const AGENT_CF_CONFIG = {
  'myprivacytool': {
    accountId: '35cb17172c65a20f5cf1baf131485382',
    projectName: 'wwwmyprivacytool',
    token: process.env.CLOUDFLARE_TOKEN_MPT || process.env.CF_API_TOKEN_MPT || '',
  },
};

function getConfig(agentId) {
  return AGENT_CF_CONFIG[agentId] || AGENT_CF_CONFIG['myprivacytool'];
}

function cfRequest(method, path, body, agentId) {
  return new Promise((resolve, reject) => {
    const config = getConfig(agentId);
    if (!config.token) {
      return reject(new Error('No Cloudflare token found — set CLOUDFLARE_TOKEN_MPT or CF_API_TOKEN_MPT in .env'));
    }
    
    const bodyStr = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: CF_API,
      path,
      method,
      headers: {
        'Authorization': `Bearer ${config.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'OpenClaw-MPT/1.0',
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
      },
    };
    
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) {
            reject(new Error(`Cloudflare ${res.statusCode}: ${parsed.errors?.[0]?.message || parsed.message || data.slice(0, 300)}`));
          } else {
            resolve(parsed);
          }
        } catch (e) { 
          if (res.statusCode >= 400) {
            reject(new Error(`Cloudflare ${res.statusCode}: ${data.slice(0, 300)}`));
          } else {
            resolve({ success: true, raw: data });
          }
        }
      });
    });
    
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const CLOUDFLARE_TOOL_DEFS = [
  {
    name: 'cf_pages_list_deployments',
    description: 'List recent deployments for the wwwmyprivacytool Cloudflare Pages project (shows status, URLs, dates)',
    input_schema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of deployments to return (default: 10, max: 100)' },
      },
    },
    handler: async (input, agentId) => {
      const config = getConfig(agentId);
      const limit = Math.min(input.limit || 10, 100);
      const path = `/client/v4/accounts/${config.accountId}/pages/projects/${config.projectName}/deployments?limit=${limit}`;
      const result = await cfRequest('GET', path, null, agentId);
      return result.result || result;
    },
  },

  {
    name: 'cf_pages_get_project',
    description: 'Get metadata for the wwwmyprivacytool Cloudflare Pages project (URLs, build settings, etc.)',
    input_schema: {
      type: 'object',
      properties: {},
    },
    handler: async (input, agentId) => {
      const config = getConfig(agentId);
      const path = `/client/v4/accounts/${config.accountId}/pages/projects/${config.projectName}`;
      const result = await cfRequest('GET', path, null, agentId);
      return result.result || result;
    },
  },

  {
    name: 'cf_pages_trigger_deploy',
    description: 'Trigger a new deployment of wwwmyprivacytool (rebuilds from linked GitHub repo main branch)',
    input_schema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Deployment message for the log (optional)' },
      },
    },
    handler: async (input, agentId) => {
      const config = getConfig(agentId);
      const path = `/client/v4/accounts/${config.accountId}/pages/projects/${config.projectName}/deployments`;
      const result = await cfRequest('POST', path, { message: input.message || 'Triggered by agent' }, agentId);
      return result.result || result;
    },
  },

  {
    name: 'cf_pages_get_deployment_status',
    description: 'Get detailed status of a specific deployment (build logs, URLs, status, timing)',
    input_schema: {
      type: 'object',
      properties: {
        deploymentId: { type: 'string', description: 'Deployment ID (from list_deployments)' },
      },
      required: ['deploymentId'],
    },
    handler: async (input, agentId) => {
      const config = getConfig(agentId);
      const path = `/client/v4/accounts/${config.accountId}/pages/projects/${config.projectName}/deployments/${input.deploymentId}`;
      const result = await cfRequest('GET', path, null, agentId);
      return result.result || result;
    },
  },

  {
    name: 'cf_pages_rollback',
    description: 'Rollback wwwmyprivacytool to a previous successful deployment',
    input_schema: {
      type: 'object',
      properties: {
        deploymentId: { type: 'string', description: 'Deployment ID to rollback to' },
      },
      required: ['deploymentId'],
    },
    handler: async (input, agentId) => {
      const config = getConfig(agentId);
      const path = `/client/v4/accounts/${config.accountId}/pages/projects/${config.projectName}/rollback`;
      const result = await cfRequest('POST', path, { deployment_id: input.deploymentId }, agentId);
      return result.result || result;
    },
  },
];

module.exports = { CLOUDFLARE_TOOL_DEFS, cfRequest };
