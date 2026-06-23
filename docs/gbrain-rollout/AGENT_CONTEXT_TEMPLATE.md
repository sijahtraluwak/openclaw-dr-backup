# Agent Context Template for GBrain

When `capabilities.gbrain` is true, the agent-router reads
`openclaw/<agent_id>-context` from GBrain and injects it into the system prompt
as `## Brain Context (GBrain)`.

Use this template to create or populate context pages for agents.
Write the page via: `gbrain put openclaw/<agent_id>-context < context.md`

---

## Template

```markdown
---
type: context
agent: <AGENT_ID>
updated: <YYYY-MM-DD>
---

# <AGENT_ID> — Brain Context

## Mission
CONTEXT STUB — describe this agent's primary purpose and domain.

## Human Owner
CONTEXT STUB — who manages this agent (e.g., Chris Ransford, ops team).

## Key Channels
CONTEXT STUB — Slack channels, email addresses, or other communication channels.

## Core Responsibilities
CONTEXT STUB — list 3-5 key responsibilities or KPIs.

## Important Resources
CONTEXT STUB — links to Notion pages, external systems, dashboards.

## Recent Context
CONTEXT STUB — recent incidents, decisions, or changes relevant to this agent.
```

---

## How to Populate

### Manual (single agent)
```bash
# Create the markdown file with real content
cat > /tmp/agent-context.md << 'EOF'
---
type: context
agent: dolphins
updated: 2026-05-10
---

# dolphins — Brain Context

## Mission
DolphinsClaw manages research and knowledge synthesis for DolphinsIntuition.

## Human Owner
Chris Ransford

## Key Channels
#dolphins-ops, #general

## Core Responsibilities
- Research synthesis and report generation
- Knowledge base maintenance
- Cross-agent coordination for DolphinsIntuition sub-agents
EOF

# Write to GBrain
cd /opt/gbrain && /root/.bun/bin/bun run src/cli.ts put openclaw/dolphins-context < /tmp/agent-context.md
```

### Bulk (future task)
A future task should iterate over all 55 agents, generate context pages
from NUCLEUS.md + IDENTITY.md + SOUL.md content, and write them to GBrain.
This would give every agent rich context injection on every request.

## Verification
```bash
# Check if a context page exists
cd /opt/gbrain && /root/.bun/bin/bun run src/cli.ts get openclaw/<agent_id>-context

# Run the health check to see which agents lack context pages
node /opt/agent-router/scripts/gbrain-health-check.js
```
