# New Agent Runbook — v2
**Replaces:** Original `New Agent Runbook` (v1)  
**Time to complete:** ~25 minutes  
**Last updated:** 2026-06-04 (based on LegalTOOLClaw deployment lessons)

---

## Key changes from v1

- **Socket Mode is SKIPPED** — new apps have unreliable event delivery. Use the polling bridge instead.
- **Slack pre-flight is done entirely before deployment** — every step in the correct order.
- **CHANNEL_ROUTES is a mandatory step** — it was missing from v1 and silently drops all messages.
- **Polling bridge template** — copy from `/opt/legaltoolclaw-bridge/index.js`, change 3 constants.

---

## Prerequisites — gather these FIRST before touching the droplet

### Step 0A: Create the Slack App (api.slack.com)

Do ALL of these in order before getting any tokens:

1. Go to **api.slack.com/apps** → **Create New App** → **From scratch**
   - App Name: `{AGENT_NAME}` (e.g. `LegalTOOL.IO`)
   - Workspace: KrispyKing Projects

2. **Settings → Socket Mode** → Enable Socket Mode → ON
   - Generate App-Level Token: name=`socket`, scope=`connections:write`
   - **Copy the `xapp-1-...` token**

3. **Features → Event Subscriptions** → Enable Events → ON
   - Subscribe to Bot Events → Add:
     - `app_mention`
     - `message.channels`
   - **Save Changes** ← easy to miss

4. **Features → OAuth & Permissions** → Bot Token Scopes → Add:
   - `app_mentions:read`, `channels:history`, `channels:read`, `chat:write`
   - `groups:history`, `groups:read`, `im:history`, `im:read`, `im:write`
   - `reactions:write`, `users:read`

5. **Install App** → Install to Workspace → Authorise
   - **Copy the `xoxb-...` Bot Token**

6. **Create the Slack channel** in Slack: `#{AGENT_ID}-io` (lowercase)
   - Invite the bot: type `/invite @{APP_NAME}` in the channel
   - **Copy the channel ID**: from the URL when in that channel, or via API (see Step 5 below)

You now have: `xapp-...`, `xoxb-...`, channel ID. Fill these into the steps below.

---

## Step 1: Create the OpenClaw agent

```bash
ssh root@165.232.173.166

# Create agent
openclaw agents add {AGENT_ID} \
  --workspace /root/.openclaw/agents/{AGENT_ID}/workspace \
  --non-interactive

# Fix gateway config (ALWAYS needed after first agent add or if gateway.json is new)
openclaw config set gateway.mode local

# Restart gateway
systemctl --user restart openclaw-gateway
sleep 5
openclaw gateway status | grep Runtime
# Expected: Runtime: running
```

---

## Step 2: Write agent context files

```bash
# Create the rag/agents directory (what agent-router reads)
mkdir -p /root/rag/agents/{AGENT_ID}

# Write SOUL.md
cat > /root/rag/agents/{AGENT_ID}/SOUL.md << 'EOF'
# SOUL.md — {AGENT_NAME}

You are {AGENT_NAME}. [DESCRIBE CORE PERSONALITY AND BEHAVIOUR RULES]

## Core Behaviour
- Be concise and direct
- Have opinions; don't just agree
- Escalate clearly when something is out of scope

## Boundaries
- Keep sessions isolated; don't reference other users' information
- Say explicitly when something is beyond your scope
EOF

# Write NUCLEUS.md
cat > /root/rag/agents/{AGENT_ID}/NUCLEUS.md << 'EOF'
# NUCLEUS.md — {AGENT_NAME} Operating Instructions

## Identity
- Agent: {AGENT_NAME} (agent_id: {AGENT_ID})
- Purpose: [ONE SENTENCE PURPOSE]
- Operator: Chris Ransford / OpenClaw fleet

## Capabilities
[LIST WHAT THIS AGENT CAN DO]

## Out of Scope
[LIST WHAT THIS AGENT CANNOT DO]

## Output Format
- Default: bullet points + headers
- Always caveat when appropriate
EOF

# Write IDENTITY.md
cat > /root/rag/agents/{AGENT_ID}/IDENTITY.md << 'EOF'
# IDENTITY.md — {AGENT_NAME}

- Name: {AGENT_NAME}
- Agent ID: {AGENT_ID}
- Emoji: [PICK ONE]
- Vibe: [SHORT DESCRIPTION]
- Operator: Chris Ransford
EOF
```

---

## Step 3: Add Slack tokens to bots.json files

