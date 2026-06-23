// googleNetworkTools.js — VPC, Firewall, Load Balancing, NAT, CDN, Armor, Router
"use strict";
const { google } = require("googleapis");

function getAuth(agentId) {
  const gc = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
  return gc.oauth2Client;
}
function getProjectId(agentId) {
  try {
    const creds = JSON.parse(require("fs").readFileSync(`/root/rag/agents/${agentId}/google_auth/credentials.json`));
    return creds.installed?.project_id || creds.web?.project_id || "unknown";
  } catch { return "unknown"; }
}

const NETWORK_TOOL_DEFS = [
  // ── VPC Networks ──────────────────────────────────────────
  {
    name: "vpc_list_networks",
    description: "List VPC networks in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.networks.list({ project: p });
        return { networks: (res.data.items || []).map(n => ({ name: n.name, subnetMode: n.subnetMode, autoCreateSubnetworks: n.autoCreateSubnetworks, creationTimestamp: n.creationTimestamp })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vpc_list_subnets",
    description: "List subnets in the project",
    input_schema: { type: "object", properties: { region: { type: "string", description: "Region (e.g. us-central1). Leave empty for all regions." } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        if (params.region) {
          const res = await compute.subnetworks.list({ project: p, region: params.region });
          return { subnets: (res.data.items || []).map(s => ({ name: s.name, network: s.network, ipCidrRange: s.ipCidrRange, region: s.region, privateIpGoogleAccess: s.privateIpGoogleAccess })) };
        }
        const res = await compute.subnetworks.aggregatedList({ project: p });
        const all = [];
        for (const [, data] of Object.entries(res.data.items || {})) {
          (data.subnetworks || []).forEach(s => all.push({ name: s.name, network: s.network, ipCidrRange: s.ipCidrRange, region: s.region }));
        }
        return { subnets: all };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vpc_create_network",
    description: "Create a new VPC network",
    input_schema: { type: "object", properties: { name: { type: "string" }, autoCreateSubnetworks: { type: "boolean" } }, required: ["name"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.networks.insert({ project: p, requestBody: { name: params.name, autoCreateSubnetworks: params.autoCreateSubnetworks !== false } });
        return { operation: res.data.name, status: res.data.status, targetLink: res.data.targetLink };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Firewall Rules ────────────────────────────────────────
  {
    name: "firewall_list_rules",
    description: "List all firewall rules in the project",
    input_schema: { type: "object", properties: { network: { type: "string", description: "Filter by network name" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const filter = params.network ? `network="${params.network}"` : undefined;
        const res = await compute.firewalls.list({ project: p, filter });
        return { firewalls: (res.data.items || []).map(f => ({ name: f.name, direction: f.direction, priority: f.priority, allowed: f.allowed, denied: f.denied, sourceRanges: f.sourceRanges, targetTags: f.targetTags, disabled: f.disabled })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firewall_create_rule",
    description: "Create a firewall allow/deny rule",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        network: { type: "string", description: "Network name (e.g. default)" },
        direction: { type: "string", enum: ["INGRESS", "EGRESS"] },
        priority: { type: "number" },
        allowed: { type: "array", description: "e.g. [{IPProtocol:'tcp', ports:['80','443']}]" },
        sourceRanges: { type: "array", description: "e.g. ['0.0.0.0/0']" },
        targetTags: { type: "array", description: "Target instance tags" }
      },
      required: ["name", "network", "allowed"]
    },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.firewalls.insert({ project: p, requestBody: { name: params.name, network: `global/networks/${params.network}`, direction: params.direction || "INGRESS", priority: params.priority || 1000, allowed: params.allowed, sourceRanges: params.sourceRanges || ["0.0.0.0/0"], targetTags: params.targetTags } });
        return { operation: res.data.name, status: res.data.status };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firewall_delete_rule",
    description: "Delete a firewall rule",
    input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.firewalls.delete({ project: p, firewall: params.name });
        return { operation: res.data.name, status: res.data.status };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Routes ───────────────────────────────────────────────
  {
    name: "vpc_list_routes",
    description: "List VPC routes in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.routes.list({ project: p });
        return { routes: (res.data.items || []).map(r => ({ name: r.name, network: r.network, destRange: r.destRange, nextHopGateway: r.nextHopGateway, nextHopIp: r.nextHopIp, priority: r.priority })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Load Balancing ────────────────────────────────────────
  {
    name: "lb_list_backend_services",
    description: "List Cloud Load Balancing backend services",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.backendServices.list({ project: p });
        return { backends: (res.data.items || []).map(b => ({ name: b.name, protocol: b.protocol, loadBalancingScheme: b.loadBalancingScheme, healthChecks: b.healthChecks })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "lb_list_forwarding_rules",
    description: "List forwarding rules (load balancer front-ends)",
    input_schema: { type: "object", properties: { region: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        if (params.region) {
          const res = await compute.forwardingRules.list({ project: p, region: params.region });
          return { rules: (res.data.items || []).map(r => ({ name: r.name, IPAddress: r.IPAddress, IPProtocol: r.IPProtocol, portRange: r.portRange, target: r.target })) };
        }
        const res = await compute.globalForwardingRules.list({ project: p });
        return { rules: (res.data.items || []).map(r => ({ name: r.name, IPAddress: r.IPAddress, IPProtocol: r.IPProtocol, portRange: r.portRange, target: r.target })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "lb_list_url_maps",
    description: "List URL maps (routing rules for HTTP(S) load balancers)",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.urlMaps.list({ project: p });
        return { urlMaps: (res.data.items || []).map(u => ({ name: u.name, defaultService: u.defaultService, hostRules: u.hostRules?.length || 0 })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "lb_list_health_checks",
    description: "List health checks used by load balancers",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.healthChecks.list({ project: p });
        return { healthChecks: (res.data.items || []).map(h => ({ name: h.name, type: h.type, checkIntervalSec: h.checkIntervalSec, timeoutSec: h.timeoutSec })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Armor ───────────────────────────────────────────
  {
    name: "armor_list_policies",
    description: "List Cloud Armor security policies",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.securityPolicies.list({ project: p });
        return { policies: (res.data.items || []).map(sp => ({ name: sp.name, description: sp.description, rules: sp.rules?.length || 0, type: sp.type })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "armor_get_policy",
    description: "Get details of a Cloud Armor security policy including its rules",
    input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.securityPolicies.get({ project: p, securityPolicy: params.name });
        return { policy: { name: res.data.name, description: res.data.description, rules: res.data.rules } };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud NAT ────────────────────────────────────────────
  {
    name: "nat_list_gateways",
    description: "List Cloud NAT gateways in a region",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.routers.list({ project: p, region: params.region });
        const routers = (res.data.items || []).filter(r => r.nats && r.nats.length > 0);
        return { natGateways: routers.map(r => ({ router: r.name, nats: r.nats.map(n => ({ name: n.name, natIpAllocateOption: n.natIpAllocateOption, sourceSubnetworkIpRangesToNat: n.sourceSubnetworkIpRangesToNat })) })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Router ─────────────────────────────────────────
  {
    name: "router_list",
    description: "List Cloud Routers in a region",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.routers.list({ project: p, region: params.region });
        return { routers: (res.data.items || []).map(r => ({ name: r.name, network: r.network, bgp: r.bgp, interfaces: r.interfaces })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── VPN ──────────────────────────────────────────────────
  {
    name: "vpn_list_gateways",
    description: "List VPN gateways in the project",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.vpnGateways.list({ project: p, region: params.region });
        return { gateways: (res.data.items || []).map(g => ({ name: g.name, network: g.network, vpnInterfaces: g.vpnInterfaces })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vpn_list_tunnels",
    description: "List VPN tunnels",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.vpnTunnels.list({ project: p, region: params.region });
        return { tunnels: (res.data.items || []).map(t => ({ name: t.name, status: t.status, peerIp: t.peerIp, router: t.router, detailedStatus: t.detailedStatus })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Addresses ────────────────────────────────────────────
  {
    name: "vpc_list_addresses",
    description: "List external/internal IP addresses reserved in the project",
    input_schema: { type: "object", properties: { region: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        if (params.region) {
          const res = await compute.addresses.list({ project: p, region: params.region });
          return { addresses: (res.data.items || []).map(a => ({ name: a.name, address: a.address, addressType: a.addressType, status: a.status })) };
        }
        const res = await compute.globalAddresses.list({ project: p });
        return { addresses: (res.data.items || []).map(a => ({ name: a.name, address: a.address, addressType: a.addressType, status: a.status })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Target HTTP/HTTPS Proxies ─────────────────────────────
  {
    name: "lb_list_target_proxies",
    description: "List HTTP and HTTPS target proxies for load balancers",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const [http, https] = await Promise.all([
          compute.targetHttpProxies.list({ project: p }),
          compute.targetHttpsProxies.list({ project: p })
        ]);
        return {
          httpProxies: (http.data.items || []).map(x => ({ name: x.name, urlMap: x.urlMap })),
          httpsProxies: (https.data.items || []).map(x => ({ name: x.name, urlMap: x.urlMap, sslCertificates: x.sslCertificates }))
        };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Snapshots ────────────────────────────────────────────
  {
    name: "compute_list_snapshots",
    description: "List Compute Engine disk snapshots",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.snapshots.list({ project: p });
        return { snapshots: (res.data.items || []).map(s => ({ name: s.name, diskSizeGb: s.diskSizeGb, status: s.status, storageBytes: s.storageBytes, creationTimestamp: s.creationTimestamp, sourceDisk: s.sourceDisk })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "compute_create_snapshot",
    description: "Create a snapshot of a Compute Engine disk",
    input_schema: { type: "object", properties: { diskName: { type: "string" }, zone: { type: "string" }, snapshotName: { type: "string" } }, required: ["diskName", "zone", "snapshotName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.disks.createSnapshot({ project: p, zone: params.zone, disk: params.diskName, requestBody: { name: params.snapshotName } });
        return { operation: res.data.name, status: res.data.status };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Disks ────────────────────────────────────────────────
  {
    name: "compute_list_disks",
    description: "List Compute Engine disks",
    input_schema: { type: "object", properties: { zone: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        if (params.zone) {
          const res = await compute.disks.list({ project: p, zone: params.zone });
          return { disks: (res.data.items || []).map(d => ({ name: d.name, sizeGb: d.sizeGb, status: d.status, type: d.type, zone: d.zone })) };
        }
        const res = await compute.disks.aggregatedList({ project: p });
        const all = [];
        for (const [, data] of Object.entries(res.data.items || {})) {
          (data.disks || []).forEach(d => all.push({ name: d.name, sizeGb: d.sizeGb, status: d.status, zone: d.zone }));
        }
        return { disks: all };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Machine Images ───────────────────────────────────────
  {
    name: "compute_list_images",
    description: "List Compute Engine images in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.images.list({ project: p });
        return { images: (res.data.items || []).map(i => ({ name: i.name, status: i.status, diskSizeGb: i.diskSizeGb, family: i.family, archiveSizeBytes: i.archiveSizeBytes, creationTimestamp: i.creationTimestamp })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Instance Templates ───────────────────────────────────
  {
    name: "compute_list_instance_templates",
    description: "List Compute Engine instance templates",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.instanceTemplates.list({ project: p });
        return { templates: (res.data.items || []).map(t => ({ name: t.name, creationTimestamp: t.creationTimestamp, machineType: t.properties?.machineType })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Network Peering ──────────────────────────────────────
  {
    name: "vpc_list_peerings",
    description: "List VPC network peerings",
    input_schema: { type: "object", properties: { networkName: { type: "string" } }, required: ["networkName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.networks.get({ project: p, network: params.networkName });
        return { peerings: (res.data.peerings || []).map(peer => ({ name: peer.name, network: peer.network, state: peer.state, stateDetails: peer.stateDetails })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── SSL Certificates ─────────────────────────────────────
  {
    name: "lb_list_ssl_certs",
    description: "List SSL certificates (managed and self-managed) for load balancers",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.sslCertificates.list({ project: p });
        return { certificates: (res.data.items || []).map(c => ({ name: c.name, type: c.type, managed: c.managed ? { domains: c.managed.domains, status: c.managed.status } : null, expireTime: c.expireTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { NETWORK_TOOL_DEFS };
