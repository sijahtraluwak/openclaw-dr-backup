/**
 * githubTools.js — GitHub API tools for fleet-wide repo management
 * Default repo: krispyking/chrisransford (cransford/operator fallback)
 * Token env: GITHUB_TOKEN_<AGENTID> → fallback GITHUB_TOKEN_CRANSFORD
 * Covers: read files, create/update files, branches, PRs
 */

const https = require('https');

const GITHUB_API = 'api.github.com';
const DEFAULT_REPO = 'krispyking/chrisransford';

// Per-agent default repos — override DEFAULT_REPO for specific agents
const AGENT_DEFAULT_REPOS = {
  'cransford':         'krispyking/chrisransford',
  'dolphinsintuition': 'dolphinsintuition/DolphinsINTuition',
  'nowtrax':           'krispyking/nowtrax',
  'myprivacytool':     'MyPrivacyTOOL/myprivacytool',
};

function getDefaultRepo(agentId) {
  if (agentId && AGENT_DEFAULT_REPOS[agentId]) return AGENT_DEFAULT_REPOS[agentId];
  return DEFAULT_REPO;
}

function getToken(agentId) {
  if (agentId) {
    const perAgent = process.env['GITHUB_TOKEN_' + agentId.toUpperCase()];
    if (perAgent) return perAgent;
  }
  return process.env.GITHUB_TOKEN_CRANSFORD || process.env.GITHUB_TOKEN || '';
}

