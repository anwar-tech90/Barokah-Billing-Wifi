import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Copy,
  Edit2,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Plus,
  Router,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  ActivityCategory,
  Customer,
  MikrotikPppoeSecret,
  MikrotikRouter,
  RemoteOntDevice,
} from '../types/billing';
import { formatDateTimeIndo, sanitizeExternalHttpUrl } from '../utils/billing';

function normalizeOntSearchText(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

interface QuickAccessCandidate {
  key: string;
  name: string;
  host: string;
  customerId?: string;
  customerName?: string;
  customerAddress?: string;
  pppoeUsername?: string;
  routerId?: string;
  routerName?: string;
  source: 'MikroTik' | 'Pelanggan';
  statusLabel: string;
}

const ONT_BRANDS = [
  'ZTE F609 / F670L',
  'Huawei HG8245H5',
  'FiberHome AN5506',
  'TP-Link Archer / WR',
  'Tenda / Mercusys',
  'MikroTik WebFig',
  'Ruijie / Reyee',
  'Lainnya',
];

interface RemoteOntViewProps {
  authToken: string;
  remoteDevices: RemoteOntDevice[];
  customers: Customer[];
  routers: MikrotikRouter[];
  prefillTarget?: {
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  } | null;
  onClearPrefill?: () => void;
  onSaveDevice: (device: RemoteOntDevice, isEdit: boolean) => void;
  onDeleteDevice: (id: string) => void;
  onRecordActivity: (action: string, detail: string, category: ActivityCategory) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export function RemoteOntView({
  authToken,
  remoteDevices,
  customers,
  routers,
  prefillTarget,
  onClearPrefill,
  onSaveDevice,
  onDeleteDevice,
  onRecordActivity,
  onShowToast,
}: RemoteOntViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(Boolean(prefillTarget));
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState(prefillTarget?.name || '');
  const [customerId, setCustomerId] = useState(prefillTarget?.customerId || '');
  const [pppoeUsername, setPppoeUsername] = useState(prefillTarget?.pppoeUsername || '');
  const [host, setHost] = useState(prefillTarget?.host || '');
  const [protocol, setProtocol] = useState<'http' | 'https'>('http');
  const [port, setPort] = useState('80');
  const [brand, setBrand] = useState(ONT_BRANDS[0]);
  const [ontUsername, setOntUsername] = useState('admin');
  const [ontPassword, setOntPassword] = useState('');
  const [showOntPass, setShowOntPass] = useState(false);
  const [routerId, setRouterId] = useState(prefillTarget?.routerId || routers[0]?.id || '');
  const [wanForwardPort, setWanForwardPort] = useState('8801');
  const [notes, setNotes] = useState('');

  const [probingId, setProbingId] = useState<string | null>(null);
  const [forwardingId, setForwardingId] = useState<string | null>(null);
  const [revealedPassIds, setRevealedPassIds] = useState<Record<string, boolean>>({});
  const [cliPreviewDevice, setCliPreviewDevice] = useState<RemoteOntDevice | null>(null);

  // Modal quick-pick candidate search & dropdown state
  const [candidateSearchQuery, setCandidateSearchQuery] = useState('');
  const [candidateDropdownOpen, setCandidateDropdownOpen] = useState(false);
  const [selectedCandidateKey, setSelectedCandidateKey] = useState('');
  const candidatePickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!candidateDropdownOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        candidatePickerRef.current &&
        !candidatePickerRef.current.contains(e.target as Node)
      ) {
        setCandidateDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [candidateDropdownOpen]);

  // Sticky caches & sequence guards so periodic 5/10s syncs never flicker, drop to 0, or wipe data
  const stickyRouterSecretsRef = useRef<Record<string, MikrotikPppoeSecret[]>>({});
  const stickyCustomerIpsRef = useRef<Record<string, string>>({});
  const lastValidCandidatesRef = useRef<QuickAccessCandidate[]>([]);
  const stickyDeviceMapRef = useRef<Record<string, RemoteOntDevice>>({});
  const lastValidDevicesRef = useRef<RemoteOntDevice[]>([]);
  const explicitDeletedIdsRef = useRef<Set<string>>(new Set());
  const probeSeqMapRef = useRef<Record<string, number>>({});
  const forwardSeqMapRef = useRef<Record<string, number>>({});

  // Stabilize saved Remote ONT devices (preserve probe metadata & prevent transient empty flashes)
  const stableDevices = useMemo(() => {
    const incomingFiltered = remoteDevices.filter(
      (d) => !explicitDeletedIdsRef.current.has(d.id)
    );

    // Clean up tombstones once server/parent has confirmed deletion
    const incomingIdSet = new Set(remoteDevices.map((d) => d.id));
    for (const delId of Array.from(explicitDeletedIdsRef.current)) {
      if (!incomingIdSet.has(delId)) {
        explicitDeletedIdsRef.current.delete(delId);
        delete stickyDeviceMapRef.current[delId];
      }
    }

    if (incomingFiltered.length === 0 && lastValidDevicesRef.current.length > 0) {
      const remaining = lastValidDevicesRef.current.filter(
        (d) => !explicitDeletedIdsRef.current.has(d.id)
      );
      if (remaining.length > 0) {
        return remaining;
      }
    }

    const merged = incomingFiltered.map((dev) => {
      const prev = stickyDeviceMapRef.current[dev.id];
      if (!prev) {
        stickyDeviceMapRef.current[dev.id] = dev;
        return dev;
      }
      const prevTime = prev.lastCheckedAt || '';
      const nextTime = dev.lastCheckedAt || '';
      const usePrevProbe = Boolean(prevTime && (!nextTime || prevTime > nextTime));
      const stabilized: RemoteOntDevice = {
        ...dev,
        ontUsername: dev.ontUsername || prev.ontUsername,
        ontPassword: dev.ontPassword || prev.ontPassword,
        notes: dev.notes || prev.notes,
        lastCheckedAt: usePrevProbe ? prev.lastCheckedAt : dev.lastCheckedAt || prev.lastCheckedAt,
        lastReachable: usePrevProbe
          ? prev.lastReachable
          : dev.lastReachable ?? prev.lastReachable,
        lastLatencyMs: usePrevProbe
          ? prev.lastLatencyMs
          : dev.lastLatencyMs ?? prev.lastLatencyMs,
        lastHttpStatus: usePrevProbe
          ? prev.lastHttpStatus
          : dev.lastHttpStatus !== undefined
            ? dev.lastHttpStatus
            : prev.lastHttpStatus,
      };
      stickyDeviceMapRef.current[dev.id] = stabilized;
      return stabilized;
    });

    lastValidDevicesRef.current = merged;
    return merged;
  }, [remoteDevices]);

  // Sync incoming prefillTarget when triggered from Pelanggan / MikroTik
  React.useEffect(() => {
    if (!prefillTarget) return;
    setEditingId(null);
    setName(prefillTarget.name || '');
    setCustomerId(prefillTarget.customerId || '');
    setPppoeUsername(prefillTarget.pppoeUsername || '');
    setHost(prefillTarget.host || '');
    setProtocol('http');
    setPort('80');
    setBrand(ONT_BRANDS[0]);
    setOntUsername('admin');
    setOntPassword('');
    setRouterId(prefillTarget.routerId || routers[0]?.id || '');
    setWanForwardPort(String(8801 + (stableDevices.length % 100)));
    setNotes('');
    setCandidateSearchQuery('');
    setSelectedCandidateKey('');
    setCandidateDropdownOpen(false);
    setModalOpen(true);
    onClearPrefill?.();
  }, [prefillTarget, onClearPrefill, routers, stableDevices.length]);

  const customerById = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) {
      map.set(c.id, c);
    }
    return map;
  }, [customers]);

  const customerByPppoe = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) {
      const p = normalizeOntSearchText(c.pppoeUsername);
      if (p) map.set(p, c);
    }
    return map;
  }, [customers]);

  const routerById = useMemo(() => {
    const map = new Map<string, MikrotikRouter>();
    for (const r of routers) {
      map.set(r.id, r);
    }
    return map;
  }, [routers]);

  const activeCandidates = useMemo<QuickAccessCandidate[]>(() => {
    const items: QuickAccessCandidate[] = [];
    const seenHosts = new Set<string>();

    const currentRouterIds = new Set(routers.map((r) => r.id));
    for (const cachedRouterId of Object.keys(stickyRouterSecretsRef.current)) {
      if (!currentRouterIds.has(cachedRouterId)) {
        delete stickyRouterSecretsRef.current[cachedRouterId];
      }
    }

    routers.forEach((r) => {
      const incomingSecrets = Array.isArray(r.syncedSecrets) ? r.syncedSecrets : undefined;
      let effectiveSecrets: MikrotikPppoeSecret[] = [];
      if (incomingSecrets && incomingSecrets.length > 0) {
        stickyRouterSecretsRef.current[r.id] = incomingSecrets;
        effectiveSecrets = incomingSecrets;
      } else if (
        r.lastSyncStatus === 'connected' &&
        incomingSecrets !== undefined &&
        incomingSecrets.length === 0 &&
        (r.totalSecrets ?? 0) === 0
      ) {
        delete stickyRouterSecretsRef.current[r.id];
        effectiveSecrets = [];
      } else {
        effectiveSecrets = stickyRouterSecretsRef.current[r.id] || [];
      }

      effectiveSecrets.forEach((sec) => {
        const ip = (sec.remoteAddress || sec.address || '').split('/')[0].trim();
        if (!ip) return;
        const dedupeKey = `${ip}:${sec.name.toLowerCase()}`;
        if (seenHosts.has(dedupeKey)) return;
        seenHosts.add(dedupeKey);
        const linkedCustomer = customerByPppoe.get(normalizeOntSearchText(sec.name));
        items.push({
          key: `${r.id}:${sec.name}`,
          name: sec.name,
          host: ip,
          customerId: linkedCustomer?.id,
          customerName: linkedCustomer?.name,
          customerAddress: linkedCustomer?.address,
          pppoeUsername: sec.name,
          routerId: r.id,
          routerName: r.name,
          source: 'MikroTik',
          statusLabel: sec.isIsolir ? 'Isolir' : sec.online ? 'Online' : 'Offline',
        });
      });
    });

    customers.forEach((c) => {
      const rawIp = (c.lastIpAddress || '').split('/')[0].trim();
      if (rawIp) {
        stickyCustomerIpsRef.current[c.id] = rawIp;
      }
      const ip = rawIp || stickyCustomerIpsRef.current[c.id] || '';
      if (!ip) return;
      const identKey = (c.pppoeUsername || c.name || '').toLowerCase();
      if (seenHosts.has(`${ip}:${identKey}`)) return;
      seenHosts.add(`${ip}:${identKey}`);
      const linkedRouter = c.routerId ? routerById.get(c.routerId) : undefined;
      items.push({
        key: `cust:${c.id}`,
        name: c.name,
        host: ip,
        customerId: c.id,
        customerName: c.name,
        customerAddress: c.address,
        pppoeUsername: c.pppoeUsername,
        routerId: c.routerId,
        routerName: linkedRouter?.name,
        source: 'Pelanggan',
        statusLabel: c.mikrotikStatus || 'Aktif',
      });
    });

    if (items.length > 0) {
      lastValidCandidatesRef.current = items;
      return items;
    }

    // Keep previous valid candidates while routers/sync are still initializing or retrying
    const hasPendingOrErroredSync =
      routers.length > 0 &&
      routers.some(
        (r) =>
          r.lastSyncStatus !== 'connected' ||
          (r.totalSecrets ?? 0) > 0 ||
          r.syncedSecrets === undefined
      );
    if ((hasPendingOrErroredSync || customers.length > 0) && lastValidCandidatesRef.current.length > 0) {
      return lastValidCandidatesRef.current;
    }

    lastValidCandidatesRef.current = [];
    return [];
  }, [customerByPppoe, customers, routerById, routers]);

  const normalizedSearchQuery = useMemo(
    () => normalizeOntSearchText(searchQuery),
    [searchQuery]
  );

  const filteredCandidates = useMemo(() => {
    if (!normalizedSearchQuery) return activeCandidates;
    return activeCandidates.filter((cand) => {
      const fields = [
        cand.name,
        cand.host,
        cand.pppoeUsername,
        cand.customerName,
        cand.customerAddress,
        cand.routerName,
        cand.source,
        cand.statusLabel,
      ];
      return fields.some((f) => normalizeOntSearchText(f).includes(normalizedSearchQuery));
    });
  }, [activeCandidates, normalizedSearchQuery]);

  const filteredDevices = useMemo(() => {
    if (!normalizedSearchQuery) return stableDevices;
    return stableDevices.filter((d) => {
      const linkedCust = d.customerId
        ? customerById.get(d.customerId)
        : d.pppoeUsername
          ? customerByPppoe.get(normalizeOntSearchText(d.pppoeUsername))
          : undefined;
      const linkedRouter = d.routerId ? routerById.get(d.routerId) : undefined;
      const fields = [
        d.name,
        d.host,
        d.brand,
        d.pppoeUsername,
        d.notes,
        linkedCust?.name,
        linkedCust?.pppoeUsername,
        linkedCust?.lastIpAddress,
        linkedRouter?.name,
        linkedRouter?.host,
      ];
      return fields.some((f) => normalizeOntSearchText(f).includes(normalizedSearchQuery));
    });
  }, [customerById, customerByPppoe, normalizedSearchQuery, routerById, stableDevices]);

  const modalNormalizedCandidateQuery = useMemo(
    () => normalizeOntSearchText(candidateSearchQuery),
    [candidateSearchQuery]
  );

  const modalFilteredCandidates = useMemo(() => {
    if (!modalNormalizedCandidateQuery) return activeCandidates;
    return activeCandidates.filter((cand) => {
      const fields = [
        cand.name,
        cand.pppoeUsername,
        cand.host,
        cand.customerName,
        cand.customerAddress,
        cand.routerName,
        cand.source,
        cand.statusLabel,
      ];
      return fields.some((f) =>
        normalizeOntSearchText(f).includes(modalNormalizedCandidateQuery)
      );
    });
  }, [activeCandidates, modalNormalizedCandidateQuery]);

  const openAddModal = (preset?: {
    name?: string;
    host?: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  }) => {
    setEditingId(null);
    setName(preset?.name || '');
    setCustomerId(preset?.customerId || '');
    setPppoeUsername(preset?.pppoeUsername || '');
    setHost(preset?.host || '');
    setProtocol('http');
    setPort('80');
    setBrand(ONT_BRANDS[0]);
    setOntUsername('admin');
    setOntPassword('');
    setRouterId(preset?.routerId || routers[0]?.id || '');
    setWanForwardPort(String(8801 + (stableDevices.length % 100)));
    setNotes('');
    setCandidateSearchQuery(
      preset?.name && preset?.host ? `${preset.name} (${preset.host})` : ''
    );
    setSelectedCandidateKey('');
    setCandidateDropdownOpen(false);
    setModalOpen(true);
  };

  const openEditModal = (dev: RemoteOntDevice) => {
    setEditingId(dev.id);
    setName(dev.name);
    setCustomerId(dev.customerId || '');
    setPppoeUsername(dev.pppoeUsername || '');
    setHost(dev.host);
    setProtocol(dev.protocol);
    setPort(String(dev.port || 80));
    setBrand(dev.brand || ONT_BRANDS[0]);
    setOntUsername(dev.ontUsername || 'admin');
    setOntPassword(dev.ontPassword || '');
    setRouterId(dev.routerId || routers[0]?.id || '');
    setWanForwardPort(dev.wanForwardPort ? String(dev.wanForwardPort) : '');
    setNotes(dev.notes || '');
    setCandidateSearchQuery('');
    setSelectedCandidateKey('');
    setCandidateDropdownOpen(false);
    setModalOpen(true);
  };

  const handlePickCandidate = (key: string) => {
    if (!key) {
      setSelectedCandidateKey('');
      setCandidateSearchQuery('');
      setName('');
      setHost('');
      setCustomerId('');
      setPppoeUsername('');
      setCandidateDropdownOpen(false);
      return;
    }
    const found = activeCandidates.find((c) => c.key === key);
    if (!found) return;
    setSelectedCandidateKey(found.key);
    setCandidateSearchQuery(`${found.name} (${found.host})`);
    setName(found.name);
    setHost(found.host);
    setCustomerId(found.customerId || '');
    setPppoeUsername(found.pppoeUsername || '');
    if (found.routerId) setRouterId(found.routerId);
    setCandidateDropdownOpen(false);
  };

  const handleDeleteDeviceSafe = (id: string) => {
    explicitDeletedIdsRef.current.add(id);
    lastValidDevicesRef.current = lastValidDevicesRef.current.filter((d) => d.id !== id);
    onDeleteDevice(id);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanHost = host.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!cleanName || !cleanHost) {
      onShowToast('Nama klien dan IP/Host ONT wajib diisi', 'error');
      return;
    }

    const existing = editingId ? stableDevices.find((d) => d.id === editingId) : null;
    const numericPort = Math.min(65535, Math.max(1, Number(port) || (protocol === 'https' ? 443 : 80)));
    const numericWanPort = Number(wanForwardPort);

    const payload: RemoteOntDevice = {
      id: existing?.id || `ONT-${Date.now()}`,
      name: cleanName,
      customerId: customerId || undefined,
      pppoeUsername: pppoeUsername.trim() || undefined,
      host: cleanHost,
      protocol,
      port: numericPort,
      brand,
      ontUsername: ontUsername.trim() || undefined,
      ontPassword: ontPassword || undefined,
      routerId: routerId || undefined,
      wanForwardPort:
        Number.isInteger(numericWanPort) && numericWanPort >= 1024 && numericWanPort <= 65535
          ? numericWanPort
          : undefined,
      notes: notes.trim() || undefined,
      lastCheckedAt: existing?.lastCheckedAt,
      lastReachable: existing?.lastReachable,
      lastLatencyMs: existing?.lastLatencyMs,
      lastHttpStatus: existing?.lastHttpStatus,
    };

    onSaveDevice(payload, Boolean(existing));
    onRecordActivity(
      existing ? 'Update Router/ONT Klien' : 'Tambah Router/ONT Klien',
      `${payload.name} (${payload.protocol}://${payload.host}:${payload.port})`,
      'remote-ont'
    );
    setModalOpen(false);
  };

  const handleProbeDevice = async (dev: RemoteOntDevice) => {
    const seq = (probeSeqMapRef.current[dev.id] ?? 0) + 1;
    probeSeqMapRef.current[dev.id] = seq;
    setProbingId(dev.id);
    try {
      const res = await fetch('/api/ont/probe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          host: dev.host,
          port: dev.port,
          protocol: dev.protocol,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        tcpReachable?: boolean;
        httpStatus?: number | null;
        latencyMs?: number;
        error?: string;
      };
      if (probeSeqMapRef.current[dev.id] !== seq || explicitDeletedIdsRef.current.has(dev.id)) {
        return;
      }
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal memeriksa koneksi ONT', 'error');
        return;
      }

      const updated: RemoteOntDevice = {
        ...dev,
        lastCheckedAt: new Date().toISOString(),
        lastReachable: Boolean(json.tcpReachable),
        lastLatencyMs: json.latencyMs,
        lastHttpStatus: json.httpStatus ?? null,
      };
      stickyDeviceMapRef.current[dev.id] = updated;
      onSaveDevice(updated, true);

      onRecordActivity(
        'Cek Koneksi Remote ONT',
        `${dev.name} (${dev.host}:${dev.port}) → ${
          json.tcpReachable ? `Terjangkau (${json.latencyMs}ms)` : 'Tidak terjangkau langsung'
        }`,
        'remote-ont'
      );

      if (json.tcpReachable) {
        onShowToast(
          `ONT ${dev.name} terjangkau (${json.latencyMs} ms${
            json.httpStatus ? ` · HTTP ${json.httpStatus}` : ''
          })`
        );
      } else {
        onShowToast(
          `Port ${dev.host}:${dev.port} belum terjangkau langsung dari server. Gunakan Port Forward MikroTik (dst-nat).`,
          'warning'
        );
      }
    } catch {
      if (probeSeqMapRef.current[dev.id] === seq) {
        onShowToast('Gagal memeriksa jangkauan ONT', 'error');
      }
    } finally {
      if (probeSeqMapRef.current[dev.id] === seq) {
        setProbingId((curr) => (curr === dev.id ? null : curr));
      }
    }
  };

  const handleCreateDstNat = async (dev: RemoteOntDevice) => {
    const targetRouter = routers.find((r) => r.id === dev.routerId) || routers[0];
    if (!targetRouter) {
      onShowToast('Tambahkan Router MikroTik terlebih dahulu untuk membuat dst-nat.', 'error');
      return;
    }
    const wanPort = dev.wanForwardPort || 8801;
    const seq = (forwardSeqMapRef.current[dev.id] ?? 0) + 1;
    forwardSeqMapRef.current[dev.id] = seq;
    setForwardingId(dev.id);
    try {
      const res = await fetch('/api/mikrotik/ont-forward', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          router: targetRouter,
          wanPort,
          ontIp: dev.host,
          ontPort: dev.port,
          clientLabel: dev.pppoeUsername || dev.name,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        wanHost?: string;
        wanPort?: number;
      };
      if (forwardSeqMapRef.current[dev.id] !== seq || explicitDeletedIdsRef.current.has(dev.id)) {
        return;
      }
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal membuat rule dst-nat di MikroTik', 'error');
        return;
      }
      onShowToast(
        `Port Forward dibuat: ${json.wanHost}:${json.wanPort} → ${dev.host}:${dev.port}`
      );
      const updated = { ...dev, routerId: targetRouter.id, wanForwardPort: wanPort };
      stickyDeviceMapRef.current[dev.id] = updated;
      onSaveDevice(updated, true);
    } catch {
      if (forwardSeqMapRef.current[dev.id] === seq) {
        onShowToast('Gagal menghubungi backend MikroTik', 'error');
      }
    } finally {
      if (forwardSeqMapRef.current[dev.id] === seq) {
        setForwardingId((curr) => (curr === dev.id ? null : curr));
      }
    }
  };

  const buildCliCommand = (dev: RemoteOntDevice) => {
    const wanPort = dev.wanForwardPort || 8801;
    const safeLabel = (dev.pppoeUsername || dev.name).replace(/[^a-zA-Z0-9._-]/g, '_');
    return `/ip firewall nat add chain=dstnat protocol=tcp dst-port=${wanPort} action=dst-nat to-addresses=${dev.host} to-ports=${dev.port} comment="ONT-REMOTE-${safeLabel}"`;
  };

  const reachableCount = stableDevices.filter((d) => d.lastReachable).length;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* HEADER BANNER */}
      <section className="theme-shell-banner rounded-2xl p-3.5 sm:p-5 text-white flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-300 shrink-0" />
            <h2 className="text-sm sm:text-lg font-bold tracking-tight truncate">
              Remote Router / ONT
            </h2>
          </div>
          <p className="hidden sm:block text-xs text-emerald-100/90 max-w-2xl leading-relaxed">
            Akses web admin modem/ONT pelanggan (ZTE, Huawei, FiberHome, TP-Link) secara langsung
            atau melalui Port Forward (dst-nat) MikroTik.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openAddModal()}
          className="min-h-[38px] sm:min-h-[42px] px-3 sm:px-4 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-950 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shrink-0 transition cursor-pointer theme-keep-light theme-keep-light-text"
        >
          <Plus className="w-4 h-4" />
          <span className="sm:hidden">Tambah</span>
          <span className="hidden sm:inline">Tambah Router / ONT</span>
        </button>
      </section>

      {/* KPI STRIP */}
      <section className="grid grid-cols-3 gap-2 sm:gap-2.5">
        <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200">
          <p className="text-[10px] sm:text-[11px] font-semibold text-slate-500 truncate">ONT Tersimpan</p>
          <p className="mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900">
            {stableDevices.length}
          </p>
        </div>
        <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-emerald-200">
          <p className="text-[10px] sm:text-[11px] font-semibold text-emerald-700 truncate">Terjangkau</p>
          <p className="mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700">
            {reachableCount}
          </p>
        </div>
        <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-blue-200">
          <p className="text-[10px] sm:text-[11px] font-semibold text-blue-700 truncate">Siap Remote</p>
          <p className="mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-blue-700">
            {activeCandidates.length}
          </p>
        </div>
      </section>

      {/* SEARCH BAR */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Cari nama klien, IP ONT, merek router, atau username PPPoE..."
          className="w-full min-h-[44px] pl-10 pr-10 py-2 rounded-xl bg-white border border-slate-200 text-sm outline-none focus:border-emerald-700"
        />
        {searchQuery.length > 0 && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Hapus pencarian"
            title="Hapus pencarian"
            className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* QUICK ACCESS DARI PELANGGAN / PPPoE AKTIF */}
      {activeCandidates.length > 0 && (
        <section className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wifi className="w-4 h-4 text-emerald-700" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                Akses Cepat dari IP Pelanggan / PPPoE MikroTik
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {normalizedSearchQuery
                ? `${filteredCandidates.length} cocok dari ${activeCandidates.length} IP`
                : `${activeCandidates.length} IP terdeteksi`}
            </span>
          </div>

          {filteredCandidates.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              Tidak ada IP pelanggan / PPPoE MikroTik yang cocok dengan "{searchQuery.trim()}".
            </p>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {(normalizedSearchQuery
                ? filteredCandidates.slice(0, 24)
                : filteredCandidates.slice(0, 12)
              ).map((cand) => (
                <button
                  key={cand.key}
                  type="button"
                  onClick={() =>
                    openAddModal({
                      name: cand.name,
                      host: cand.host,
                      customerId: cand.customerId,
                      pppoeUsername: cand.pppoeUsername,
                      routerId: cand.routerId,
                    })
                  }
                  className="min-w-[175px] p-2.5 rounded-xl border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/40 text-left transition shrink-0 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-bold text-slate-900 truncate">{cand.name}</span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                        cand.statusLabel === 'Online' || cand.statusLabel === 'Aktif'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {cand.statusLabel}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-emerald-800 mt-1">{cand.host}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {cand.customerName && cand.customerName !== cand.name
                      ? `${cand.customerName} · + Atur Remote ONT`
                      : '+ Atur Remote ONT'}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SAVED REMOTE ONT DEVICES */}
      {filteredDevices.length === 0 ? (
        stableDevices.length > 0 && normalizedSearchQuery ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <Search className="w-9 h-9 text-slate-400 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">
                Tidak ada Remote ONT yang cocok
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Tidak ditemukan perangkat ONT/router tersimpan untuk kata kunci "{searchQuery.trim()}".
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Hapus Pencarian
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <HardDrive className="w-10 h-10 text-emerald-700/60 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">
                Belum ada perangkat Router / ONT Klien tersimpan
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Tambahkan IP lokal PPPoE atau domain remote ONT pelanggan untuk cek koneksi, buat
                port forward dst-nat di MikroTik, dan buka web admin router dalam 1 klik.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAddModal()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tambah Remote ONT Pertama
            </button>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredDevices.map((dev) => {
            const linkedRouter = routers.find((r) => r.id === dev.routerId) || routers[0];
            const directUrl = sanitizeExternalHttpUrl(
              `${dev.protocol}://${dev.host}:${dev.port}`
            );
            const wanUrl =
              linkedRouter && dev.wanForwardPort
                ? sanitizeExternalHttpUrl(
                    `${dev.protocol}://${linkedRouter.host.split(':')[0]}:${dev.wanForwardPort}`
                  )
                : null;
            const passVisible = Boolean(revealedPassIds[dev.id]);

            return (
              <div
                key={dev.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold text-sm sm:text-base text-slate-900 truncate">
                          {dev.name}
                        </h3>
                        {dev.lastCheckedAt && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                              dev.lastReachable
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {dev.lastReachable
                              ? `Terjangkau · ${dev.lastLatencyMs ?? 0}ms`
                              : 'Butuh Port Forward'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {dev.brand}
                        {dev.pppoeUsername ? ` · PPPoE: ${dev.pppoeUsername}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(dev)}
                        aria-label={`Edit ${dev.name}`}
                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDeviceSafe(dev.id)}
                        aria-label={`Hapus ${dev.name}`}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Alamat ONT</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {dev.protocol}://{dev.host}:{dev.port}
                      </span>
                    </div>
                    {wanUrl && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Via WAN MikroTik</span>
                        <span className="font-mono font-semibold text-emerald-800 truncate">
                          {linkedRouter?.host.split(':')[0]}:{dev.wanForwardPort}
                        </span>
                      </div>
                    )}
                    {(dev.ontUsername || dev.ontPassword) && (
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                        <span className="text-slate-500">Login Web ONT</span>
                        <div className="flex items-center gap-1.5 font-mono text-slate-800">
                          <span>
                            {dev.ontUsername || 'admin'} /{' '}
                            {dev.ontPassword
                              ? passVisible
                                ? dev.ontPassword
                                : '••••••'
                              : '-'}
                          </span>
                          {dev.ontPassword && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedPassIds((prev) => ({
                                  ...prev,
                                  [dev.id]: !prev[dev.id],
                                }))
                              }
                              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              {passVisible ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {dev.notes && (
                      <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                        Catatan: {dev.notes}
                      </p>
                    )}
                    {dev.lastCheckedAt && (
                      <p className="text-[10px] font-mono text-slate-400 pt-0.5">
                        Dicek: {formatDateTimeIndo(dev.lastCheckedAt)}
                      </p>
                    )}
                  </div>
                </div>

                {/* ACTION BUTTONS */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={probingId === dev.id}
                    onClick={() => void handleProbeDevice(dev)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Activity
                      className={`w-3.5 h-3.5 text-emerald-700 ${
                        probingId === dev.id ? 'animate-pulse' : ''
                      }`}
                    />
                    <span>{probingId === dev.id ? 'Mengecek...' : 'Cek Koneksi'}</span>
                  </button>

                  {directUrl ? (
                    <a
                      href={directUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() =>
                        onRecordActivity(
                          'Buka Web ONT Klien',
                          `Membuka ${directUrl} untuk ${dev.name}`,
                          'remote-ont'
                        )
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Buka Web ONT</span>
                    </a>
                  ) : (
                    <span className="min-h-[40px] px-3 rounded-xl bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center justify-center">
                      URL Tidak Valid
                    </span>
                  )}

                  {linkedRouter && (
                    <button
                      type="button"
                      disabled={forwardingId === dev.id}
                      onClick={() => void handleCreateDstNat(dev)}
                      className="min-h-[40px] px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Router className="w-3.5 h-3.5" />
                      <span>
                        {forwardingId === dev.id ? 'Menerapkan...' : 'Push dst-nat'}
                      </span>
                    </button>
                  )}

                  {wanUrl ? (
                    <a
                      href={wanUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() =>
                        onRecordActivity(
                          'Buka ONT via WAN MikroTik',
                          `Membuka ${wanUrl} untuk ${dev.name}`,
                          'remote-ont'
                        )
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Buka via WAN</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCliPreviewDevice(dev)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Server className="w-3.5 h-3.5" />
                      <span>Script Winbox</span>
                    </button>
                  )}
                </div>

                {wanUrl && (
                  <button
                    type="button"
                    onClick={() => setCliPreviewDevice(dev)}
                    className="text-[11px] font-semibold text-slate-500 hover:text-emerald-800 text-left inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Lihat / Salin Perintah Winbox dst-nat
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL TAMBAH / EDIT REMOTE ONT */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                {editingId ? 'Edit Remote Router / ONT' : 'Tambah Remote Router / ONT Klien'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {activeCandidates.length > 0 && !editingId && (
                <div ref={candidatePickerRef} className="relative">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="ont-candidate-search"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Ambil Otomatis dari Pelanggan / PPPoE Aktif (Opsional)
                    </label>
                    {selectedCandidateKey && (
                      <button
                        type="button"
                        onClick={() => handlePickCandidate('')}
                        className="text-[11px] font-semibold text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        Batal pilih
                      </button>
                    )}
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-emerald-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="ont-candidate-search"
                      type="text"
                      role="combobox"
                      aria-expanded={candidateDropdownOpen}
                      aria-controls="ont-candidate-listbox"
                      value={candidateSearchQuery}
                      onFocus={() => setCandidateDropdownOpen(true)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setCandidateDropdownOpen(false);
                        }
                      }}
                      onChange={(e) => {
                        setCandidateSearchQuery(e.target.value);
                        if (selectedCandidateKey) {
                          setSelectedCandidateKey('');
                        }
                        setCandidateDropdownOpen(true);
                      }}
                      placeholder="Cari nama sesi, PPPoE, IP (mis. 192.168.33.102), atau MikroTik/Online..."
                      className="w-full min-h-[42px] pl-9 pr-16 py-2 rounded-xl border border-slate-200 bg-emerald-50/60 text-xs font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
                    />
                    <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                      {candidateSearchQuery.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCandidateSearchQuery('');
                            setSelectedCandidateKey('');
                            setCandidateDropdownOpen(true);
                          }}
                          aria-label="Hapus pencarian sesi PPPoE"
                          title="Hapus pencarian"
                          className="min-h-[28px] min-w-[28px] rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCandidateDropdownOpen((open) => !open)}
                        aria-label="Tampilkan daftar sesi PPPoE"
                        className="min-h-[28px] min-w-[28px] rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform ${
                            candidateDropdownOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {candidateDropdownOpen && (
                    <div
                      id="ont-candidate-listbox"
                      role="listbox"
                      className="mt-1.5 rounded-xl border border-slate-200 bg-white shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100 z-20"
                    >
                      {selectedCandidateKey && (
                        <button
                          type="button"
                          onClick={() => handlePickCandidate('')}
                          className="w-full px-3 py-2 text-left text-[11px] font-semibold text-slate-500 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                        >
                          <span>-- Kosongkan / Input Manual --</span>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {modalFilteredCandidates.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-slate-500">
                          Tidak ada sesi/pelanggan yang cocok
                        </div>
                      ) : (
                        modalFilteredCandidates.map((cand) => {
                          const isSelected = selectedCandidateKey === cand.key;
                          return (
                            <button
                              key={cand.key}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => handlePickCandidate(cand.key)}
                              className={`w-full px-3 py-2.5 text-left transition flex items-center justify-between gap-2 cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-50 text-emerald-950'
                                  : 'hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold truncate">
                                  {cand.name}
                                  {cand.customerName && cand.customerName !== cand.name
                                    ? ` · ${cand.customerName}`
                                    : ''}
                                </p>
                                <p className="text-[11px] font-mono text-emerald-800 truncate">
                                  {cand.host}
                                  {cand.pppoeUsername && cand.pppoeUsername !== cand.name
                                    ? ` · PPPoE: ${cand.pppoeUsername}`
                                    : ''}
                                </p>
                              </div>
                              <div className="shrink-0 flex items-center gap-1.5">
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                  {cand.source}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                    cand.statusLabel === 'Online' || cand.statusLabel === 'Aktif'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : cand.statusLabel === 'Isolir'
                                        ? 'bg-red-50 text-red-700'
                                        : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {cand.statusLabel}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Klien / Label ONT
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: ONT Khoirimah"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Merek / Tipe Router
                  </label>
                  <select
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  >
                    {ONT_BRANDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Protokol
                  </label>
                  <select
                    value={protocol}
                    onChange={(e) => {
                      const nextProto = e.target.value === 'https' ? 'https' : 'http';
                      setProtocol(nextProto);
                      if (port === '80' && nextProto === 'https') setPort('443');
                      if (port === '443' && nextProto === 'http') setPort('80');
                    }}
                    className="w-full min-h-[42px] px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono font-semibold outline-none focus:border-emerald-700"
                  >
                    <option value="http">HTTP</option>
                    <option value="https">HTTPS</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    IP Address / Domain ONT
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="192.168.33.101"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Port Web
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="80"
                    className="w-full min-h-[42px] px-2.5 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Router MikroTik (Untuk dst-nat)
                  </label>
                  <select
                    value={routerId}
                    onChange={(e) => setRouterId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                  >
                    <option value="">-- Tidak terhubung router --</option>
                    {routers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Port Forward WAN (Opsional)
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={wanForwardPort}
                    onChange={(e) => setWanForwardPort(e.target.value)}
                    placeholder="Contoh: 8801"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username Login ONT
                  </label>
                  <input
                    type="text"
                    value={ontUsername}
                    onChange={(e) => setOntUsername(e.target.value)}
                    placeholder="admin / user"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Login ONT (Catatan)
                  </label>
                  <div className="relative">
                    <input
                      type={showOntPass ? 'text' : 'password'}
                      value={ontPassword}
                      onChange={(e) => setOntPassword(e.target.value)}
                      placeholder="Opsional"
                      className="w-full min-h-[42px] px-3 pr-10 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOntPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showOntPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Misal: Aktifkan Remote Management HTTP di ONT"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-[11px] text-emerald-950 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  Pastikan menu <strong>Remote Management / WAN HTTP Access</strong> di ONT pelanggan
                  diaktifkan agar halaman login ONT dapat dibuka via IP PPPoE atau Port Forward.
                </span>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Simpan Remote ONT
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CLI SCRIPT WINBOX */}
      {cliPreviewDevice && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900">
                Script Winbox Port Forward (dst-nat)
              </h3>
              <button
                type="button"
                onClick={() => setCliPreviewDevice(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Jalankan perintah ini di New Terminal Winbox agar ONT{' '}
              <span className="font-mono font-semibold">{cliPreviewDevice.host}</span> dapat dibuka
              dari port WAN{' '}
              <span className="font-mono font-semibold">
                {cliPreviewDevice.wanForwardPort || 8801}
              </span>
              :
            </p>
            <pre className="bg-slate-950 text-emerald-300 rounded-xl p-3.5 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
              {buildCliCommand(cliPreviewDevice)}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(buildCliCommand(cliPreviewDevice));
                  onShowToast('Script dst-nat disalin ke clipboard');
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-4 h-4" />
                Salin Script
              </button>
              <button
                type="button"
                onClick={() => setCliPreviewDevice(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
