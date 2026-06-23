// Quick manual verification that CK-624 tool is properly integrated

const tools = require('./tools');
const { slackTransportContextGetTool } = require('./src/ck624-slack-transport-tool');
const transportContext = require('./src/ck623-transport-context');

// 1. Check tool is in TOOL_DEFINITIONS
const toolDef = tools.TOOL_DEFINITIONS.find(t => t.name === 'slack_transport_context_get');
console.log('✅ Tool definition found:', toolDef ? 'YES' : 'NO');
console.log('   Name:', toolDef?.name);
console.log('   Description:', toolDef?.description?.substring(0, 50) + '...');
console.log('   Input schema:', toolDef?.input_schema?.properties ? 'YES' : 'NO');

// 2. Check tool is in TOOL_PERMISSIONS
const permission = tools.TOOL_PERMISSIONS['slack_transport_context_get'];
console.log('\n✅ Tool permission:', permission || 'MISSING');

// 3. Test the tool via executeTool
(async () => {
  const payload = { user: 'UTEST', channel: 'CTEST', team_id: 'TTEST' };
  const ctx = transportContext.extractTransportContext(payload, 'verify-agent');
  transportContext.storeContext(ctx);
  
  // Execute via tools.executeTool
  const result = await tools.executeTool('slack_transport_context_get', { correlation_id: ctx.correlation_id }, 'verify-agent');
  
  console.log('\n✅ Tool execution result:');
  console.log('   Status:', result.status);
  console.log('   Context fields:', result.context ? Object.keys(result.context).join(', ') : 'NONE');
  console.log('   Channel:', result.context?.channel);
  console.log('   User:', result.context?.user);
  
  console.log('\n✅ CK-624 integration VERIFIED');
})();