function ghRequest(method, path, body, agentId) {
  return new Promise((resolve, reject) => {
    const token = getToken(agentId);
    if (!token) return reject(new Error('No GitHub token found — set GITHUB_TOKEN_' + (agentId||'').toUpperCase() + ' or GITHUB_TOKEN_CRANSFORD'));
    const bodyStr = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: GITHUB_API,
      path,
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'OpenClaw-SijahtraClaw/1.0',
        'Content-Type': 'application/json',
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
            reject(new Error(`GitHub ${res.statusCode}: ${parsed.message || data.slice(0, 300)}`));
          } else {
            resolve(parsed);
          }
        } catch (e) { resolve(data); }
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const GITHUB_TOOL_DEFS = [

  {
    name: 'github_get_file',
    description: 'Get the content and SHA of a file from the Sijahtra website repo (sijahtraluwak/happy-space-planner). Returns decoded content as a string plus the SHA needed for updates.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path in the repo, e.g. "src/App.tsx" or "src/pages/Index.tsx"' },
        branch: { type: 'string', description: 'Branch name (default: main)' },
        repo: { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
      required: ['path'],
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const ref = args.branch ? `?ref=${encodeURIComponent(args.branch)}` : '';
      const data = await ghRequest('GET', `/repos/${repo}/contents/${args.path}${ref}`, null, agentId);
      if (!data.content) return { success: false, error: 'File not found or is a directory', data };
      const content = Buffer.from(data.content, 'base64').toString('utf8');
      return { success: true, path: args.path, sha: data.sha, content, size: data.size, branch: args.branch || 'main' };
    },
  },

  {
    name: 'github_update_file',
    description: 'Create or update a file in the Sijahtra website repo. Creates a commit. For updates, the current file SHA is required (get it first with github_get_file). For new files, omit sha.',
    input_schema: {
      type: 'object',
      properties: {
        path:    { type: 'string', description: 'File path in the repo, e.g. "src/App.tsx"' },
        content: { type: 'string', description: 'Full new file content as a plain string (not base64 — the tool encodes it)' },
        message: { type: 'string', description: 'Commit message' },
        sha:     { type: 'string', description: 'Current file SHA (required for updates, omit for new files)' },
        branch:  { type: 'string', description: 'Target branch (default: main). Use a feature branch like fix/seo-lcp for safety.' },
        repo:    { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
      required: ['path', 'content', 'message'],
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const body = {
        message: args.message,
        content: Buffer.from(args.content, 'utf8').toString('base64'),
        branch: args.branch || 'main',
        ...(args.sha ? { sha: args.sha } : {}),
      };
      const data = await ghRequest('PUT', `/repos/${repo}/contents/${args.path}`, body, agentId);
      return {
        success: true,
        path: args.path,
        branch: args.branch || 'main',
        commit_sha: data.commit?.sha,
        commit_url: data.commit?.html_url,
        message: args.message,
      };
    },
  },

  {
    name: 'github_list_files',
    description: 'List files and directories at a path in the Sijahtra website repo.',
    input_schema: {
      type: 'object',
      properties: {
        path:   { type: 'string', description: 'Directory path, e.g. "src/pages" or "src" (default: root)' },
        branch: { type: 'string', description: 'Branch name (default: main)' },
        repo:   { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const path = args.path || '';
      const ref = args.branch ? `?ref=${encodeURIComponent(args.branch)}` : '';
      const data = await ghRequest('GET', `/repos/${repo}/contents/${path}${ref}`, null, agentId);
      if (!Array.isArray(data)) return { success: false, error: 'Path is not a directory or not found', data };
      const files = data.map(f => ({ name: f.name, path: f.path, type: f.type, size: f.size }));
      return { success: true, path: path || '/', branch: args.branch || 'main', files };
    },
  },

  {
    name: 'github_create_branch',
    description: 'Create a new branch in the Sijahtra website repo from an existing branch or commit SHA.',
    input_schema: {
      type: 'object',
      properties: {
        branch:   { type: 'string', description: 'New branch name, e.g. "fix/seo-lcp" or "feat/homepage-update"' },
        from:     { type: 'string', description: 'Branch or commit SHA to branch from (default: main)' },
        repo:     { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
      required: ['branch'],
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const fromBranch = args.from || 'main';
      // Get the SHA of the source branch HEAD
      const refData = await ghRequest('GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(fromBranch)}`, null, agentId);
      const sha = refData.object?.sha;
      if (!sha) return { success: false, error: `Could not resolve SHA for branch: ${fromBranch}` };
      const body = { ref: `refs/heads/${args.branch}`, sha };
      const result = await ghRequest('POST', `/repos/${repo}/git/refs`, body, agentId);
      return { success: true, branch: args.branch, from: fromBranch, sha, ref: result.ref };
    },
  },

  {
    name: 'github_create_pr',
    description: 'Create a pull request in the Sijahtra website repo.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'PR title' },
        body:  { type: 'string', description: 'PR description / summary of changes' },
        head:  { type: 'string', description: 'Source branch (the branch with your changes)' },
        base:  { type: 'string', description: 'Target branch to merge into (default: main)' },
        repo:  { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
      required: ['title', 'head'],
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const body = {
        title: args.title,
        body: args.body || '',
        head: args.head,
        base: args.base || 'main',
      };
      const data = await ghRequest('POST', `/repos/${repo}/pulls`, body, agentId);
      return { success: true, pr_number: data.number, pr_url: data.html_url, title: data.title, state: data.state };
    },
  },

  {
    name: 'github_list_commits',
    description: 'List recent commits on a branch of the Sijahtra website repo.',
    input_schema: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: 'Branch name (default: main)' },
        limit:  { type: 'number', description: 'Number of commits to return (default 10, max 30)' },
        repo:   { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const branch = args.branch || 'main';
      const limit = Math.min(args.limit || 10, 30);
      const data = await ghRequest('GET', `/repos/${repo}/commits?sha=${branch}&per_page=${limit}`, null, agentId);
      if (!Array.isArray(data)) return { success: false, error: 'Could not fetch commits', data };
      const commits = data.map(c => ({
        sha: c.sha?.slice(0, 8),
        message: c.commit?.message?.split('\n')[0],
        author: c.commit?.author?.name,
        date: c.commit?.author?.date,
        url: c.html_url,
      }));
      return { success: true, branch, commits };
    },
  },

  {
    name: 'github_get_pr_status',
    description: 'Get the status of a pull request in the Sijahtra website repo — checks CI, merge status, and review state.',
    input_schema: {
      type: 'object',
      properties: {
        pr_number: { type: 'number', description: 'PR number' },
        repo:      { type: 'string', description: 'Repo in owner/name format (default: krispyking/chrisransford)' },
      },
      required: ['pr_number'],
    },
    handler: async (args, agentId) => {
      const repo = args.repo || getDefaultRepo(agentId);
      const pr = await ghRequest('GET', `/repos/${repo}/pulls/${args.pr_number}`, null, agentId);
      const checks = await ghRequest('GET', `/repos/${repo}/commits/${pr.head?.sha}/check-runs`, null, agentId).catch(() => null);
      return {
        success: true,
        pr_number: pr.number,
        title: pr.title,
        state: pr.state,
        mergeable: pr.mergeable,
        merged: pr.merged,
        head_branch: pr.head?.ref,
        base_branch: pr.base?.ref,
        pr_url: pr.html_url,
        check_runs: checks?.check_runs?.map(c => ({ name: c.name, status: c.status, conclusion: c.conclusion })) || [],
      };
    },
  },

];

module.exports = { GITHUB_TOOL_DEFS };
