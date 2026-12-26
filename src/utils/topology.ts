import type {
  Customer,
  MikrotikRouter,
  NetworkTopology,
  OltDevice,
  OltOntRecord,
  TopologyEdge,
  TopologyNode,
  TopologyNodeType,
} from '../types/billing';
import { formatMbps, resolveOfflineReasonLabel } from './billing';

export const SPLITTER_PORT_OPTIONS = [2, 3, 4, 6, 8, 16] as const;

export const TOPOLOGY_NODE_META: Record<
  TopologyNodeType,
  {
    label: string;
    shortLabel: string;
    defaultLabel: string;
    description: string;
    layerHint: number;
  }
> = {
  isp: {
    label: 'ISP / Uplink',
    shortLabel: 'ISP',
    defaultLabel: 'ISP Uplink',
    description: 'Sumber bandwidth utama, metro/upstream, beserta info redaman uplink.',
    layerHint: 0,
  },
  mikrotik: {
    label: 'MikroTik Router',
    shortLabel: 'MikroTik',
    defaultLabel: 'MikroTik Core',
    description: 'Router PPPoE / gateway yang terhubung ke modul MikroTik.',
    layerHint: 1,
  },
  olt: {
    label: 'OLT (EPON/GPON)',
    shortLabel: 'OLT',
    defaultLabel: 'OLT Utama',
    description: 'Perangkat OLT pusat dengan pembacaan port PON & redaman ONT.',
    layerHint: 2,
  },
  htb: {
    label: 'HTB / Media Converter',
    shortLabel: 'HTB',
    defaultLabel: 'HTB Distribusi',
    description: 'Media converter / transceiver FO ke jalur pembagi atau pelanggan.',
    layerHint: 2,
  },
  joint_box: {
    label: 'Joint Box / Closure',
    shortLabel: 'Joint Box',
    defaultLabel: 'Joint Box-01',
    description: 'Kotak sambungan fiber optik / closure jalur distribusi.',
    layerHint: 2,
  },
  splitter: {
    label: 'Splitter / Pembagi',
    shortLabel: 'Splitter',
    defaultLabel: 'Splitter 1:4',
    description: 'Passive splitter / pembagi cabang 2, 3, 4, 6, 8, atau 16 port.',
    layerHint: 3,
  },
  odp: {
    label: 'ODP (Optical Distribution)',
    shortLabel: 'ODP',
    defaultLabel: 'ODP-01',
    description: 'Kotak distribusi optik menuju ONT pelanggan.',
    layerHint: 3,
  },
  ont: {
    label: 'ONT / Pelanggan',
    shortLabel: 'ONT',
    defaultLabel: 'ONT Pelanggan',
    description: 'Modem ONT / titik akhir pelanggan dengan status live & RX dBm.',
    layerHint: 4,
  },
};

export function getTopologyNodeMeta(type?: string | null) {
  if (type && Object.prototype.hasOwnProperty.call(TOPOLOGY_NODE_META, type)) {
    return TOPOLOGY_NODE_META[type as TopologyNodeType];
  }
  return TOPOLOGY_NODE_META.ont;
}

export type TopologyHealth = 'online' | 'warning' | 'offline' | 'los' | 'isolir';

export interface ResolvedTopologyNode {
  node: TopologyNode;
  health: TopologyHealth;
  isActiveFlow: boolean;
  statusLabel: string;
  rxPowerDbm?: number | null;
  txPowerDbm?: number | null;
  distanceMeters?: number | null;
  trafficText?: string;
  metricText?: string;
  offlineSinceAt?: string;
  offlineReasonLabel?: string;
  matchedRouter?: MikrotikRouter;
  matchedOlt?: OltDevice;
  matchedOnt?: OltOntRecord;
  matchedCustomer?: Customer;
  upstreamFault?: boolean;
  childStats?: {
    total: number;
    online: number;
    fault: number;
  };
}

export interface ResolvedTopologyEdge {
  edge: TopologyEdge;
  isActiveFlow: boolean;
  health: 'online' | 'warning' | 'fault';
  faultReason?: string;
}

export interface ResolvedTopologyGraph {
  nodeStates: Record<string, ResolvedTopologyNode>;
  edgeStates: Record<string, ResolvedTopologyEdge>;
  summary: {
    totalNodes: number;
    onlineCount: number;
    warningCount: number;
    faultCount: number;
    activeLinks: number;
    downLinks: number;
  };
}

function norm(val?: string | null): string {
  return String(val || '').trim().toLowerCase();
}

export function findMatchingOntRecordForNode(
  node: TopologyNode,
  oltDevices: OltDevice[],
  customer?: Customer
): { olt?: OltDevice; ont?: OltOntRecord } {
  const orderedOlts = node.linkedOltId
    ? [
        ...oltDevices.filter((o) => o.id === node.linkedOltId),
        ...oltDevices.filter((o) => o.id !== node.linkedOltId),
      ]
    : oltDevices;

  if (node.linkedOntId) {
    const targetId = norm(node.linkedOntId);
    for (const olt of orderedOlts) {
      const hit = (olt.ontList || []).find(
        (ont) => norm(ont.id) === targetId || norm(ont.sn) === targetId
      );
      if (hit) return { olt, ont: hit };
    }
  }

  const candidatePppoe = norm(customer?.pppoeUsername || node.pppoeUsername);
  const candidateCustName = norm(customer?.name);
  const candidateLabel = norm(node.label);

  if (candidatePppoe) {
    for (const olt of orderedOlts) {
      const hit = (olt.ontList || []).find(
        (ont) => ont.pppoeUsername && norm(ont.pppoeUsername) === candidatePppoe
      );
      if (hit) return { olt, ont: hit };
    }
  }

  if (candidateCustName) {
    for (const olt of orderedOlts) {
      const hit = (olt.ontList || []).find(
        (ont) =>
          (ont.customerName && norm(ont.customerName) === candidateCustName) ||
          (ont.pppoeUsername && norm(ont.pppoeUsername) === candidateCustName)
      );
      if (hit) return { olt, ont: hit };
    }
  }

  if (candidateLabel) {
    for (const olt of orderedOlts) {
      const hit = (olt.ontList || []).find(
        (ont) =>
          (ont.pppoeUsername && norm(ont.pppoeUsername) === candidateLabel) ||
          (ont.customerName && norm(ont.customerName) === candidateLabel) ||
          (ont.sn && norm(ont.sn) === candidateLabel)
      );
      if (hit) return { olt, ont: hit };
    }
  }

  return {};
}

