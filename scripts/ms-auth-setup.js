#!/usr/bin/env node
// ms-auth-setup.js — One-time Microsoft OAuth2 token setup for HotmailClaw
// Run: MS_CLIENT_ID=xxx MS_CLIENT_SECRET=xxx node /opt/agent-router/scripts/ms-auth-setup.js
// Then open the URL in a browser, sign in with the Hotmail account, and paste the code.

const readline = require('readline');
const { getAuthUrl, exchangeCode } = require('../microsoftAuthClient');

const REDIRECT_URI = 'http://localhost:3000/auth/callback';

async function main() {
  if (!process.env.MS_CLIENT_ID || !process.env.MS_CLIENT_SECRET) {
    console.error('\nERROR: Set MS_CLIENT_ID and MS_CLIENT_SECRET before running this script.\n');
    console.error('Usage: MS_CLIENT_ID=<id> MS_CLIENT_SECRET=<secret> node scripts/ms-auth-setup.js\n');
    process.exit(1);
  }

  const url = getAuthUrl(REDIRECT_URI);
  console.log('\n=== HotmailClaw — Microsoft Graph Auth Setup ===\n');
  console.log('1. Open this URL in a browser (sign in with the Hotmail/Outlook.com account):\n');
  console.log(url);
  console.log('\n2. After signing in and granting permissions, you will be redirected to:');
  console.log('   http://localhost:3000/auth/callback?code=...');
  console.log('   The page will show an error (no server running) — that is expected.');
  console.log('   Copy the "code" parameter value from the URL.\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code = await new Promise((resolve) => {
    rl.question('3. Paste the code here: ', (ans) => { rl.close(); resolve(ans.trim()); });
  });

  if (!code) {
    console.error('No code provided. Exiting.');
    process.exit(1);
  }

  try {
    const tokens = await exchangeCode(code, REDIRECT_URI);
    console.log('\nSuccess! Tokens saved to /root/rag/agents/hotmail/.ms-tokens.json');
    console.log('Token expires at:', new Date(tokens.expires_at).toISOString());
    console.log('Refresh token present:', !!tokens.refresh_token);
    console.log('\nHotmailClaw Microsoft Graph tools are now active.\n');
  } catch (e) {
    console.error('\nFailed to exchange code:', e.message);
    process.exit(1);
  }
}

main();