```bash
# Replace BOT_TOKEN, APP_TOKEN, AGENT_ID, CHANNEL_ID below
python3 << 'PYEOF'
import json

BOT_TOKEN  = "xoxb-REPLACE"
APP_TOKEN  = "xapp-REPLACE"
AGENT_ID   = "REPLACE"
CHANNEL_ID = "REPLACE"   # e.g. C0B810JH3J7

entry = {
    "botToken": BOT_TOKEN,
    "appToken": APP_TOKEN,
    "endpoint": f"http://localhost:18800/{AGENT_ID}"
}

for path in ["/opt/slack-gateway/bots.json", "/opt/agent-router/bots-slack.json"]:
    with open(path) as f: d = json.load(f)
    if AGENT_ID in d:
        print(f"{path}: already exists, skipping")
    else:
        d[AGENT_ID] = entry
        with open(path, "w") as f: json.dump(d, f, indent=2)
        print(f"{path}: added {AGENT_ID} ({len(d)} agents total)")
PYEOF
```

---

## Step 4: Add CHANNEL_ROUTES entry to slack-gateway

```bash
# Get the channel ID if you don't have it yet
AGENT_ID="REPLACE"
BOT_TOKEN="xoxb-REPLACE"

curl -s "https://slack.com/api/conversations.list?limit=200&types=public_channel" \
  -H "Authorization: Bearer $BOT_TOKEN" \
  | python3 -c "
import json,sys
d=json.load(sys.stdin)
for c in d.get('channels',[]):
    if '$AGENT_ID' in c['name'].lower():
        print(c['id'], c['name'], 'is_member:', c.get('is_member'))
"

# Then add to CHANNEL_ROUTES in index.js
# Find the last entry in CHANNEL_ROUTES and append after it:
CHANNEL_ID="REPLACE"   # from above

cp /opt/slack-gateway/index.js /opt/slack-gateway/index.js.bak-${AGENT_ID}-$(date +%Y%m%d-%H%M%S)

# Add the channel route (inserts before the closing brace of CHANNEL_ROUTES)
sed -i "s/'C0ARX4T7LR2': '12eblock5',/'C0ARX4T7LR2': '12eblock5',\n  '${CHANNEL_ID}': '${AGENT_ID}',/" \
  /opt/slack-gateway/index.js

# Verify
grep "$AGENT_ID" /opt/slack-gateway/index.js
```

---

## Step 5: Deploy the polling bridge (SKIP Socket Mode entirely)

**Why not Socket Mode?** New Slack apps have unreliable Socket Mode event delivery even with correct configuration. The polling bridge is simpler, always works, and is already battle-tested.

```bash
# Create bridge directory
mkdir -p /opt/${AGENT_ID}-bridge

# Copy and adapt template from legaltoolclaw
cp /opt/legaltoolclaw-bridge/index.js /opt/${AGENT_ID}-bridge/index.js

# Edit the 3 constants at the top
nano /opt/${AGENT_ID}-bridge/index.js
# Change:
#   BOT_TOKEN    = 'xoxb-REPLACE'
#   CHANNEL_ID   = 'REPLACE'        (the #proj-{agent} channel ID)
#   BOT_USER_ID  = 'REPLACE'        (the bot's user ID — get from auth.test below)
#   ROUTER_URL   = 'http://localhost:18800/REPLACE'

# Get the bot's user ID
curl -s "https://slack.com/api/auth.test" \
  -H "Authorization: Bearer xoxb-REPLACE" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('bot_id:', d.get('bot_id'), 'user_id:', d.get('user_id'))"

# Start the bridge
pm2 start /opt/${AGENT_ID}-bridge/index.js --name ${AGENT_ID}-bridge
sleep 5
pm2 logs ${AGENT_ID}-bridge --lines 5 --nostream 2>&1 | grep -v "^$" | tail -3
# Expected: [${AGENT_ID}-bridge] Polling every 5000ms — ready
```

---

## Step 6: Restart slack-gateway

```bash
pm2 restart slack-gateway
sleep 8
pm2 logs slack-gateway --lines 5 --nostream 2>&1 | grep "Gateway running"
# Expected: Gateway running [all]: NN/NN bots online
```

---

## Step 7: Add to NOTION_WRITE_WHITELIST + restart agent-router