function findMatchingCustomerForNode(
  node: TopologyNode,
  customers: Customer[],
  matchedOnt?: OltOntRecord
): Customer | undefined {
  if (node.linkedCustomerId) {
    const direct = customers.find(
      (c) => c.id === node.linkedCustomerId || c.supabaseId === node.linkedCustomerId
    );
    if (direct) return direct;
  }

  const nodePppoe = norm(node.pppoeUsername);
  if (nodePppoe) {
    const hit = customers.find((c) => norm(c.pppoeUsername) === nodePppoe);
    if (hit) return hit;
  }

  const nodeIp = norm(node.ipAddress);
  if (nodeIp) {
    const hit = customers.find(
      (c) => norm(c.lastIpAddress) === nodeIp || norm(c.remoteAddress) === nodeIp
    );
    if (hit) return hit;
  }

  const ontPppoe = norm(matchedOnt?.pppoeUsername);
  if (ontPppoe) {
    const hit = customers.find((c) => norm(c.pppoeUsername) === ontPppoe);
    if (hit) return hit;
  }

  const ontName = norm(matchedOnt?.customerName);
  if (ontName) {
    const hit = customers.find((c) => norm(c.name) === ontName || norm(c.pppoeUsername) === ontName);
    if (hit) return hit;
  }

  const labelNorm = norm(node.label);
  if (labelNorm) {
    return customers.find(
      (c) => norm(c.pppoeUsername) === labelNorm || norm(c.name) === labelNorm
    );
  }
  return undefined;
}

function findPonPortStatus(
  olt: OltDevice | undefined,
  ponPort?: string
): { status: 'Aktif' | 'Down'; txPowerDbm?: number | null; onlineOntCount?: number; totalOntCount?: number } | undefined {
  if (!olt || !ponPort || !Array.isArray(olt.ponPorts)) return undefined;
  const target = norm(ponPort);
  const found = olt.ponPorts.find((p) => norm(p.portName) === target);
  return found;
}

export function resolveTopologyGraph(
  topology: NetworkTopology,
  live: {
    routers: MikrotikRouter[];
    oltDevices: OltDevice[];
    customers: Customer[];
  }
): ResolvedTopologyGraph {
  const routers = Array.isArray(live?.routers) ? live.routers : [];
  const oltDevices = Array.isArray(live?.oltDevices) ? live.oltDevices : [];
  const customers = Array.isArray(live?.customers) ? live.customers : [];
  const safeNodes = Array.isArray(topology?.nodes) ? topology.nodes : [];
  const safeEdges = Array.isArray(topology?.edges) ? topology.edges : [];
  const nodeStates: Record<string, ResolvedTopologyNode> = {};
  const edgeStates: Record<string, ResolvedTopologyEdge> = {};

  const incomingEdgesByTarget = new Map<string, TopologyEdge[]>();
  const outgoingEdgesBySource = new Map<string, TopologyEdge[]>();
  for (const edge of safeEdges) {
    if (!edge || !edge.sourceId || !edge.targetId) continue;
    const inList = incomingEdgesByTarget.get(edge.targetId) || [];
    inList.push(edge);
    incomingEdgesByTarget.set(edge.targetId, inList);

    const outList = outgoingEdgesBySource.get(edge.sourceId) || [];
    outList.push(edge);
    outgoingEdgesBySource.set(edge.sourceId, outList);
  }

  const isHealthActive = (h: TopologyHealth): boolean => h === 'online' || h === 'warning';

  // Pass 1: Intrinsic node resolution from live MikroTik, OLT, ONT, and Customer state
  for (const node of safeNodes) {
    if (!node || !node.id) continue;
    const manual = node.manualStatus || 'auto';

    if (node.type === 'isp') {
      const linkedRouter = node.linkedRouterId
        ? routers.find((r) => r.id === node.linkedRouterId)
        : routers[0];
      const childRouterEdges = outgoingEdgesBySource.get(node.id) || [];
      const firstChildRouterNode = childRouterEdges
        .map((e) => safeNodes.find((n) => n.id === e.targetId && n.type === 'mikrotik'))
        .find(Boolean);
      const effectiveRouter =
        linkedRouter ||
        (firstChildRouterNode?.linkedRouterId
          ? routers.find((r) => r.id === firstChildRouterNode.linkedRouterId)
          : undefined) ||
        routers[0];

      const ispIface =
        effectiveRouter?.ispInterfaceName && Array.isArray(effectiveRouter.interfaces)
          ? effectiveRouter.interfaces.find(
              (iface) => norm(iface.name) === norm(effectiveRouter.ispInterfaceName)
            )
          : undefined;

      let health: TopologyHealth = 'online';
      let statusLabel = 'Uplink Aktif';
      let offlineReasonLabel: string | undefined;

      if (manual === 'offline' || manual === 'los') {
        health = manual;
        statusLabel = manual === 'los' ? 'Uplink LOS' : 'Uplink Offline';
        offlineReasonLabel = statusLabel;
      } else if (ispIface && (ispIface.disabled || !ispIface.running)) {
        health = 'offline';
        statusLabel = 'Uplink Down';
        offlineReasonLabel = `Interface ${ispIface.name} tidak aktif`;
      } else if (effectiveRouter?.lastSyncStatus === 'error' && !node.linkedRouterId) {
        // Keep ISP online unless specifically linked router interface is down or manual offline
        health = 'online';
        statusLabel = 'Uplink Siaga';
      }

      const trafficText =
        effectiveRouter &&
        (typeof effectiveRouter.ispDownloadMbps === 'number' ||
          typeof effectiveRouter.ispUploadMbps === 'number')
          ? `↓ ${formatMbps(effectiveRouter.ispDownloadMbps)} · ↑ ${formatMbps(
              effectiveRouter.ispUploadMbps
            )}`
          : node.uplinkInfo || undefined;

      nodeStates[node.id] = {
        node,
        health,
        isActiveFlow: isHealthActive(health),
        statusLabel,
        rxPowerDbm: node.attenuationDbm ?? null,
        trafficText,
        metricText:
          typeof node.attenuationDbm === 'number'
            ? `${node.attenuationDbm.toFixed(2)} dBm`
            : effectiveRouter?.ispInterfaceName || undefined,
        offlineReasonLabel,
        matchedRouter: effectiveRouter,
      };
      continue;
    }

    if (node.type === 'mikrotik') {
      const router = node.linkedRouterId
        ? routers.find((r) => r.id === node.linkedRouterId)
        : routers.find((r) => norm(r.name) === norm(node.label)) ||
          (routers.length === 1 ? routers[0] : undefined);

      let health: TopologyHealth = 'online';
      let statusLabel = router ? 'Siap Sync' : 'Online';
      let offlineReasonLabel: string | undefined;

      if (manual === 'offline' || manual === 'los') {
        health = manual;
        statusLabel = manual === 'los' ? 'Link LOS' : 'Router Offline';
        offlineReasonLabel = statusLabel;
      } else if (router) {
        if (router.lastSyncStatus === 'error') {
          health = 'offline';
          statusLabel = 'MikroTik Down';
          offlineReasonLabel = router.lastSyncError || 'Tidak dapat terhubung ke MikroTik';
        } else if (router.lastSyncStatus === 'connected') {
          health = 'online';
          statusLabel = 'Terhubung';
        } else {
          health = 'online';
          statusLabel = 'Standby';
        }
      }

      const activeSess = router?.activeCount ?? router?.onlineCount;
      const totalSess = router?.totalSecrets;
      const metricText =
        router && typeof totalSess === 'number'
          ? `${activeSess ?? 0}/${totalSess} PPPoE`
          : router?.host || undefined;
      const trafficText =
        router &&
        (typeof router.ispDownloadMbps === 'number' || typeof router.ispUploadMbps === 'number')
          ? `↓ ${formatMbps(router.ispDownloadMbps)} · ↑ ${formatMbps(router.ispUploadMbps)}`
          : undefined;

      nodeStates[node.id] = {
        node,
        health,
        isActiveFlow: isHealthActive(health),
        statusLabel,
        rxPowerDbm: node.attenuationDbm ?? null,
        metricText,
        trafficText,
        offlineReasonLabel,
        matchedRouter: router,
      };
      continue;
    }

    if (node.type === 'olt') {
      const olt = node.linkedOltId
        ? oltDevices.find((o) => o.id === node.linkedOltId)
        : oltDevices.find((o) => norm(o.name) === norm(node.label)) ||
          (oltDevices.length === 1 ? oltDevices[0] : undefined);

      let health: TopologyHealth = 'online';
      let statusLabel = olt ? 'Standby' : 'Aktif';
      let offlineReasonLabel: string | undefined;

      if (manual === 'offline' || manual === 'los') {
        health = manual;
        statusLabel = manual === 'los' ? 'OLT LOS' : 'OLT Offline';
        offlineReasonLabel = statusLabel;
      } else if (olt) {
        if (olt.lastSyncStatus === 'error') {
          health = 'offline';
          statusLabel = 'OLT Down';
          offlineReasonLabel = olt.lastSyncError || 'Koneksi OLT gagal';
        } else if (olt.lastSyncStatus === 'connected') {
          const ponPorts = olt.ponPorts || [];
          const hasAllPonDown = ponPorts.length > 0 && ponPorts.every((p) => p.status === 'Down');
          if (hasAllPonDown) {
            health = 'los';
            statusLabel = 'Semua PON Down';
            offlineReasonLabel = 'Seluruh port PON tidak aktif';
          } else {
            health = 'online';
            statusLabel = 'OLT Online';
          }
        }
      }

      const onts = olt?.ontList || [];
      const activeOnts = onts.filter((o) => o.status === 'Aktif').length;
      const avgTx = (olt?.ponPorts || []).find((p) => typeof p.txPowerDbm === 'number')?.txPowerDbm;

      nodeStates[node.id] = {
        node,
        health,
        isActiveFlow: isHealthActive(health),
        statusLabel,
        txPowerDbm: avgTx ?? null,
        rxPowerDbm: node.attenuationDbm ?? null,
        metricText:
          onts.length > 0
            ? `${activeOnts}/${onts.length} ONT`
            : olt?.ponPorts?.length
            ? `${olt.ponPorts.length} Port PON`
            : undefined,
        trafficText:
          typeof olt?.temperatureC === 'number' ? `Suhu ${olt.temperatureC}°C` : undefined,
        offlineReasonLabel,
        matchedOlt: olt,
      };
      continue;
    }

    if (node.type === 'htb' || node.type === 'joint_box' || node.type === 'splitter') {
      let health: TopologyHealth = 'online';
      let statusLabel =
        node.type === 'splitter'
          ? 'Splitter Aktif'
          : node.type === 'joint_box'
          ? 'Joint Box Aktif'
          : 'HTB Aktif';
      let offlineReasonLabel: string | undefined;

      if (manual === 'offline' || manual === 'los') {
        health = manual;
        statusLabel = manual === 'los' ? 'Jalur LOS' : `${getTopologyNodeMeta(node.type).shortLabel} Mati`;
        offlineReasonLabel = statusLabel;
      }

      const outCount = (outgoingEdgesBySource.get(node.id) || []).length;
      const totalPorts = node.splitterPorts || (node.type === 'splitter' ? 4 : undefined);

      nodeStates[node.id] = {
        node,
        health,
        isActiveFlow: isHealthActive(health),
        statusLabel,
        rxPowerDbm: node.attenuationDbm ?? null,
        metricText: totalPorts ? `${outCount}/${totalPorts} Cabang` : outCount ? `${outCount} Jalur` : undefined,
        offlineReasonLabel,
      };
      continue;
    }

    if (node.type === 'odp') {
      const linkedOlt = node.linkedOltId
        ? oltDevices.find((o) => o.id === node.linkedOltId)
        : undefined;
      const ponInfo = findPonPortStatus(linkedOlt, node.ponPort);

      let health: TopologyHealth = 'online';
      let statusLabel = 'ODP Aktif';
      let offlineReasonLabel: string | undefined;

      if (manual === 'offline' || manual === 'los') {
        health = manual;
        statusLabel = manual === 'los' ? 'ODP LOS' : 'ODP Offline';
        offlineReasonLabel = statusLabel;
      } else if (linkedOlt?.lastSyncStatus === 'error') {
        health = 'offline';
        statusLabel = 'OLT Down';
        offlineReasonLabel = `OLT ${linkedOlt.name} offline`;
      } else if (ponInfo && ponInfo.status === 'Down') {
        health = 'los';
        statusLabel = `PON ${node.ponPort || ''} Down`.trim();
        offlineReasonLabel = `Port ${node.ponPort || 'PON'} pada OLT Down`;
      }

      const outCount = (outgoingEdgesBySource.get(node.id) || []).length;
      const totalPorts = node.splitterPorts;

      nodeStates[node.id] = {
        node,
        health,
        isActiveFlow: isHealthActive(health),
        statusLabel,
        rxPowerDbm: node.attenuationDbm ?? null,
        txPowerDbm: ponInfo?.txPowerDbm ?? null,
        metricText: totalPorts ? `${outCount}/${totalPorts} Port` : outCount ? `${outCount} ONT` : node.ponPort,
        offlineReasonLabel,
        matchedOlt: linkedOlt,
      };
      continue;
    }

    // node.type === 'ont' (ONT / Pelanggan)
    const preCustomer = node.linkedCustomerId
      ? customers.find((c) => c.id === node.linkedCustomerId || c.supabaseId === node.linkedCustomerId)
      : undefined;
    const { olt: matchedOlt, ont: matchedOnt } = findMatchingOntRecordForNode(
      node,
      oltDevices,
      preCustomer
    );
    const customer = preCustomer || findMatchingCustomerForNode(node, customers, matchedOnt);

    const rxDbm =
      typeof matchedOnt?.rxPowerDbm === 'number' && !Number.isNaN(matchedOnt.rxPowerDbm)
        ? matchedOnt.rxPowerDbm
        : node.attenuationDbm ?? null;

    let health: TopologyHealth = 'online';
    let statusLabel = 'Online';
    let offlineReasonLabel: string | undefined;
    let offlineSinceAt: string | undefined = matchedOnt?.offlineSinceAt || customer?.offlineSinceAt;

    if (manual === 'los' || manual === 'offline') {
      health = manual;
      statusLabel = manual === 'los' ? 'LOS' : 'Offline';
      offlineReasonLabel = statusLabel;
    } else if (matchedOnt && matchedOnt.status === 'Tidak Aktif') {
      const resolved = resolveOfflineReasonLabel({
        reason: matchedOnt.inactiveReason || customer?.offlineReason,
        rawReason: matchedOnt.rawInactiveReason,
        ontStatus: 'Tidak Aktif',
        rxPowerDbm: rxDbm,
      });
      health = resolved.category === 'los' ? 'los' : 'offline';
      statusLabel =
        resolved.category === 'los'
          ? 'LOS / Putus'
          : resolved.category === 'power'
          ? 'Mati Listrik'
          : 'ONT Offline';
      offlineReasonLabel = resolved.label;
    } else if (customer?.mikrotikStatus === 'Isolir') {
      health = 'isolir';
      statusLabel = 'Terisolir';
      offlineReasonLabel = 'Pelanggan sedang diisolir';
    } else if (customer?.mikrotikStatus === 'Non Aktif') {
      const resolved = resolveOfflineReasonLabel({
        reason: customer.offlineReason,
        ontStatus: matchedOnt?.status,
        rxPowerDbm: rxDbm,
      });
      health = resolved.category === 'los' ? 'los' : 'offline';
      statusLabel =
        resolved.category === 'los'
          ? 'LOS / Drop'
          : resolved.category === 'power'
          ? 'Mati Listrik'
          : resolved.category === 'pppoe'
          ? 'PPPoE Putus'
          : 'Offline';
      offlineReasonLabel = resolved.label;
    } else if (typeof rxDbm === 'number' && !Number.isNaN(rxDbm)) {
      if (rxDbm < -27.99) {
        health = 'warning';
        statusLabel = 'Redaman Kritis';
      } else if (rxDbm < -25) {
        health = 'warning';
        statusLabel = 'Redaman Tinggi';
      } else {
        health = 'online';
        statusLabel = 'Online';
      }
      offlineSinceAt = undefined;
    } else {
      offlineSinceAt = undefined;
    }

    const trafficText =
      customer &&
      (typeof customer.usageDownloadMbps === 'number' || typeof customer.usageUploadMbps === 'number')
        ? `↓ ${formatMbps(customer.usageDownloadMbps)} · ↑ ${formatMbps(
            customer.usageUploadMbps
          )}`
        : undefined;

    nodeStates[node.id] = {
      node,
      health,
      isActiveFlow: health === 'online' || health === 'warning',
      statusLabel,
      rxPowerDbm: rxDbm,
      txPowerDbm: matchedOnt?.txPowerDbm ?? null,
      distanceMeters: matchedOnt?.distanceMeters ?? null,
      trafficText,
      metricText:
        typeof rxDbm === 'number' && !Number.isNaN(rxDbm)
          ? `${rxDbm.toFixed(2)} dBm`
          : customer?.lastIpAddress || node.ipAddress || matchedOnt?.sn || undefined,
      offlineSinceAt,
      offlineReasonLabel,
      matchedOlt,
      matchedOnt,
      matchedCustomer: customer,
    };
  }

  // Pass 2: Cascade upstream faults downstream (multi-hop BFS convergence)
  const maxPasses = Math.max(2, safeNodes.length + 1);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const node of safeNodes) {
      const current = nodeStates[node.id];
      const incoming = incomingEdgesByTarget.get(node.id) || [];
      if (!current || incoming.length === 0) continue;

      // Also check if OLT -> ODP has a down PON port
      const hasHealthyIncoming = incoming.some((edge) => {
        const srcState = nodeStates[edge.sourceId];
        if (!srcState || !srcState.isActiveFlow) return false;
        if (srcState.node.type === 'olt' && (node.type === 'odp' || node.ponPort)) {
          const ponPortName = node.ponPort || edge.label;
          const ponInfo = findPonPortStatus(srcState.matchedOlt, ponPortName);
          if (ponInfo && ponInfo.status === 'Down') return false;
        }
        return true;
      });

      if (!hasHealthyIncoming && current.isActiveFlow) {
        const firstBadEdge = incoming[0];
        const badSource = nodeStates[firstBadEdge.sourceId];
        const upstreamLos = badSource?.health === 'los';
        nodeStates[node.id] = {
          ...current,
          health: upstreamLos ? 'los' : 'offline',
          isActiveFlow: false,
          upstreamFault: true,
          statusLabel: 'Uplink Putus',
          offlineReasonLabel: `Jalur dari ${badSource?.node.label || 'upstream'} terputus`,
        };
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Pass 3: Aggregate child ONT/Customer health on ODP, OLT, HTB, Splitter nodes
  for (const node of safeNodes) {
    const state = nodeStates[node.id];
    const outgoing = outgoingEdgesBySource.get(node.id) || [];
    if (!state || outgoing.length === 0) continue;

    let total = 0;
    let online = 0;
    let fault = 0;
    for (const edge of outgoing) {
      const child = nodeStates[edge.targetId];
      if (!child) continue;
      total += 1;
      if (child.isActiveFlow) online += 1;
      else fault += 1;
    }

    if (total > 0) {
      state.childStats = { total, online, fault };
      if (node.type === 'odp' && state.isActiveFlow) {
        if (online === 0 && fault === total) {
          const allLos = outgoing.every(
            (e) => nodeStates[e.targetId]?.health === 'los'
          );
          state.health = allLos ? 'los' : 'offline';
          state.isActiveFlow = false;
          state.statusLabel = allLos ? 'ODP LOS (Semua Putus)' : 'ODP Offline';
          state.offlineReasonLabel = `${fault}/${total} ONT di bawah ODP ini offline`;
        } else if (fault > 0) {
          state.statusLabel = `${online}/${total} Aktif · ${fault} Gangguan`;
        } else {
          state.statusLabel = `${online}/${total} ONT Aktif`;
        }
        state.metricText = node.splitterPorts
          ? `${online}/${node.splitterPorts} Port`
          : `${online}/${total} ONT`;
      }
    }
  }

  // Pass 4: Edge resolution (Green animated light ONLY when both ends carry live active signal)
  let activeLinks = 0;
  let downLinks = 0;
  for (const edge of safeEdges) {
    const src = nodeStates[edge.sourceId];
    const dst = nodeStates[edge.targetId];
    const ponDown = Boolean(
      src?.node.type === 'olt' &&
        (dst?.node.ponPort || edge.label) &&
        findPonPortStatus(src.matchedOlt, dst?.node.ponPort || edge.label)?.status === 'Down'
    );

    const active = Boolean(src?.isActiveFlow && dst?.isActiveFlow && !ponDown);
    const hasWarning =
      active && (src?.health === 'warning' || dst?.health === 'warning');

    if (active) activeLinks += 1;
    else downLinks += 1;

    edgeStates[edge.id] = {
      edge,
      isActiveFlow: active,
      health: !active ? 'fault' : hasWarning ? 'warning' : 'online',
      faultReason: !active
        ? ponDown
          ? 'Port PON Down'
          : !src?.isActiveFlow
          ? src?.statusLabel || 'Upstream Offline'
          : dst?.statusLabel || 'Perangkat Offline'
        : undefined,
    };
  }

  let onlineCount = 0;
  let warningCount = 0;
  let faultCount = 0;
  for (const st of Object.values(nodeStates)) {
    if (st.health === 'online') onlineCount += 1;
    else if (st.health === 'warning') warningCount += 1;
    else faultCount += 1;
  }

  return {
    nodeStates,
    edgeStates,
    summary: {
      totalNodes: safeNodes.length,
      onlineCount,
      warningCount,
      faultCount,
      activeLinks,
      downLinks,
    },
  };
}

export function autoLayoutTopology(
  topology: NetworkTopology,
  orientation: 'horizontal' | 'vertical' = topology?.orientation || 'horizontal'
): NetworkTopology {
  const safeNodes = Array.isArray(topology?.nodes) ? topology.nodes : [];
  const safeEdges = Array.isArray(topology?.edges) ? topology.edges : [];
  if (!safeNodes.length) {
    return { nodes: [], edges: [], orientation, updatedAt: topology?.updatedAt };
  }

  const nodeMap = new Map(safeNodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string[]>();

  for (const edge of safeEdges) {
    if (!nodeMap.has(edge.sourceId) || !nodeMap.has(edge.targetId)) continue;
    const ch = childrenMap.get(edge.sourceId) || [];
    if (!ch.includes(edge.targetId)) ch.push(edge.targetId);
    childrenMap.set(edge.sourceId, ch);

    const pr = parentMap.get(edge.targetId) || [];
    if (!pr.includes(edge.sourceId)) pr.push(edge.sourceId);
    parentMap.set(edge.targetId, pr);
  }

  // Determine roots (nodes with no parents) ordered by layerHint
  const roots = safeNodes
    .filter((n) => (parentMap.get(n.id) || []).length === 0)
    .sort((a, b) => {
      const la = getTopologyNodeMeta(a.type).layerHint;
      const lb = getTopologyNodeMeta(b.type).layerHint;
      if (la !== lb) return la - lb;
      return String(a.label || '').localeCompare(String(b.label || ''), 'id');
    });

  // Assign topological level via BFS (handling disconnected nodes via layerHint)
  const levelMap = new Map<string, number>();
  const queue: Array<{ id: string; level: number }> = [];
  for (const r of roots) {
    const startLvl = Math.min(getTopologyNodeMeta(r.type).layerHint, 1);
    levelMap.set(r.id, startLvl);
    queue.push({ id: r.id, level: startLvl });
  }

  let guard = 0;
  while (queue.length > 0 && guard < 2000) {
    guard++;
    const item = queue.shift()!;
    const children = childrenMap.get(item.id) || [];
    for (const cid of children) {
      const nextLvl = item.level + 1;
      const prev = levelMap.get(cid);
      if (prev === undefined || (nextLvl > prev && nextLvl <= 10)) {
        levelMap.set(cid, nextLvl);
        queue.push({ id: cid, level: nextLvl });
      }
    }
  }

  for (const n of safeNodes) {
    if (!levelMap.has(n.id)) {
      levelMap.set(n.id, getTopologyNodeMeta(n.type).layerHint);
    }
  }

  // Recursive subtree span layout for clean non-overlapping branches
  const NODE_SLOT_H = orientation === 'horizontal' ? 124 : 232;
  const LEVEL_GAP = orientation === 'horizontal' ? 270 : 175;
  const visitedTree = new Set<string>();
  const primaryChildren = new Map<string, string[]>();

  const assignTree = (id: string) => {
    visitedTree.add(id);
    const kids = (childrenMap.get(id) || []).filter((cid) => !visitedTree.has(cid));
    kids.forEach((cid) => visitedTree.add(cid));
    primaryChildren.set(id, kids);
    kids.forEach((cid) => assignTree(cid));
  };

  // Build spanning forest from roots, then remaining orphans
  const treeRoots: string[] = [];
  for (const r of roots) {
    if (!visitedTree.has(r.id)) {
      treeRoots.push(r.id);
      assignTree(r.id);
    }
  }
  for (const n of safeNodes) {
    if (!visitedTree.has(n.id)) {
      treeRoots.push(n.id);
      assignTree(n.id);
    }
  }

  const leafCountMemo = new Map<string, number>();
  const countLeaves = (id: string): number => {
    if (leafCountMemo.has(id)) return leafCountMemo.get(id)!;
    const kids = primaryChildren.get(id) || [];
    const count = kids.length === 0 ? 1 : kids.reduce((sum, k) => sum + countLeaves(k), 0);
    leafCountMemo.set(id, count);
    return count;
  };

  const posMap = new Map<string, { x: number; y: number }>();
  let cursor = 60;

  const placeSubtree = (id: string, startOffset: number) => {
    const kids = primaryChildren.get(id) || [];
    const lvl = levelMap.get(id) ?? 0;
    const span = countLeaves(id) * NODE_SLOT_H;

    if (kids.length === 0) {
      const center = startOffset + NODE_SLOT_H / 2;
      posMap.set(
        id,
        orientation === 'horizontal'
          ? { x: 60 + lvl * LEVEL_GAP, y: center }
          : { x: center, y: 60 + lvl * LEVEL_GAP }
      );
      return;
    }

    let childOffset = startOffset;
    const childCenters: number[] = [];
    for (const cid of kids) {
      const cSpan = countLeaves(cid) * NODE_SLOT_H;
      placeSubtree(cid, childOffset);
      const cp = posMap.get(cid);
      if (cp) {
        childCenters.push(orientation === 'horizontal' ? cp.y : cp.x);
      }
      childOffset += cSpan;
    }

    const avgCenter =
      childCenters.length > 0
        ? (childCenters[0] + childCenters[childCenters.length - 1]) / 2
        : startOffset + span / 2;

    posMap.set(
      id,
      orientation === 'horizontal'
        ? { x: 60 + lvl * LEVEL_GAP, y: avgCenter }
        : { x: avgCenter, y: 60 + lvl * LEVEL_GAP }
    );
  };

  for (const rootId of treeRoots) {
    const rootSpan = countLeaves(rootId) * NODE_SLOT_H;
    placeSubtree(rootId, cursor);
    cursor += rootSpan + 36;
  }

  return {
    ...topology,
    nodes: safeNodes.map((n) => {
      const pos = posMap.get(n.id);
      return pos ? { ...n, x: Math.round(pos.x), y: Math.round(pos.y) } : n;
    }),
    edges: safeEdges,
    orientation,
  };
}

export function buildStarterTopologyFromLiveData(params: {
  businessName?: string;
  routers: MikrotikRouter[];
  oltDevices: OltDevice[];
  customers: Customer[];
  orientation?: 'horizontal' | 'vertical';
}): NetworkTopology {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const ts = Date.now();
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${ts}-${seq++}`;

  const ispId = nextId('isp');
  const firstRouter = params.routers[0];
  nodes.push({
    id: ispId,
    type: 'isp',
    label: `ISP Uplink · ${params.businessName || 'Abrizam Billing'}`,
    subtitle: firstRouter?.ispInterfaceName
      ? `Interface ${firstRouter.ispInterfaceName}`
      : 'Metro / Fiber Uplink',
    x: 60,
    y: 120,
    linkedRouterId: firstRouter?.id,
    uplinkInfo: firstRouter?.ispInterfaceName ? `Port ${firstRouter.ispInterfaceName}` : undefined,
  });

  // MikroTik Routers
  const routerNodes: Array<{ router?: MikrotikRouter; nodeId: string }> = [];
  if (params.routers.length > 0) {
    for (const r of params.routers.slice(0, 6)) {
      const rNodeId = nextId('mk');
      nodes.push({
        id: rNodeId,
        type: 'mikrotik',
        label: r.name || 'MikroTik',
        subtitle: r.host ? `${r.host}:${r.port}` : undefined,
        x: 320,
        y: 120,
        linkedRouterId: r.id,
      });
      edges.push({
        id: nextId('edge'),
        sourceId: ispId,
        targetId: rNodeId,
        label: r.ispInterfaceName || 'Uplink',
      });
      routerNodes.push({ router: r, nodeId: rNodeId });
    }
  } else {
    const rNodeId = nextId('mk');
    nodes.push({
      id: rNodeId,
      type: 'mikrotik',
      label: 'MikroTik Core',
      subtitle: 'Router PPPoE',
      x: 320,
      y: 120,
    });
    edges.push({
      id: nextId('edge'),
      sourceId: ispId,
      targetId: rNodeId,
      label: 'Uplink',
    });
    routerNodes.push({ nodeId: rNodeId });
  }

  const matchedCustomerIds = new Set<string>();
  const primaryRouterNodeId = routerNodes[0].nodeId;

  // OLTs -> ODPs (by PON port) -> ONTs
  for (const olt of params.oltDevices.slice(0, 6)) {
    const parentRouterEntry =
      (olt.vpnRouterId && routerNodes.find((rn) => rn.router?.id === olt.vpnRouterId)) ||
      routerNodes[0];
    const oltNodeId = nextId('olt');
    nodes.push({
      id: oltNodeId,
      type: 'olt',
      label: olt.name || 'OLT',
      subtitle: `${olt.vendor.toUpperCase()} · ${olt.host}`,
      x: 580,
      y: 120,
      linkedOltId: olt.id,
    });
    edges.push({
      id: nextId('edge'),
      sourceId: parentRouterEntry.nodeId,
      targetId: oltNodeId,
      label: 'SFP / Uplink',
    });

    const onts = (olt.ontList || []).slice(0, 48);
    const ponNames = new Set<string>();
    for (const p of olt.ponPorts || []) {
      if (p.portName) ponNames.add(p.portName);
    }
    for (const ont of onts) {
      if (ont.ponPort) ponNames.add(ont.ponPort);
    }
    if (ponNames.size === 0) {
      ponNames.add('PON0/1');
    }

    const ponList = Array.from(ponNames).slice(0, 8);
    for (const ponName of ponList) {
      const ponOnts = onts.filter((o) => (o.ponPort || 'PON0/1') === ponName);
      // Skip empty PON ports if there are other populated PON ports
      if (onts.length > 0 && ponOnts.length === 0 && ponList.length > 1) continue;

      const odpId = nextId('odp');
      const ponPortInfo = findPonPortStatus(olt, ponName);
      nodes.push({
        id: odpId,
        type: 'odp',
        label: `ODP ${ponName}`,
        subtitle: olt.name,
        x: 840,
        y: 120,
        linkedOltId: olt.id,
        ponPort: ponName,
        splitterPorts: ponOnts.length <= 4 ? 4 : ponOnts.length <= 8 ? 8 : 16,
      });
      edges.push({
        id: nextId('edge'),
        sourceId: oltNodeId,
        targetId: odpId,
        label: ponName,
        attenuationDbm: ponPortInfo?.txPowerDbm ?? null,
      });

      ponOnts.slice(0, 12).forEach((ont, idx) => {
        const cust = params.customers.find(
          (c) =>
            (ont.pppoeUsername && norm(c.pppoeUsername) === norm(ont.pppoeUsername)) ||
            (ont.customerName && norm(c.name) === norm(ont.customerName))
        );
        if (cust) matchedCustomerIds.add(cust.id);
        const ontNodeId = nextId('ont');
        nodes.push({
          id: ontNodeId,
          type: 'ont',
          label: cust?.name || ont.customerName || ont.pppoeUsername || `ONT ${ont.sn}`,
          subtitle: ont.pppoeUsername || ont.sn,
          x: 1120,
          y: 120,
          linkedOltId: olt.id,
          linkedOntId: ont.id,
          linkedCustomerId: cust?.id,
          ponPort: ponName,
        });
        edges.push({
          id: nextId('edge'),
          sourceId: odpId,
          targetId: ontNodeId,
          sourcePort: idx + 1,
          label: `Port ${idx + 1}`,
        });
      });
    }
  }

  // Remaining unmapped customers -> HTB -> Splitter -> Pelanggan branch (max 12 for clarity)
  const remainingCustomers = params.customers
    .filter((c) => !matchedCustomerIds.has(c.id))
    .slice(0, 12);

  if (remainingCustomers.length > 0 || params.oltDevices.length === 0) {
    const htbId = nextId('htb');
    nodes.push({
      id: htbId,
      type: 'htb',
      label: 'HTB Distribusi',
      subtitle: 'Media Converter',
      x: 580,
      y: 360,
    });
    edges.push({
      id: nextId('edge'),
      sourceId: primaryRouterNodeId,
      targetId: htbId,
      label: 'FO Trunk',
    });

    const branchCount =
      remainingCustomers.length <= 2
        ? 2
        : remainingCustomers.length <= 3
        ? 3
        : remainingCustomers.length <= 4
        ? 4
        : remainingCustomers.length <= 6
        ? 6
        : 8;

    const splitterId = nextId('spl');
    nodes.push({
      id: splitterId,
      type: 'splitter',
      label: `Splitter 1:${branchCount}`,
      subtitle: 'Pembagi Jalur',
      x: 840,
      y: 360,
      splitterPorts: branchCount,
    });
    edges.push({
      id: nextId('edge'),
      sourceId: htbId,
      targetId: splitterId,
      label: `1:${branchCount}`,
    });

    remainingCustomers.forEach((cust, idx) => {
      const custNodeId = nextId('ont');
      nodes.push({
        id: custNodeId,
        type: 'ont',
        label: cust.name,
        subtitle: cust.pppoeUsername || cust.packageName,
        x: 1120,
        y: 360,
        linkedCustomerId: cust.id,
        linkedRouterId: cust.routerId,
      });
      edges.push({
        id: nextId('edge'),
        sourceId: splitterId,
        targetId: custNodeId,
        sourcePort: idx + 1,
        label: `Port ${idx + 1}`,
      });
    });
  }

  return autoLayoutTopology(
    {
      nodes,
      edges,
      orientation: params.orientation || 'horizontal',
      updatedAt: new Date().toISOString(),
    },
    params.orientation || 'horizontal'
  );
}

export function isValidGpsCoord(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function projectGpsToCanvas(
  lat: number,
  lng: number,
  nodes: TopologyNode[],
  fallbackAnchor: { x: number; y: number } = { x: 260, y: 200 }
): { x: number; y: number } {
  const gpsNodes = nodes.filter((n) => isValidGpsCoord(n.lat, n.lng));
  if (gpsNodes.length === 0) {
    return {
      x: Math.round(fallbackAnchor.x),
      y: Math.round(fallbackAnchor.y),
    };
  }

  // Anchor to centroid of existing GPS-tagged nodes
  let sumLat = 0;
  let sumLng = 0;
  let sumX = 0;
  let sumY = 0;
  for (const n of gpsNodes) {
    sumLat += n.lat!;
    sumLng += n.lng!;
    sumX += n.x;
    sumY += n.y;
  }
  const refLat = sumLat / gpsNodes.length;
  const refLng = sumLng / gpsNodes.length;
  const refX = sumX / gpsNodes.length;
  const refY = sumY / gpsNodes.length;

  const cosLat = Math.max(0.15, Math.cos((refLat * Math.PI) / 180));
  const dxMeters = (lng - refLng) * 111_320 * cosLat;
  const dyMeters = -(lat - refLat) * 110_540;

  // Map meters to canvas pixels (2.4 px per meter, clamped smoothly so faraway field fixes stay reachable)
  const scalePxPerMeter = 2.4;
  const rawDx = dxMeters * scalePxPerMeter;
  const rawDy = dyMeters * scalePxPerMeter;
  const clamp = (v: number, limit = 2200) => Math.max(-limit, Math.min(limit, v));

  return {
    x: Math.round(refX + clamp(rawDx)),
    y: Math.round(refY + clamp(rawDy)),
  };
}

export const DEFAULT_TOPOLOGY_MAP_CENTER = {
  lat: -6.917464,
  lng: 107.619123,
};

export function resolveGeoCoordinatesForTopology(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  anchorCenter?: { lat: number; lng: number } | null
): Map<string, { lat: number; lng: number; isFallback: boolean }> {
  const result = new Map<string, { lat: number; lng: number; isFallback: boolean }>();
  if (!Array.isArray(nodes) || nodes.length === 0) return result;

  const validGpsNodes = nodes.filter((n) => isValidGpsCoord(n.lat, n.lng));
  let baseLat = anchorCenter && isValidGpsCoord(anchorCenter.lat, anchorCenter.lng)
    ? anchorCenter.lat
    : DEFAULT_TOPOLOGY_MAP_CENTER.lat;
  let baseLng = anchorCenter && isValidGpsCoord(anchorCenter.lat, anchorCenter.lng)
    ? anchorCenter.lng
    : DEFAULT_TOPOLOGY_MAP_CENTER.lng;

  if (validGpsNodes.length > 0 && !(anchorCenter && isValidGpsCoord(anchorCenter.lat, anchorCenter.lng))) {
    baseLat = validGpsNodes.reduce((s, n) => s + Number(n.lat), 0) / validGpsNodes.length;
    baseLng = validGpsNodes.reduce((s, n) => s + Number(n.lng), 0) / validGpsNodes.length;
  } else if (validGpsNodes.length > 0) {
    // Still anchor missing nodes around centroid of existing GPS nodes if available
    baseLat = validGpsNodes.reduce((s, n) => s + Number(n.lat), 0) / validGpsNodes.length;
    baseLng = validGpsNodes.reduce((s, n) => s + Number(n.lng), 0) / validGpsNodes.length;
  }

  for (const n of validGpsNodes) {
    result.set(n.id, {
      lat: Number(n.lat),
      lng: Number(n.lng),
      isFallback: false,
    });
  }

  const missingNodes = nodes.filter((n) => !isValidGpsCoord(n.lat, n.lng));
  if (missingNodes.length === 0) return result;

  // Arrange missing nodes neatly around baseLat/baseLng preserving hierarchy from edges/x-y layout
  const laidOut = autoLayoutTopology(
    { nodes, edges, orientation: 'horizontal' },
    'horizontal'
  );
  const laidOutMap = new Map(laidOut.nodes.map((n) => [n.id, n]));

  let sumX = 0;
  let sumY = 0;
  for (const ln of laidOut.nodes) {
    sumX += ln.x;
    sumY += ln.y;
  }
  const avgX = sumX / Math.max(1, laidOut.nodes.length);
  const avgY = sumY / Math.max(1, laidOut.nodes.length);

  // Scale schematic px -> meters (approx 0.45 m per px => ~120m between tiers, ~55m between siblings)
  const cosLat = Math.max(0.15, Math.cos((baseLat * Math.PI) / 180));
  const metersPerPx = 0.42;

  missingNodes.forEach((n, idx) => {
    const ln = laidOutMap.get(n.id) || n;
    const dxMeters = (ln.x - avgX) * metersPerPx;
    const dyMeters = -(ln.y - avgY) * metersPerPx;
    const jitterAngle = (idx % 8) * (Math.PI / 4);
    const offsetLat = dyMeters / 110_540 + (Math.sin(jitterAngle) * 4) / 110_540;
    const offsetLng = dxMeters / (111_320 * cosLat) + (Math.cos(jitterAngle) * 4) / (111_320 * cosLat);

    result.set(n.id, {
      lat: Number((baseLat + offsetLat).toFixed(6)),
      lng: Number((baseLng + offsetLng).toFixed(6)),
      isFallback: true,
    });
  });

  return result;
}

export function findNearestSegmentInsertionIndex(
  points: Array<{ lat: number; lng: number }>,
  tap: { lat: number; lng: number }
): number {
  if (points.length <= 2) return 0;
  let bestIdx = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const vx = b.lng - a.lng;
    const vy = b.lat - a.lat;
    const wx = tap.lng - a.lng;
    const wy = tap.lat - a.lat;
    const lenSq = vx * vx + vy * vy;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
    const projLng = a.lng + t * vx;
    const projLat = a.lat + t * vy;
    const dSq = (tap.lng - projLng) ** 2 + (tap.lat - projLat) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