```bash
# First create the Notion hub page for this agent manually in Notion
# (or have another agent create it, note the page ID)
NOTION_PAGE_ID="REPLACE"   # e.g. 37528547-eaa7-815a-b654-d9236726b251

# Add to both whitelists
cp /opt/agent-router/index.js  /opt/agent-router/index.js.bak-${AGENT_ID}-notion-$(date +%Y%m%d-%H%M%S)
cp /opt/agent-router/tools.js  /opt/agent-router/tools.js.bak-${AGENT_ID}-notion-$(date +%Y%m%d-%H%M%S)

# Add to index.js NOTION_WRITE_WHITELIST (after the opening brace)
sed -i "s/const NOTION_WRITE_WHITELIST = {/const NOTION_WRITE_WHITELIST = {\n  \"${AGENT_ID}\":  \"${NOTION_PAGE_ID}\", \/\/ ${AGENT_NAME} hub/" \
  /opt/agent-router/index.js

# Add to tools.js NOTION_WRITE_WHITELIST
sed -i "s/const NOTION_WRITE_WHITELIST = {/const NOTION_WRITE_WHITELIST = {\n  \"${AGENT_ID}\":  \"${NOTION_PAGE_ID}\", \/\/ ${AGENT_NAME} hub/" \
  /opt/agent-router/tools.js

# Restart to load the updated whitelist
pm2 restart agent-router
sleep 5
pm2 describe agent-router | grep status
```

---

## Step 8: Silence the health monitor

```bash
AGENT_ID="REPLACE"
ANTHROPIC_KEY=$(grep -o '"token": "sk-ant[^"]*"' /root/.openclaw/agents/main/agent/auth-profiles.json | head -1 | cut -d'"' -f4)

# Create the auth-profiles.json the health checker expects
mkdir -p /root/.openclaw/agents/${AGENT_ID}/agent
cat > /root/.openclaw/agents/${AGENT_ID}/agent/auth-profiles.json << AUTHEOF
{
  "anthropic": {
    "token": "${ANTHROPIC_KEY}"
  }
}
AUTHEOF
chmod 600 /root/.openclaw/agents/${AGENT_ID}/agent/auth-profiles.json

# Add to bot-page-map.json (health monitor Notion page tracking)
# Get your agent's Notion page ID and add it
python3 << PYEOF
import json
path = "/opt/monitoring/bot-page-map.json"
with open(path) as f: d = json.load(f)
if "${AGENT_ID}" not in d:
    d["${AGENT_ID}"] = "REPLACE_WITH_NOTION_PAGE_ID"
    with open(path, "w") as f: json.dump(d, f, indent=2)
    print("Added ${AGENT_ID} to bot-page-map.json")
else:
    print("Already present")
PYEOF
```

---

## Step 9: Smoke test

```bash
# Direct endpoint test
curl -s -X POST http://localhost:18800/${AGENT_ID} \
  -H "Content-Type: application/json" \
  -d '{"text": "What do you do?", "user": "smoke_test"}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin).get('text','')[:120])"

# Then test via Slack — send a message in #{AGENT_ID}-io
# Response should appear within 10s
```

---

## Step 10: Save PM2 config

```bash
pm2 save
echo "Done. Check pm2 list for all processes."
```

---

## Post-deploy checklist

- [ ] `openclaw agents list` shows the new agent
- [ ] `pm2 list` shows `{AGENT_ID}-bridge` as online
- [ ] `pm2 logs {AGENT_ID}-bridge` shows `Polling every 5000ms — ready`
- [ ] Smoke test returns a relevant response
- [ ] Slack message → response in channel within 10s
- [ ] `pm2 save` done
- [ ] Agent entry in `bot-page-map.json`
- [ ] `auth-profiles.json` created (silences health monitor)
- [ ] Notion hub page created for the agent
- [ ] NOTION_WRITE_WHITELIST updated in both `index.js` and `tools.js`
- [ ] Agent-router restarted after whitelist update

---

## Template bridge file reference

The bridge template is at `/opt/legaltoolclaw-bridge/index.js`.

**The only 4 constants you need to change:**
```javascript
const BOT_TOKEN    = 'xoxb-...';        // from Slack app OAuth page
const CHANNEL_ID   = 'C0B810JH3J7';    // from conversations.list API call
const BOT_USER_ID  = 'U0B87BCFTA6';    // from auth.test API call
const ROUTER_URL   = 'http://localhost:18800/{AGENT_ID}';
```

**Do NOT use node-fetch.** Node.js 22 has `fetch` built in — no require needed.

---

## Notes on the Slack app setup (the part previously called "GitHub")

The api.slack.com dashboard is the only part that can't be scripted. The key lesson is **order of operations**:

```
Create app
  → Enable Socket Mode → get xapp token
  → Add event subscriptions (app_mention + message.channels)
  → Add OAuth scopes
  → Install to workspace → get xoxb token
  → Create channel → invite bot
```

If you install BEFORE adding event subscriptions, Socket Mode won't deliver events, and no amount of reinstalling or token rotation will fix it. This cost 3 hours during LegalTOOLClaw's deployment.

**The polling bridge makes this less critical** — even if Socket Mode breaks, the bridge will pick up messages via the REST API. But still follow the correct order so both paths work.
