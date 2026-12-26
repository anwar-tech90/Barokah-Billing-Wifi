import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  ArrowRightLeft,
  Box,
  Cable,
  Cloud,
  CloudOff,
  Edit2,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  Layers,
  Link2,
  Loader2,
  LocateFixed,
  Lock,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Router,
  Satellite,
  Search,
  Server,
  Sparkles,
  Trash2,
  Unlink,
  Unlock,
  Wifi,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Customer,
  MikrotikRouter,
  NetworkTopology,
  OltDevice,
  OltOntRecord,
  TopologyEdge,
  TopologyNode,
  TopologyNodeType,
  TopologyWaypoint,
} from '../types/billing';
import {
  formatOfflineDuration,
  formatTimeOnlyIndo,
} from '../utils/billing';
import {
  autoLayoutTopology,
  buildStarterTopologyFromLiveData,
  DEFAULT_TOPOLOGY_MAP_CENTER,
  findMatchingOntRecordForNode,
  findNearestSegmentInsertionIndex,
  getTopologyNodeMeta,
  isValidGpsCoord,
  resolveGeoCoordinatesForTopology,
  resolveTopologyGraph,
  SPLITTER_PORT_OPTIONS,
  TOPOLOGY_NODE_META,
  type ResolvedTopologyEdge,
  type ResolvedTopologyNode,
  type TopologyHealth,
} from '../utils/topology';

interface TopologyErrorBoundaryProps {
  children: React.ReactNode;
  onResetLocal?: () => void;
}

interface TopologyErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class TopologyErrorBoundary extends Component<
  TopologyErrorBoundaryProps,
  TopologyErrorBoundaryState
> {
  constructor(props: TopologyErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): TopologyErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi kesalahan saat merender peta topologi.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('[TopologyErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-white rounded-2xl border border-red-200 p-5 text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 mx-auto rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              Peta Topologi Gagal Dimuat di Perangkat Ini
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {this.state.errorMessage}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="min-h-[42px] px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Muat Ulang Peta</span>
            </button>
            {this.props.onResetLocal && (
              <button
                type="button"
                onClick={() => {
                  this.props.onResetLocal?.();
                  this.setState({ hasError: false, errorMessage: '' });
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset Topologi Lokal</span>
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface TopologyViewProps {
  topology: NetworkTopology;
  routers: MikrotikRouter[];
  oltDevices: OltDevice[];
  customers: Customer[];
  businessName?: string;
  canEdit?: boolean;
  syncStatus?: 'synced' | 'syncing' | 'offline' | 'error';
  syncError?: string;
  onRefreshTopology?: () => void;
  onRetrySync?: () => void;
  onResetTopology?: (opts?: { rebuildAuto?: boolean }) => Promise<void> | void;
  onChangeTopology: (next: NetworkTopology) => void;
  onNavigateTab?: (tab: 'mikrotik' | 'olt' | 'customers' | 'remote-ont') => void;
  onOpenRemoteOnt?: (target: {
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  }) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const CABLE_TYPE_OPTIONS = ['FO Drop', 'FO Trunk', 'Splitter', 'Patchcord', 'UTP / LAN'] as const;

const ESRI_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_LABELS_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const OSM_STREET_URL = 'https://tile.openstreetmap.org/{z}/{y}/{x}.png';

function isSingleLat(v?: number | null): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v !== 0 && v >= -90 && v <= 90;
}

function isSingleLng(v?: number | null): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v !== 0 && v >= -180 && v <= 180;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getLeafletDeviceSvg(type: TopologyNodeType): string {
  switch (type) {
    case 'isp':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
    case 'mikrotik':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="14" width="20" height="6" rx="2"/><path d="M6 14V7"/><path d="M18 14V7"/><circle cx="6" cy="5" r="1"/><circle cx="18" cy="5" r="1"/></svg>';
    case 'olt':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/></svg>';
    case 'htb':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 3 4 4-4 4"/><path d="M3 7h18"/><path d="m7 21-4-4 4-4"/><path d="M21 17H3"/></svg>';
    case 'splitter':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5V15a3 3 0 0 0 3 3h6.5"/><path d="M6 8.5C6 11 18 11 18 8.5"/></svg>';
    case 'odp':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>';
    case 'joint_box':
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';
    case 'ont':
    default:
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13a10 10 0 0 1 14 0"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 9a15 15 0 0 1 20 0"/><circle cx="12" cy="19.5" r="1"/></svg>';
  }
}

function createTopologyUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

type TopologyFilter = 'all' | 'online' | 'fault';

interface NodeFormState {
  editingId: string | null;
  type: TopologyNodeType;
  label: string;
  subtitle: string;
  parentId: string;
  edgeLabel: string;
  cableType: string;
  sourcePort: string;
  linkedRouterId: string;
  linkedOltId: string;
  linkedCustomerId: string;
  linkedOntId: string;
  pppoeUsername: string;
  ipAddress: string;
  ponPort: string;
  splitterPorts: string;
  attenuationDbm: string;
  uplinkInfo: string;
  lat: string;
  lng: string;
  manualStatus: 'auto' | 'online' | 'offline' | 'los';
  notes: string;
  spawnX?: number;
  spawnY?: number;
}

const EMPTY_FORM: NodeFormState = {
  editingId: null,
  type: 'odp',
  label: '',
  subtitle: '',
  parentId: '',
  edgeLabel: '',
  cableType: 'FO Drop',
  sourcePort: '',
  linkedRouterId: '',
  linkedOltId: '',
  linkedCustomerId: '',
  linkedOntId: '',
  pppoeUsername: '',
  ipAddress: '',
  ponPort: '',
  splitterPorts: '4',
  attenuationDbm: '',
  uplinkInfo: '',
  lat: '',
  lng: '',
  manualStatus: 'auto',
  notes: '',
};

function getNodeTypeIcon(type: TopologyNodeType) {
  switch (type) {
    case 'isp':
      return Globe;
    case 'mikrotik':
      return Router;
    case 'olt':
      return Server;
    case 'htb':
      return ArrowRightLeft;
    case 'splitter':
      return GitBranch;
    case 'odp':
      return Box;
    case 'joint_box':
      return Layers;
    case 'ont':
    default:
      return Wifi;
  }
}

function getHealthVisual(health: TopologyHealth) {
  switch (health) {
    case 'online':
      return {
        cardCls: 'border-emerald-500 bg-white hover:border-emerald-600',
        headerBg: 'bg-emerald-50 border-b border-emerald-200',
        badgeCls: 'text-emerald-800 bg-emerald-50 border-emerald-300',
        iconBg: 'bg-emerald-600 text-white',
        dotCls: 'bg-emerald-500',
        stroke: '#10b981',
        pinHex: '#059669',
        ringHex: '#34d399',
      };
    case 'warning':
      return {
        cardCls: 'border-amber-500 bg-white hover:border-amber-600',
        headerBg: 'bg-amber-50 border-b border-amber-200',
        badgeCls: 'text-amber-800 bg-amber-100 border-amber-200',
        iconBg: 'bg-amber-500 text-white',
        dotCls: 'bg-amber-500',
        stroke: '#f59e0b',
        pinHex: '#d97706',
        ringHex: '#fbbf24',
      };
    case 'isolir':
      return {
        cardCls: 'border-red-500 bg-red-50/60 hover:border-red-600',
        headerBg: 'bg-red-50 border-b border-red-200',
        badgeCls: 'text-red-800 bg-red-50 border-red-200',
        iconBg: 'bg-rose-600 text-white',
        dotCls: 'bg-rose-500',
        stroke: '#ef4444',
        pinHex: '#e11d48',
        ringHex: '#fb7185',
      };
    case 'los':
    case 'offline':
    default:
      return {
        cardCls: 'border-red-500 bg-red-50/75 hover:border-red-600',
        headerBg: 'bg-red-50 border-b border-red-200',
        badgeCls: 'text-red-800 bg-red-50 border-red-200',
        iconBg: 'bg-red-600 text-white',
        dotCls: 'bg-red-600',
        stroke: '#ef4444',
        pinHex: '#dc2626',
        ringHex: '#f87171',
      };
  }
}

export function TopologyView({
  topology,
  routers,
  oltDevices,
  customers,
  businessName,
  canEdit = true,
  syncStatus = 'synced',
  syncError = '',
  onRefreshTopology,
  onRetrySync,
  onResetTopology,
  onChangeTopology,
  onNavigateTab,
  onOpenRemoteOnt,
  onShowToast,
}: TopologyViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const labelsLayerRef = useRef<L.TileLayer | null>(null);
  const edgesLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const markersLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const waypointsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const gpsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const inspectorRef = useRef<HTMLElement | null>(null);

  const safeNodes = useMemo(
    () => (Array.isArray(topology?.nodes) ? topology.nodes : []),
    [topology?.nodes]
  );
  const safeEdges = useMemo(
    () => (Array.isArray(topology?.edges) ? topology.edges : []),
    [topology?.edges]
  );
  const safeTopology = useMemo<NetworkTopology>(
    () => ({
      nodes: safeNodes,
      edges: safeEdges,
      orientation: topology?.orientation === 'vertical' ? 'vertical' : 'horizontal',
      updatedAt: topology?.updatedAt,
    }),
    [safeNodes, safeEdges, topology?.orientation, topology?.updatedAt]
  );

  const hasAutoFittedInitiallyRef = useRef<boolean>(false);
  const fullscreenWrapperRef = useRef<HTMLDivElement | null>(null);
  const wasNativeFullscreenRef = useRef<boolean>(false);
  const fsToastTimerRef = useRef<number | null>(null);

  // Interactive satellite map controls
  const [mapBaseStyle, setMapBaseStyle] = useState<'satellite' | 'street'>('satellite');
  const [satelliteAutoFallback, setSatelliteAutoFallback] = useState<boolean>(false);
  const [showMapLabels, setShowMapLabels] = useState<boolean>(true);
  const [isEditLocked, setIsEditLocked] = useState<boolean>(true);
  const [addNodeOnMapMode, setAddNodeOnMapMode] = useState<boolean>(false);
  const [addWaypointOnMapMode, setAddWaypointOnMapMode] = useState<boolean>(false);
  const [currentMapZoom, setCurrentMapZoom] = useState<number>(16);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [fsToast, setFsToast] = useState<{
    text: string;
    type: 'success' | 'error' | 'info' | 'warning';
  } | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TopologyFilter>('all');

  // Connect mode: click source -> click target
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);

  // GPS "Lokasi Saya" state
  const [myGpsLocation, setMyGpsLocation] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    updatedAt: number;
  } | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState(false);

  // Modal state for Add/Edit Node and Edit Edge
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [nodeForm, setNodeForm] = useState<NodeFormState>(EMPTY_FORM);
  const [customerSearchInForm, setCustomerSearchInForm] = useState('');

  const [edgeModalOpen, setEdgeModalOpen] = useState(false);
  const [edgeForm, setEdgeForm] = useState<{
    id: string;
    label: string;
    cableType: string;
    sourcePort: string;
    attenuationDbm: string;
  }>({ id: '', label: '', cableType: 'FO Drop', sourcePort: '', attenuationDbm: '' });

  // Double-confirmation modal for Reset / Hapus Topologi
  const [resetModalStep, setResetModalStep] = useState<0 | 1 | 2>(0);
  const [resetConfirmChecked, setResetConfirmChecked] = useState(false);
  const [isResettingTopology, setIsResettingTopology] = useState(false);

  // Live clock for offline durations
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!selectedEdgeId && addWaypointOnMapMode) {
      setAddWaypointOnMapMode(false);
    }
  }, [selectedEdgeId, addWaypointOnMapMode]);

  const orientation = safeTopology.orientation || 'horizontal';

  // Resolve live node & edge statuses
  const resolvedGraph = useMemo(
    () =>
      resolveTopologyGraph(
        safeTopology,
        { routers, oltDevices, customers }
      ),
    [safeTopology, routers, oltDevices, customers]
  );

  // Resolve geographic coordinates for all nodes (saved GPS + neat hierarchy fallback for nodes missing lat/lng)
  const geoCoordMap = useMemo(
    () =>
      resolveGeoCoordinatesForTopology(
        safeNodes,
        safeEdges,
        myGpsLocation ? { lat: myGpsLocation.lat, lng: myGpsLocation.lng } : null
      ),
    [safeNodes, safeEdges, myGpsLocation]
  );

  const notify = useCallback(
    (text: string, type: 'success' | 'error' | 'info' | 'warning' = 'info') => {
      onShowToast(text, type);
      setFsToast({ text, type });
      if (fsToastTimerRef.current) {
        window.clearTimeout(fsToastTimerRef.current);
      }
      fsToastTimerRef.current = window.setTimeout(() => {
        setFsToast(null);
      }, 3400);
    },
    [onShowToast]
  );

  useEffect(() => {
    return () => {
      if (fsToastTimerRef.current) {
        window.clearTimeout(fsToastTimerRef.current);
      }
    };
  }, []);

  // Scroll inspector into view smoothly on mobile when user taps a node or edge (outside fullscreen)
  useEffect(() => {
    if (
      !isFullscreen &&
      (selectedNodeId || selectedEdgeId) &&
      typeof window !== 'undefined' &&
      window.innerWidth < 1024
    ) {
      const timer = setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [selectedNodeId, selectedEdgeId, isFullscreen]);

  // Keep native browser Fullscreen API synced (e.g. ESC key exit) & trigger invalidateSize
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement || null;
      const nativeActive = Boolean(
        fsEl && fullscreenWrapperRef.current && fsEl === fullscreenWrapperRef.current
      );
      setIsNativeFullscreen(nativeActive);
      if (nativeActive) {
        wasNativeFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (wasNativeFullscreenRef.current) {
        wasNativeFullscreenRef.current = false;
        setIsFullscreen(false);
      }
      const map = leafletMapRef.current;
      if (map) {
        map.invalidateSize({ animate: false });
        window.setTimeout(() => leafletMapRef.current?.invalidateSize({ animate: false }), 90);
        window.setTimeout(() => leafletMapRef.current?.invalidateSize({ animate: false }), 260);
      }
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const el = fullscreenWrapperRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const doc =
      typeof document !== 'undefined'
        ? (document as Document & {
            webkitFullscreenElement?: Element | null;
            webkitExitFullscreen?: () => Promise<void> | void;
          })
        : null;

    if (!isFullscreen) {
      setIsFullscreen(true);
      if (el) {
        try {
          if (typeof el.requestFullscreen === 'function') {
            await el.requestFullscreen();
          } else if (typeof el.webkitRequestFullscreen === 'function') {
            await el.webkitRequestFullscreen();
          }
        } catch {
          // Iframe or browser policy blocked native fullscreen; CSS fullscreen fallback remains active
        }
      }
    } else {
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      setIsNativeFullscreen(false);
      if (doc && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
        try {
          if (typeof doc.exitFullscreen === 'function') {
            await doc.exitFullscreen();
          } else if (typeof doc.webkitExitFullscreen === 'function') {
            await doc.webkitExitFullscreen();
          }
        } catch {
          // Ignore exit error; state already exited CSS fullscreen
        }
      }
    }

    const triggerResize = () => leafletMapRef.current?.invalidateSize({ animate: false });
    window.setTimeout(triggerResize, 60);
    window.setTimeout(triggerResize, 180);
    window.setTimeout(triggerResize, 360);
  }, [isFullscreen]);

  const requireUnlockedEdit = useCallback(() => {
    if (!canEdit) return false;
    if (isEditLocked) {
      notify('Mode edit terkunci. Tekan tombol Buka Kunci terlebih dahulu untuk mengedit atau mereset.', 'warning');
      return false;
    }
    return true;
  }, [canEdit, isEditLocked, notify]);

  const handleToggleEditLock = useCallback(() => {
    setIsEditLocked((prev) => {
      const nextLocked = !prev;
      if (nextLocked) {
        setAddNodeOnMapMode(false);
        setAddWaypointOnMapMode(false);
        setConnectMode(false);
        setConnectSourceId(null);
        setNodeModalOpen(false);
        setEdgeModalOpen(false);
        setResetModalStep(0);
        setResetConfirmChecked(false);
        notify('Mode edit & geser pin dikunci agar peta aman disentuh.', 'info');
      } else {
        notify('Kunci dibuka: pin node, titik belok kabel, Auto Map & Reset aktif.', 'success');
      }
      return nextLocked;
    });
  }, [notify]);

  const fitCanvasToNodes = useCallback(
    (nodesToFit: TopologyNode[] = safeNodes) => {
      const map = leafletMapRef.current;
      if (!map) return;
      const targetGeoMap =
        nodesToFit === safeNodes
          ? geoCoordMap
          : resolveGeoCoordinatesForTopology(
              nodesToFit,
              safeEdges,
              myGpsLocation ? { lat: myGpsLocation.lat, lng: myGpsLocation.lng } : null
            );

      const latLngs: [number, number][] = [];
      for (const n of nodesToFit) {
        const g = targetGeoMap.get(n.id);
        if (g) latLngs.push([g.lat, g.lng]);
      }
      if (myGpsLocation) {
        latLngs.push([myGpsLocation.lat, myGpsLocation.lng]);
      }

      if (latLngs.length === 0) {
        map.setView([DEFAULT_TOPOLOGY_MAP_CENTER.lat, DEFAULT_TOPOLOGY_MAP_CENTER.lng], 16, {
          animate: true,
        });
        return;
      }

      if (latLngs.length === 1) {
        map.setView(latLngs[0], 17, { animate: true });
        return;
      }

      const bounds = L.latLngBounds(latLngs);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18, animate: true });
      }
    },
    [safeNodes, safeEdges, geoCoordMap, myGpsLocation]
  );

  const centerOnNode = useCallback(
    (node: TopologyNode) => {
      const map = leafletMapRef.current;
      const g = geoCoordMap.get(node.id);
      if (!map || !g) return;
      map.flyTo([g.lat, g.lng], Math.min(18, Math.max(map.getZoom(), 17)), { duration: 0.45 });
    },
    [geoCoordMap]
  );

  const handleZoomBy = useCallback((delta: number) => {
    const map = leafletMapRef.current;
    if (!map) return;
    if (delta > 0) {
      map.zoomIn();
    } else {
      map.zoomOut();
    }
  }, []);

  // Search & matching
  const searchLower = searchQuery.trim().toLowerCase();
  const matchingNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const n of safeNodes) {
      const st = resolvedGraph.nodeStates[n.id];
      if (!st) continue;
      if (statusFilter === 'online' && !st.isActiveFlow) continue;
      if (statusFilter === 'fault' && st.isActiveFlow) continue;
      if (!searchLower) {
        ids.add(n.id);
        continue;
      }
      const haystack = [
        n.label,
        n.subtitle,
        n.pppoeUsername,
        n.ipAddress,
        n.ponPort,
        n.uplinkInfo,
        n.notes,
        st.matchedCustomer?.id,
        st.matchedCustomer?.name,
        st.matchedCustomer?.pppoeUsername,
        st.matchedCustomer?.lastIpAddress,
        st.matchedOnt?.sn,
        st.matchedRouter?.name,
        st.matchedOlt?.name,
        st.statusLabel,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (haystack.includes(searchLower)) {
        ids.add(n.id);
      }
    }
    return ids;
  }, [safeNodes, resolvedGraph.nodeStates, statusFilter, searchLower]);

  // Actions
  const handleBuildAutoTopology = () => {
    if (!requireUnlockedEdit()) return;
    const starter = buildStarterTopologyFromLiveData({
      businessName,
      routers,
      oltDevices,
      customers,
      orientation,
    });
    hasAutoFittedInitiallyRef.current = true;
    onChangeTopology(starter);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setTimeout(() => fitCanvasToNodes(starter.nodes), 140);
    notify(
      `Topologi otomatis dibuat (${starter.nodes.length} node, ${starter.edges.length} jalur)`,
      'success'
    );
  };

  const handleConfirmResetTopology = async (rebuildAuto: boolean) => {
    if (!requireUnlockedEdit() || isResettingTopology) return;
    setIsResettingTopology(true);
    try {
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setConnectMode(false);
      setConnectSourceId(null);
      setAddNodeOnMapMode(false);
      setAddWaypointOnMapMode(false);
      hasAutoFittedInitiallyRef.current = false;

      if (onResetTopology) {
        await onResetTopology({ rebuildAuto });
      } else if (rebuildAuto) {
        handleBuildAutoTopology();
      } else {
        onChangeTopology({
          nodes: [],
          edges: [],
          orientation,
          updatedAt: new Date().toISOString(),
        });
        notify('Seluruh node & jalur topologi berhasil dihapus.', 'info');
      }

      if (rebuildAuto) {
        setTimeout(() => fitCanvasToNodes(), 160);
      }
      setResetModalStep(0);
      setResetConfirmChecked(false);
    } finally {
      setIsResettingTopology(false);
    }
  };

  const handleAutoArrange = () => {
    if (!requireUnlockedEdit()) return;
    const laidOut = autoLayoutTopology(safeTopology, orientation);
    onChangeTopology({ ...laidOut, updatedAt: new Date().toISOString() });
    setTimeout(() => fitCanvasToNodes(laidOut.nodes), 120);
    notify('Tata letak topologi dirapikan & peta disesuaikan', 'info');
  };

  const handleLocateMe = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify('Browser/perangkat ini tidak mendukung GPS lokasi.', 'warning');
      return;
    }
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 0);

        setMyGpsLocation({
          lat,
          lng,
          accuracy,
          updatedAt: Date.now(),
        });

        const map = leafletMapRef.current;
        if (map) {
          map.flyTo([lat, lng], Math.min(18, Math.max(map.getZoom(), 17)), { duration: 0.65 });
        }

        setIsLocatingGps(false);
        notify(
          `Lokasi GPS ditemukan: ${lat.toFixed(5)}, ${lng.toFixed(5)} (±${accuracy} m)`,
          'success'
        );
      },
      (err) => {
        setIsLocatingGps(false);
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Izin lokasi GPS ditolak. Aktifkan izin lokasi browser untuk menggunakan fitur ini.'
            : err.code === err.TIMEOUT
            ? 'Permintaan GPS timeout. Pastikan GPS perangkat aktif dan coba lagi.'
            : 'Gagal mendapatkan koordinat GPS perangkat.';
        notify(msg, 'error');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 }
    );
  }, [notify]);

  const handleFillFormWithCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify('Perangkat tidak mendukung GPS.', 'warning');
      return;
    }
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setNodeForm((prev) => ({
          ...prev,
          lat: String(lat),
          lng: String(lng),
        }));
        setIsLocatingGps(false);
        notify(`Koordinat GPS diisi: ${lat}, ${lng}`, 'success');
      },
      () => {
        setIsLocatingGps(false);
        notify('Gagal membaca koordinat GPS saat ini.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
    );
  };

  const openAddNodeModal = (preset?: Partial<NodeFormState>) => {
    if (!requireUnlockedEdit()) return;
    setCustomerSearchInForm('');
    setNodeForm({
      ...EMPTY_FORM,
      ...preset,
      editingId: null,
    });
    setNodeModalOpen(true);
  };

  const openEditNodeModal = (node: TopologyNode) => {
    if (!requireUnlockedEdit()) return;
    const incomingEdge = topology.edges.find((e) => e.targetId === node.id);
    setCustomerSearchInForm('');
    setNodeForm({
      editingId: node.id,
      type: node.type,
      label: node.label,
      subtitle: node.subtitle || '',
      parentId: incomingEdge?.sourceId || '',
      edgeLabel: incomingEdge?.label || '',
      cableType: incomingEdge?.cableType || 'FO Drop',
      sourcePort: incomingEdge?.sourcePort ? String(incomingEdge.sourcePort) : '',
      linkedRouterId: node.linkedRouterId || '',
      linkedOltId: node.linkedOltId || '',
      linkedCustomerId: node.linkedCustomerId || '',
      linkedOntId: node.linkedOntId || '',
      pppoeUsername: node.pppoeUsername || '',
      ipAddress: node.ipAddress || '',
      ponPort: node.ponPort || '',
      splitterPorts: node.splitterPorts ? String(node.splitterPorts) : '4',
      attenuationDbm:
        typeof node.attenuationDbm === 'number' ? String(node.attenuationDbm) : '',
      uplinkInfo: node.uplinkInfo || '',
      lat: isSingleLat(node.lat) ? String(node.lat) : '',
      lng: isSingleLng(node.lng) ? String(node.lng) : '',
      manualStatus: node.manualStatus || 'auto',
      notes: node.notes || '',
    });
    setNodeModalOpen(true);
  };

  const applyCustomerToForm = (customerId: string) => {
    const c = customers.find((item) => item.id === customerId);
    if (!c) {
      setNodeForm((prev) => ({
        ...prev,
        linkedCustomerId: '',
      }));
      return;
    }

    const matchedOntHit = findMatchingOntRecordForNode(
      {
        id: nodeForm.editingId || 'draft',
        type: nodeForm.type,
        label: c.name,
        x: 0,
        y: 0,
        linkedCustomerId: c.id,
        pppoeUsername: c.pppoeUsername,
        ipAddress: c.lastIpAddress || c.remoteAddress,
      },
      oltDevices,
      c
    );

    const ipAddr = c.lastIpAddress || c.remoteAddress || '';
    const pkgAndAddr = [
      c.packageName ? `Paket: ${c.packageName}` : null,
      c.address ? c.address : null,
    ]
      .filter(Boolean)
      .join(' · ');

    setNodeForm((prev) => ({
      ...prev,
      linkedCustomerId: c.id,
      label: c.name,
      pppoeUsername: c.pppoeUsername || '',
      ipAddress: ipAddr,
      subtitle: `${c.id}${c.packageName ? ` · ${c.packageName}` : ''}`,
      linkedRouterId: c.routerId || prev.linkedRouterId,
      linkedOltId: matchedOntHit?.olt?.id || prev.linkedOltId,
      linkedOntId: matchedOntHit?.ont?.id || prev.linkedOntId,
      ponPort: matchedOntHit?.ont?.ponPort || prev.ponPort,
      attenuationDbm:
        typeof matchedOntHit?.ont?.rxPowerDbm === 'number'
          ? matchedOntHit.ont.rxPowerDbm.toFixed(2)
          : prev.attenuationDbm,
      notes: pkgAndAddr || prev.notes,
    }));
  };

  const handleNodeClick = (node: TopologyNode) => {
    if (connectMode) {
      if (!requireUnlockedEdit()) return;
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        notify(`Pilih node tujuan setelah "${node.label}"`, 'info');
        return;
      }
      if (connectSourceId === node.id) {
        setConnectSourceId(null);
        return;
      }
      const alreadyExists = topology.edges.some(
        (e) =>
          (e.sourceId === connectSourceId && e.targetId === node.id) ||
          (e.sourceId === node.id && e.targetId === connectSourceId)
      );
      if (alreadyExists) {
        notify('Koneksi antara kedua node tersebut sudah ada.', 'warning');
        setConnectSourceId(null);
        return;
      }
      const srcNode = topology.nodes.find((n) => n.id === connectSourceId);
      const existingOut = topology.edges.filter((e) => e.sourceId === connectSourceId).length;
      const autoPort =
        srcNode &&
        (srcNode.type === 'splitter' ||
          srcNode.type === 'odp' ||
          srcNode.type === 'htb' ||
          srcNode.type === 'joint_box')
          ? existingOut + 1
          : undefined;
      const newEdge: TopologyEdge = {
        id: createTopologyUuid(),
        sourceId: connectSourceId,
        targetId: node.id,
        cableType: node.type === 'ont' ? 'FO Drop' : 'FO Trunk',
        ...(autoPort ? { sourcePort: autoPort, label: `Port ${autoPort}` } : {}),
        ...(node.ponPort ? { label: node.ponPort } : {}),
      };
      onChangeTopology({
        ...topology,
        edges: [...topology.edges, newEdge],
        updatedAt: new Date().toISOString(),
      });
      setConnectSourceId(null);
      setConnectMode(false);
      notify(`Terhubung: ${srcNode?.label || 'Sumber'} → ${node.label}`, 'success');
      return;
    }

    setSelectedEdgeId(null);
    setSelectedNodeId(node.id);
  };

  const handleSaveNodeForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireUnlockedEdit()) return;
    const cleanLabel =
      nodeForm.label.trim() || TOPOLOGY_NODE_META[nodeForm.type].defaultLabel;
    const parsedAtten =
      nodeForm.attenuationDbm.trim() !== '' &&
      Number.isFinite(Number(nodeForm.attenuationDbm.replace(',', '.')))
        ? Number(nodeForm.attenuationDbm.replace(',', '.'))
        : null;
    const parsedPorts =
      (nodeForm.type === 'splitter' ||
        nodeForm.type === 'odp' ||
        nodeForm.type === 'htb' ||
        nodeForm.type === 'joint_box') &&
      Number(nodeForm.splitterPorts) > 0
        ? Math.round(Number(nodeForm.splitterPorts))
        : undefined;
    const parsedLat =
      nodeForm.lat.trim() !== '' && Number.isFinite(Number(nodeForm.lat.replace(',', '.')))
        ? Number(nodeForm.lat.replace(',', '.'))
        : null;
    const parsedLng =
      nodeForm.lng.trim() !== '' && Number.isFinite(Number(nodeForm.lng.replace(',', '.')))
        ? Number(nodeForm.lng.replace(',', '.'))
        : null;
    const hasExplicitLatLng = isSingleLat(parsedLat) && isSingleLng(parsedLng);
    let cleanLat: number | null = hasExplicitLatLng ? parsedLat : null;
    let cleanLng: number | null = hasExplicitLatLng ? parsedLng : null;

    if (nodeForm.editingId) {
      const targetId = nodeForm.editingId;
      const nextNodes = topology.nodes.map((n) =>
        n.id === targetId
          ? {
              ...n,
              type: nodeForm.type,
              label: cleanLabel,
              subtitle: nodeForm.subtitle.trim() || undefined,
              linkedRouterId: nodeForm.linkedRouterId || undefined,
              linkedOltId: nodeForm.linkedOltId || undefined,
              linkedCustomerId: nodeForm.linkedCustomerId || undefined,
              linkedOntId: nodeForm.linkedOntId || undefined,
              pppoeUsername: nodeForm.pppoeUsername.trim() || undefined,
              ipAddress: nodeForm.ipAddress.trim() || undefined,
              ponPort: nodeForm.ponPort.trim() || undefined,
              splitterPorts: parsedPorts,
              attenuationDbm: parsedAtten,
              uplinkInfo: nodeForm.uplinkInfo.trim() || undefined,
              lat: cleanLat,
              lng: cleanLng,
              manualStatus: nodeForm.manualStatus === 'auto' ? undefined : nodeForm.manualStatus,
              notes: nodeForm.notes.trim() || undefined,
            }
          : n
      );

      let nextEdges = [...topology.edges];
      const existingParentEdge = nextEdges.find((edge) => edge.targetId === targetId);
      if (nodeForm.parentId && nodeForm.parentId !== targetId) {
        const portNum =
          Number(nodeForm.sourcePort) > 0 ? Math.round(Number(nodeForm.sourcePort)) : undefined;
        const edgeLabel =
          nodeForm.edgeLabel.trim() || (portNum ? `Port ${portNum}` : undefined);
        const cableType = nodeForm.cableType.trim() || 'FO Drop';
        if (existingParentEdge) {
          nextEdges = nextEdges.map((edge) =>
            edge.id === existingParentEdge.id
              ? {
                  ...edge,
                  sourceId: nodeForm.parentId,
                  sourcePort: portNum,
                  label: edgeLabel,
                  cableType,
                }
              : edge
          );
        } else {
          nextEdges.push({
            id: createTopologyUuid(),
            sourceId: nodeForm.parentId,
            targetId,
            sourcePort: portNum,
            label: edgeLabel,
            cableType,
          });
        }
      } else if (!nodeForm.parentId && existingParentEdge) {
        nextEdges = nextEdges.filter((edge) => edge.id !== existingParentEdge.id);
      }

      onChangeTopology({
        ...topology,
        nodes: nextNodes,
        edges: nextEdges,
        updatedAt: new Date().toISOString(),
      });
      setNodeModalOpen(false);
      setSelectedNodeId(targetId);
      onShowToast(`Node "${cleanLabel}" diperbarui`, 'success');
      return;
    }

    // Create new node positioned cleanly near GPS spawn, parent, or center of viewport
    const newId = createTopologyUuid();
    const parentNode = nodeForm.parentId
      ? topology.nodes.find((n) => n.id === nodeForm.parentId)
      : undefined;
    let spawnX = 120;
    let spawnY = 120;

    if (typeof nodeForm.spawnX === 'number' && typeof nodeForm.spawnY === 'number') {
      spawnX = Math.round(nodeForm.spawnX);
      spawnY = Math.round(nodeForm.spawnY);
    } else if (parentNode) {
      const siblingCount = topology.edges.filter((ed) => ed.sourceId === parentNode.id).length;
      if (orientation === 'horizontal') {
        spawnX = parentNode.x + 270;
        spawnY = parentNode.y + siblingCount * 116;
      } else {
        spawnX = parentNode.x + siblingCount * 244;
        spawnY = parentNode.y + 170;
      }
    } else if (leafletMapRef.current) {
      const center = leafletMapRef.current.getCenter();
      spawnX = Math.round(center.lng * 100000);
      spawnY = Math.round(center.lat * 100000);
    }

    // If user didn't enter explicit lat/lng when adding a node, position it at parent offset or current map center
    if (cleanLat === null || cleanLng === null) {
      if (parentNode) {
        const pGeo = geoCoordMap.get(parentNode.id);
        if (pGeo) {
          const siblingCount = topology.edges.filter((ed) => ed.sourceId === parentNode.id).length;
          const angle = (siblingCount * 0.85) % (Math.PI * 2);
          cleanLat = Number((pGeo.lat + Math.sin(angle) * 0.00022).toFixed(6));
          cleanLng = Number((pGeo.lng + Math.cos(angle) * 0.00025).toFixed(6));
        }
      } else if (leafletMapRef.current) {
        const center = leafletMapRef.current.getCenter();
        cleanLat = Number(center.lat.toFixed(6));
        cleanLng = Number(center.lng.toFixed(6));
      } else if (myGpsLocation) {
        cleanLat = myGpsLocation.lat;
        cleanLng = myGpsLocation.lng;
      }
    }

    const newNode: TopologyNode = {
      id: newId,
      type: nodeForm.type,
      label: cleanLabel,
      subtitle: nodeForm.subtitle.trim() || undefined,
      x: spawnX,
      y: spawnY,
      linkedRouterId: nodeForm.linkedRouterId || undefined,
      linkedOltId: nodeForm.linkedOltId || undefined,
      linkedCustomerId: nodeForm.linkedCustomerId || undefined,
      linkedOntId: nodeForm.linkedOntId || undefined,
      pppoeUsername: nodeForm.pppoeUsername.trim() || undefined,
      ipAddress: nodeForm.ipAddress.trim() || undefined,
      ponPort: nodeForm.ponPort.trim() || undefined,
      splitterPorts: parsedPorts,
      attenuationDbm: parsedAtten,
      uplinkInfo: nodeForm.uplinkInfo.trim() || undefined,
      lat: cleanLat,
      lng: cleanLng,
      manualStatus: nodeForm.manualStatus === 'auto' ? undefined : nodeForm.manualStatus,
      notes: nodeForm.notes.trim() || undefined,
    };

    const nextEdges = [...topology.edges];
    if (parentNode) {
      const siblingCount = topology.edges.filter((ed) => ed.sourceId === parentNode.id).length;
      const portNum =
        Number(nodeForm.sourcePort) > 0
          ? Math.round(Number(nodeForm.sourcePort))
          : parentNode.type === 'splitter' ||
            parentNode.type === 'odp' ||
            parentNode.type === 'htb' ||
            parentNode.type === 'joint_box'
          ? siblingCount + 1
          : undefined;
      nextEdges.push({
        id: createTopologyUuid(),
        sourceId: parentNode.id,
        targetId: newId,
        sourcePort: portNum,
        cableType: nodeForm.cableType.trim() || 'FO Drop',
        label:
          nodeForm.edgeLabel.trim() ||
          (portNum ? `Port ${portNum}` : nodeForm.ponPort.trim() || undefined),
      });
    }

    onChangeTopology({
      ...topology,
      nodes: [...topology.nodes, newNode],
      edges: nextEdges,
      updatedAt: new Date().toISOString(),
    });
    setNodeModalOpen(false);
    setSelectedNodeId(newId);
    notify(`Node "${cleanLabel}" ditambahkan ke peta`, 'success');
  };

  const handleDeleteNode = (nodeId: string) => {
    if (!requireUnlockedEdit()) return;
    const target = topology.nodes.find((n) => n.id === nodeId);
    onChangeTopology({
      ...topology,
      nodes: topology.nodes.filter((n) => n.id !== nodeId),
      edges: topology.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId),
      updatedAt: new Date().toISOString(),
    });
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    notify(`Node "${target?.label || nodeId}" dihapus`, 'info');
  };

  const handleDeleteEdge = (edgeId: string) => {
    if (!requireUnlockedEdit()) return;
    onChangeTopology({
      ...topology,
      edges: topology.edges.filter((e) => e.id !== edgeId),
      updatedAt: new Date().toISOString(),
    });
    setSelectedEdgeId(null);
    setEdgeModalOpen(false);
    notify('Koneksi jalur dihapus', 'info');
  };

  const getGeoWaypointsForEdge = useCallback(
    (edge: TopologyEdge): Array<{ lat: number; lng: number }> => {
      const srcGeo = geoCoordMap.get(edge.sourceId);
      const dstGeo = geoCoordMap.get(edge.targetId);
      const rawWps = edge.waypoints || [];
      return rawWps.map((wp, idx) => {
        if (isSingleLat(wp.lat) && isSingleLng(wp.lng)) {
          return { lat: wp.lat, lng: wp.lng };
        }
        const t = (idx + 1) / (rawWps.length + 1);
        const sLat = srcGeo?.lat ?? DEFAULT_TOPOLOGY_MAP_CENTER.lat;
        const sLng = srcGeo?.lng ?? DEFAULT_TOPOLOGY_MAP_CENTER.lng;
        const dLat = dstGeo?.lat ?? DEFAULT_TOPOLOGY_MAP_CENTER.lat;
        const dLng = dstGeo?.lng ?? DEFAULT_TOPOLOGY_MAP_CENTER.lng;
        return {
          lat: Number((sLat + (dLat - sLat) * t).toFixed(6)),
          lng: Number((sLng + (dLng - sLng) * t).toFixed(6)),
        };
      });
    },
    [geoCoordMap]
  );

  const handleAddEdgeWaypoint = (edgeId: string) => {
    if (!requireUnlockedEdit()) return;
    const edge = topology.edges.find((ed) => ed.id === edgeId);
    if (!edge) return;
    const srcGeo = geoCoordMap.get(edge.sourceId);
    const dstGeo = geoCoordMap.get(edge.targetId);
    if (!srcGeo || !dstGeo) return;

    const existingGeoWps = getGeoWaypointsForEdge(edge);
    const lastPt =
      existingGeoWps.length > 0 ? existingGeoWps[existingGeoWps.length - 1] : srcGeo;
    const midLat = Number(
      ((lastPt.lat + dstGeo.lat) / 2 + (existingGeoWps.length % 2 === 0 ? 0.00014 : -0.00014)).toFixed(6)
    );
    const midLng = Number(((lastPt.lng + dstGeo.lng) / 2).toFixed(6));

    const updatedWps: TopologyWaypoint[] = [
      ...existingGeoWps.map((p) => ({
        x: Math.round(p.lng * 100000),
        y: Math.round(p.lat * 100000),
        lat: p.lat,
        lng: p.lng,
      })),
      {
        x: Math.round(midLng * 100000),
        y: Math.round(midLat * 100000),
        lat: midLat,
        lng: midLng,
      },
    ];

    onChangeTopology({
      ...topology,
      edges: topology.edges.map((ed) =>
        ed.id === edgeId ? { ...ed, waypoints: updatedWps } : ed
      ),
      updatedAt: new Date().toISOString(),
    });
    notify('Titik belok ditambahkan. Geser pin biru di peta untuk mengikuti jalan.', 'info');
  };

  const handleRemoveLastEdgeWaypoint = (edgeId: string) => {
    if (!requireUnlockedEdit()) return;
    onChangeTopology({
      ...topology,
      edges: topology.edges.map((ed) => {
        if (ed.id !== edgeId) return ed;
        const wps = [...(ed.waypoints || [])];
        wps.pop();
        return { ...ed, waypoints: wps.length > 0 ? wps : undefined };
      }),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleResetEdgeWaypoints = (edgeId: string) => {
    if (!requireUnlockedEdit()) return;
    setAddWaypointOnMapMode(false);
    onChangeTopology({
      ...topology,
      edges: topology.edges.map((ed) =>
        ed.id === edgeId ? { ...ed, waypoints: undefined } : ed
      ),
      updatedAt: new Date().toISOString(),
    });
    notify('Titik belok jalur direset ke garis langsung', 'info');
  };

  const openEditEdgeModal = (edge: TopologyEdge) => {
    if (!requireUnlockedEdit()) return;
    setEdgeForm({
      id: edge.id,
      label: edge.label || '',
      cableType: edge.cableType || 'FO Drop',
      sourcePort: edge.sourcePort ? String(edge.sourcePort) : '',
      attenuationDbm:
        typeof edge.attenuationDbm === 'number' ? String(edge.attenuationDbm) : '',
    });
    setEdgeModalOpen(true);
  };

  const handleSaveEdgeForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireUnlockedEdit()) return;
    const portNum =
      Number(edgeForm.sourcePort) > 0 ? Math.round(Number(edgeForm.sourcePort)) : undefined;
    const atten =
      edgeForm.attenuationDbm.trim() !== '' &&
      Number.isFinite(Number(edgeForm.attenuationDbm.replace(',', '.')))
        ? Number(edgeForm.attenuationDbm.replace(',', '.'))
        : null;
    onChangeTopology({
      ...topology,
      edges: topology.edges.map((ed) =>
        ed.id === edgeForm.id
          ? {
              ...ed,
              label: edgeForm.label.trim() || undefined,
              cableType: edgeForm.cableType.trim() || 'FO Drop',
              sourcePort: portNum,
              attenuationDbm: atten,
            }
          : ed
      ),
      updatedAt: new Date().toISOString(),
    });
    setEdgeModalOpen(false);
    notify('Detail jalur koneksi diperbarui', 'success');
  };

  // Helper: list of PON ports for selected OLT in form
  const availableFormPonPorts = useMemo(() => {
    const olt = oltDevices.find((o) => o.id === nodeForm.linkedOltId);
    if (!olt) return [] as string[];
    const set = new Set<string>();
    for (const p of olt.ponPorts || []) if (p.portName) set.add(p.portName);
    for (const ont of olt.ontList || []) if (ont.ponPort) set.add(ont.ponPort);
    return Array.from(set);
  }, [oltDevices, nodeForm.linkedOltId]);

  const availableFormOnts = useMemo(() => {
    const list: Array<{ olt: OltDevice; ont: OltOntRecord }> = [];
    const oltsToCheck = nodeForm.linkedOltId
      ? oltDevices.filter((o) => o.id === nodeForm.linkedOltId)
      : oltDevices;
    for (const olt of oltsToCheck) {
      for (const ont of olt.ontList || []) {
        list.push({ olt, ont });
      }
    }
    return list;
  }, [oltDevices, nodeForm.linkedOltId]);

  const filteredFormCustomers = useMemo(() => {
    const q = customerSearchInForm.trim().toLowerCase();
    const sorted = [...customers].sort((a, b) => a.name.localeCompare(b.name, 'id'));
    if (!q) return sorted.slice(0, 80);
    return sorted
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.pppoeUsername || '').toLowerCase().includes(q) ||
          (c.lastIpAddress || '').toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [customers, customerSearchInForm]);

  const formLiveCustomerPreview = useMemo(() => {
    if (!nodeForm.linkedCustomerId) return null;
    const c = customers.find((item) => item.id === nodeForm.linkedCustomerId);
    if (!c) return null;
    const ontHit = findMatchingOntRecordForNode(
      {
        id: nodeForm.editingId || 'preview',
        type: nodeForm.type,
        label: c.name,
        x: 0,
        y: 0,
        linkedCustomerId: c.id,
        linkedOltId: nodeForm.linkedOltId || undefined,
        linkedOntId: nodeForm.linkedOntId || undefined,
        pppoeUsername: c.pppoeUsername,
        ipAddress: c.lastIpAddress || c.remoteAddress,
      },
      oltDevices,
      c
    );
    const isIsolated = c.mikrotikStatus === 'Isolir';
    const isOffline = c.mikrotikStatus === 'Non Aktif';
    const ont = ontHit?.ont;
    const isOntLos =
      ont?.status === 'Tidak Aktif' &&
      (ont.inactiveReason === 'LOS' || ont.inactiveReason === 'Power Off' || ont.inactiveReason === 'Dying Gasp');
    const isOntDown = ont?.status === 'Tidak Aktif';
    const statusText = isIsolated
      ? 'Terisolir'
      : isOntLos
      ? `${ont?.inactiveReason || 'LOS'} / Kabel Putus`
      : isOffline || isOntDown
      ? 'Non Aktif / Offline'
      : 'Aktif / Online';
    const badgeCls =
      isIsolated || isOffline || isOntDown
        ? 'bg-red-50 text-red-700 border-red-200'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200';
    return { customer: c, ontHit, statusText, badgeCls };
  }, [
    nodeForm.linkedCustomerId,
    nodeForm.editingId,
    nodeForm.type,
    nodeForm.linkedOltId,
    nodeForm.linkedOntId,
    customers,
    oltDevices,
  ]);

  const selectedResolvedNode: ResolvedTopologyNode | null = selectedNodeId
    ? resolvedGraph.nodeStates[selectedNodeId] || null
    : null;

  const selectedResolvedEdge: ResolvedTopologyEdge | null = selectedEdgeId
    ? resolvedGraph.edgeStates[selectedEdgeId] || null
    : null;

  const searchHits = useMemo(() => {
    if (!searchLower) return [] as ResolvedTopologyNode[];
    return safeNodes
      .filter((n) => matchingNodeIds.has(n.id))
      .map((n) => resolvedGraph.nodeStates[n.id])
      .filter(Boolean)
      .slice(0, 6);
  }, [searchLower, safeNodes, matchingNodeIds, resolvedGraph.nodeStates]);

  // Keep fresh interaction state accessible inside Leaflet native event listeners
  const mapInteractionRef = useRef({
    addNodeOnMapMode,
    addWaypointOnMapMode,
    selectedEdgeId,
    canEdit,
    isEditLocked,
    connectMode,
    geoCoordMap,
    safeTopology,
    handleNodeClick,
    openAddNodeModal,
    getGeoWaypointsForEdge,
    onChangeTopology,
    onShowToast: notify,
  });

  mapInteractionRef.current = {
    addNodeOnMapMode,
    addWaypointOnMapMode,
    selectedEdgeId,
    canEdit,
    isEditLocked,
    connectMode,
    geoCoordMap,
    safeTopology,
    handleNodeClick,
    openAddNodeModal,
    getGeoWaypointsForEdge,
    onChangeTopology,
    onShowToast: notify,
  };

  const hasMapNodes = safeNodes.length > 0;

  // 1. Initialize Leaflet Map instance when map container mounts
  useEffect(() => {
    if (!hasMapNodes) {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
      baseLayerRef.current = null;
      labelsLayerRef.current = null;
      edgesLayerGroupRef.current = null;
      markersLayerGroupRef.current = null;
      waypointsLayerGroupRef.current = null;
      gpsLayerGroupRef.current = null;
      hasAutoFittedInitiallyRef.current = false;
      return;
    }

    const container = mapContainerRef.current;
    if (!container || leafletMapRef.current) return;

    const map = L.map(container, {
      center: [DEFAULT_TOPOLOGY_MAP_CENTER.lat, DEFAULT_TOPOLOGY_MAP_CENTER.lng],
      zoom: 16,
      minZoom: 4,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: false,
    });

    map.attributionControl?.setPrefix(false);

    edgesLayerGroupRef.current = L.layerGroup().addTo(map);
    markersLayerGroupRef.current = L.layerGroup().addTo(map);
    waypointsLayerGroupRef.current = L.layerGroup().addTo(map);
    gpsLayerGroupRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setCurrentMapZoom(map.getZoom());
      map.invalidateSize({ animate: false });
      window.setTimeout(() => {
        if (leafletMapRef.current === map) {
          map.invalidateSize({ animate: false });
        }
      }, 60);
    });

    map.on('moveend', () => {
      map.invalidateSize({ animate: false });
    });

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const ctx = mapInteractionRef.current;
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));

      if (ctx.addNodeOnMapMode && ctx.canEdit) {
        if (ctx.isEditLocked) {
          ctx.onShowToast('Mode edit terkunci. Buka kunci terlebih dahulu untuk menambah node.', 'warning');
          return;
        }
        setAddNodeOnMapMode(false);
        ctx.openAddNodeModal({
          type: 'odp',
          lat: String(lat),
          lng: String(lng),
        });
        return;
      }

      if (ctx.addWaypointOnMapMode && ctx.selectedEdgeId && ctx.canEdit) {
        if (ctx.isEditLocked) {
          ctx.onShowToast('Mode edit terkunci. Buka kunci terlebih dahulu untuk mengubah titik belok.', 'warning');
          return;
        }
        const edge = ctx.safeTopology.edges.find((ed) => ed.id === ctx.selectedEdgeId);
        if (edge) {
          const srcGeo = ctx.geoCoordMap.get(edge.sourceId);
          const dstGeo = ctx.geoCoordMap.get(edge.targetId);
          if (srcGeo && dstGeo) {
            const existingGeoWps = ctx.getGeoWaypointsForEdge(edge);
            const pathPoints = [srcGeo, ...existingGeoWps, dstGeo];
            const insertAt = findNearestSegmentInsertionIndex(pathPoints, { lat, lng });
            const nextWps = [...existingGeoWps];
            nextWps.splice(insertAt, 0, { lat, lng });

            ctx.onChangeTopology({
              ...ctx.safeTopology,
              edges: ctx.safeTopology.edges.map((ed) =>
                ed.id === edge.id
                  ? {
                      ...ed,
                      waypoints: nextWps.map((p) => ({
                        x: Math.round(p.lng * 100000),
                        y: Math.round(p.lat * 100000),
                        lat: p.lat,
                        lng: p.lng,
                      })),
                    }
                  : ed
              ),
              updatedAt: new Date().toISOString(),
            });
            ctx.onShowToast('Titik belok ditambahkan di jalan yang diklik.', 'success');
            return;
          }
        }
      }

      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    });

    leafletMapRef.current = map;

    const triggerInvalidate = () => {
      map.invalidateSize({ animate: false });
    };

    const t1 = window.setTimeout(triggerInvalidate, 80);
    const t2 = window.setTimeout(triggerInvalidate, 280);
    window.addEventListener('resize', triggerInvalidate);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      ro.observe(container);
    }

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', triggerInvalidate);
      ro?.disconnect();
      map.remove();
      leafletMapRef.current = null;
      baseLayerRef.current = null;
      labelsLayerRef.current = null;
      edgesLayerGroupRef.current = null;
      markersLayerGroupRef.current = null;
      waypointsLayerGroupRef.current = null;
      gpsLayerGroupRef.current = null;
    };
  }, [hasMapNodes]);

  // 2. Ensure invalidateSize runs whenever layout shifts (fullscreen / inspector / node count)
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return;
    map.invalidateSize({ animate: false });
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    const t2 = window.setTimeout(() => map.invalidateSize({ animate: false }), 320);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isFullscreen, isNativeFullscreen, selectedNodeId, selectedEdgeId, safeNodes.length]);

  // 3. Center map cleanly at Zoom Level 16 whenever user opens the Topologi menu
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map || safeNodes.length === 0) return;
    if (!hasAutoFittedInitiallyRef.current) {
      hasAutoFittedInitiallyRef.current = true;
      const timer = window.setTimeout(() => {
        map.invalidateSize({ animate: false });
        const latLngs: [number, number][] = [];
        for (const n of safeNodes) {
          const g = geoCoordMap.get(n.id);
          if (g) latLngs.push([g.lat, g.lng]);
        }
        let targetCenter: [number, number] = [
          DEFAULT_TOPOLOGY_MAP_CENTER.lat,
          DEFAULT_TOPOLOGY_MAP_CENTER.lng,
        ];
        if (latLngs.length === 1) {
          targetCenter = latLngs[0];
        } else if (latLngs.length > 1) {
          const bounds = L.latLngBounds(latLngs);
          if (bounds.isValid()) {
            const c = bounds.getCenter();
            targetCenter = [c.lat, c.lng];
          }
        }
        map.setView(targetCenter, 16, { animate: false });
        setCurrentMapZoom(16);
      }, 100);
      return () => window.clearTimeout(timer);
    }
  }, [safeNodes, geoCoordMap]);

  // 4. Sync Satellite / Street Base Tile Layer & Optional Place Labels + Auto Fallback
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return;

    let cancelled = false;
    let loadedTiles = 0;
    let consecutiveTileErrors = 0;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }
    if (labelsLayerRef.current) {
      map.removeLayer(labelsLayerRef.current);
      labelsLayerRef.current = null;
    }

    if (mapBaseStyle === 'satellite') {
      const satLayer = L.tileLayer(ESRI_SATELLITE_URL, {
        attribution: 'Esri World Imagery',
        minZoom: 4,
        maxZoom: 18,
        maxNativeZoom: 17,
        keepBuffer: 4,
        updateWhenIdle: false,
        updateWhenZooming: false,
      });

      satLayer.on('tileload', () => {
        loadedTiles += 1;
        consecutiveTileErrors = 0;
      });

      satLayer.on('tileerror', () => {
        if (cancelled) return;
        consecutiveTileErrors += 1;
        if (consecutiveTileErrors >= 4 || (consecutiveTileErrors >= 2 && loadedTiles === 0)) {
          cancelled = true;
          setSatelliteAutoFallback(true);
          setMapBaseStyle('street');
          mapInteractionRef.current.onShowToast(
            'Tile satelit gagal dimuat, beralih otomatis ke Peta Jalan (OpenStreetMap).',
            'warning'
          );
        }
      });

      satLayer.addTo(map);
      baseLayerRef.current = satLayer;

      if (showMapLabels) {
        labelsLayerRef.current = L.tileLayer(ESRI_LABELS_URL, {
          minZoom: 4,
          maxZoom: 18,
          maxNativeZoom: 17,
          opacity: 0.85,
          pane: 'overlayPane',
        }).addTo(map);
      }
    } else {
      baseLayerRef.current = L.tileLayer(OSM_STREET_URL, {
        attribution: '&copy; OpenStreetMap',
        minZoom: 4,
        maxZoom: 18,
        maxNativeZoom: 18,
        keepBuffer: 4,
        updateWhenIdle: false,
        updateWhenZooming: false,
      }).addTo(map);
    }

    const timer = window.setTimeout(() => {
      if (!cancelled && leafletMapRef.current === map) {
        map.invalidateSize({ animate: false });
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mapBaseStyle, showMapLabels, hasMapNodes]);

  // 5. Render Cable Polylines + Animated Signal Flow + Fault Badges
  useEffect(() => {
    const map = leafletMapRef.current;
    const layerGroup = edgesLayerGroupRef.current;
    if (!map || !layerGroup) return;
    layerGroup.clearLayers();

    for (const edge of safeEdges) {
      const srcGeo = geoCoordMap.get(edge.sourceId);
      const dstGeo = geoCoordMap.get(edge.targetId);
      if (!srcGeo || !dstGeo) continue;

      const resolved = resolvedGraph.edgeStates[edge.id];
      const active = resolved?.isActiveFlow ?? true;
      const isWarning = resolved?.health === 'warning';
      const isSelected = selectedEdgeId === edge.id;
      const dimmed =
        (statusFilter !== 'all' || Boolean(searchLower)) &&
        !matchingNodeIds.has(edge.sourceId) &&
        !matchingNodeIds.has(edge.targetId);

      const wpPoints = getGeoWaypointsForEdge(edge);
      const latlngs: L.LatLngExpression[] = [
        [srcGeo.lat, srcGeo.lng],
        ...wpPoints.map((p) => [p.lat, p.lng] as [number, number]),
        [dstGeo.lat, dstGeo.lng],
      ];

      const strokeColor = !active ? '#ef4444' : isWarning ? '#f59e0b' : '#10b981';

      // Wide invisible hit-target polyline for effortless mobile tapping
      const hitLine = L.polyline(latlngs, {
        color: '#000000',
        weight: 18,
        opacity: 0.01,
        interactive: true,
      });
      hitLine.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        setSelectedNodeId(null);
        setSelectedEdgeId(edge.id);
      });
      hitLine.addTo(layerGroup);

      // Selected glow halo
      if (isSelected) {
        L.polyline(latlngs, {
          color: '#38bdf8',
          weight: 9,
          opacity: 0.55,
          interactive: false,
        }).addTo(layerGroup);
      }

      // Base cable line
      const baseLine = L.polyline(latlngs, {
        color: strokeColor,
        weight: isSelected ? 5 : active ? 3.5 : 3,
        opacity: dimmed ? 0.25 : active ? 0.92 : 0.95,
        dashArray: active ? undefined : '8 6',
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      });
      baseLine.addTo(layerGroup);

      // Animated light flow overlay for active fiber lines
      if (active && !dimmed) {
        L.polyline(latlngs, {
          color: isWarning ? '#fef08a' : '#6ee7b7',
          weight: isSelected ? 3 : 2,
          opacity: 0.95,
          className: 'topo-map-fiber-flow',
          interactive: false,
        }).addTo(layerGroup);
      }

      // Compute visual midpoint along polyline vertices
      const midIdx = Math.floor(latlngs.length / 2);
      const ptA = latlngs[Math.max(0, midIdx - 1)] as [number, number];
      const ptB = latlngs[Math.min(latlngs.length - 1, midIdx)] as [number, number];
      const midLat = (ptA[0] + ptB[0]) / 2;
      const midLng = (ptA[1] + ptB[1]) / 2;

      if (!active && !dimmed) {
        const faultMarker = L.marker([midLat, midLng], {
          interactive: true,
          icon: L.divIcon({
            className: 'topo-leaflet-marker-wrap',
            iconSize: [20, 20],
            iconAnchor: [10, 10],
            html: `<div style="width:20px;height:20px;border-radius:9999px;background:#dc2626;border:2px solid #ffffff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,0.45);">✕</div>`,
          }),
        });
        faultMarker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          setSelectedNodeId(null);
          setSelectedEdgeId(edge.id);
        });
        faultMarker.addTo(layerGroup);
      }

      const labelText = [
        edge.label,
        edge.cableType && edge.cableType !== 'FO Drop' ? edge.cableType : null,
        typeof edge.attenuationDbm === 'number'
          ? `${edge.attenuationDbm.toFixed(1)} dBm`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');

      if (labelText && !dimmed) {
        hitLine.bindTooltip(escapeHtml(labelText), {
          direction: 'center',
          permanent: isSelected,
          opacity: 0.94,
          className: 'text-[10px] font-mono font-semibold',
        });
      }
    }
  }, [
    safeEdges,
    geoCoordMap,
    getGeoWaypointsForEdge,
    resolvedGraph.edgeStates,
    selectedEdgeId,
    statusFilter,
    searchLower,
    matchingNodeIds,
    hasMapNodes,
  ]);

  // 6. Render Waypoint Handles for Selected Edge (draggable only when unlocked)
  useEffect(() => {
    const map = leafletMapRef.current;
    const layerGroup = waypointsLayerGroupRef.current;
    if (!map || !layerGroup) return;
    layerGroup.clearLayers();

    if (!selectedEdgeId || !canEdit || isEditLocked) return;
    const edge = safeEdges.find((ed) => ed.id === selectedEdgeId);
    if (!edge) return;

    const geoWps = getGeoWaypointsForEdge(edge);
    geoWps.forEach((wp, wpIdx) => {
      const handle = L.marker([wp.lat, wp.lng], {
        draggable: true,
        zIndexOffset: 700,
        icon: L.divIcon({
          className: 'topo-leaflet-marker-wrap',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
          html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0284c7;border:2.5px solid #ffffff;color:#ffffff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.45);cursor:move;">${wpIdx + 1}</div>`,
        }),
      });

      handle.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
      });

      handle.on('dragend', () => {
        const ctx = mapInteractionRef.current;
        if (ctx.isEditLocked || !ctx.canEdit) return;
        const nextLatLng = handle.getLatLng();
        const latestEdge = ctx.safeTopology.edges.find((ed) => ed.id === edge.id);
        if (!latestEdge) return;

        const baseGeoWps = ctx.getGeoWaypointsForEdge(latestEdge);
        baseGeoWps[wpIdx] = {
          lat: Number(nextLatLng.lat.toFixed(6)),
          lng: Number(nextLatLng.lng.toFixed(6)),
        };

        ctx.onChangeTopology({
          ...ctx.safeTopology,
          edges: ctx.safeTopology.edges.map((ed) =>
            ed.id === edge.id
              ? {
                  ...ed,
                  waypoints: baseGeoWps.map((p) => ({
                    x: Math.round(p.lng * 100000),
                    y: Math.round(p.lat * 100000),
                    lat: p.lat,
                    lng: p.lng,
                  })),
                }
              : ed
          ),
          updatedAt: new Date().toISOString(),
        });
      });

      handle.addTo(layerGroup);
    });
  }, [selectedEdgeId, canEdit, isEditLocked, safeEdges, getGeoWaypointsForEdge, hasMapNodes]);

  // 7. Render Device Markers on Satellite Map
  useEffect(() => {
    const map = leafletMapRef.current;
    const layerGroup = markersLayerGroupRef.current;
    if (!map || !layerGroup) return;
    layerGroup.clearLayers();

    for (const node of safeNodes) {
      const geo = geoCoordMap.get(node.id);
      const st = resolvedGraph.nodeStates[node.id];
      if (!geo || !st) continue;

      const vis = getHealthVisual(st.health);
      const isSelected = selectedNodeId === node.id;
      const isConnectSrc = connectSourceId === node.id;
      const dimmed =
        (statusFilter !== 'all' || Boolean(searchLower)) && !matchingNodeIds.has(node.id);

      const rxBadge =
        typeof st.rxPowerDbm === 'number' && !Number.isNaN(st.rxPowerDbm)
          ? `${st.rxPowerDbm.toFixed(1)} dBm`
          : !st.isActiveFlow && st.offlineSinceAt
          ? formatTimeOnlyIndo(st.offlineSinceAt)
          : '';

      const safeTitle = escapeHtml(node.label);
      const safeTypeLabel = escapeHtml(getTopologyNodeMeta(node.type).shortLabel);
      const safeRx = rxBadge ? escapeHtml(rxBadge) : '';
      const ringStyle = isConnectSrc
        ? 'box-shadow:0 0 0 3px #10b981, 0 4px 12px rgba(0,0,0,0.55);'
        : isSelected
        ? 'box-shadow:0 0 0 3px #38bdf8, 0 4px 12px rgba(0,0,0,0.55);'
        : 'box-shadow:0 3px 10px rgba(0,0,0,0.5);';

      const markerHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;opacity:${
          dimmed ? '0.28' : '1'
        };transform:${isSelected ? 'scale(1.06)' : 'scale(1)'};transition:transform 0.12s ease;">
          <div style="width:32px;height:32px;border-radius:9999px;background:${
            vis.pinHex
          };border:2.5px solid #ffffff;color:#ffffff;display:flex;align-items:center;justify-content:center;${ringStyle}">
            ${getLeafletDeviceSvg(node.type)}
          </div>
          <div style="margin-top:3px;padding:2px 6px;border-radius:6px;background:rgba(15,23,42,0.92);border:1px solid ${
            vis.ringHex
          };color:#f8fafc;font-size:10.5px;font-weight:700;line-height:1.2;white-space:nowrap;max-width:146px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 2px 6px rgba(0,0,0,0.45);">
            <span style="color:${vis.ringHex};font-size:9px;font-weight:800;margin-right:3px;">${safeTypeLabel}</span>${safeTitle}${
              safeRx
                ? ` <span style="color:${
                    !st.isActiveFlow ? '#fca5a5' : '#6ee7b7'
                  };font-family:monospace;font-size:9.5px;margin-left:3px;">${safeRx}</span>`
                : ''
            }
          </div>
        </div>
      `;

      const canDragPin =
        canEdit &&
        !isEditLocked &&
        !connectMode &&
        !addNodeOnMapMode &&
        !addWaypointOnMapMode;

      const marker = L.marker([geo.lat, geo.lng], {
        draggable: canDragPin,
        zIndexOffset: isSelected ? 650 : st.isActiveFlow ? 250 : 400,
        icon: L.divIcon({
          className: 'topo-leaflet-marker-wrap',
          iconSize: [140, 56],
          iconAnchor: [70, 16],
          html: markerHtml,
        }),
      });

      marker.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        mapInteractionRef.current.handleNodeClick(node);
      });

      marker.on('dragend', () => {
        const ctx = mapInteractionRef.current;
        if (ctx.isEditLocked || !ctx.canEdit) return;
        const pos = marker.getLatLng();
        const nextLat = Number(pos.lat.toFixed(6));
        const nextLng = Number(pos.lng.toFixed(6));
        ctx.onChangeTopology({
          ...ctx.safeTopology,
          nodes: ctx.safeTopology.nodes.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  lat: nextLat,
                  lng: nextLng,
                  x: Math.round(nextLng * 100000),
                  y: Math.round(nextLat * 100000),
                }
              : n
          ),
          updatedAt: new Date().toISOString(),
        });
        ctx.onShowToast(
          `Lokasi GPS "${node.label}" disimpan (${nextLat.toFixed(5)}, ${nextLng.toFixed(5)})`,
          'success'
        );
      });

      marker.addTo(layerGroup);
    }
  }, [
    safeNodes,
    geoCoordMap,
    resolvedGraph.nodeStates,
    selectedNodeId,
    connectSourceId,
    connectMode,
    isEditLocked,
    canEdit,
    addNodeOnMapMode,
    addWaypointOnMapMode,
    statusFilter,
    searchLower,
    matchingNodeIds,
    nowTick,
    hasMapNodes,
  ]);

  // 8. Render "Lokasi Saya" GPS Beacon on Map
  useEffect(() => {
    const map = leafletMapRef.current;
    const layerGroup = gpsLayerGroupRef.current;
    if (!map || !layerGroup) return;
    layerGroup.clearLayers();

    if (!myGpsLocation) return;

    L.circle([myGpsLocation.lat, myGpsLocation.lng], {
      radius: Math.max(8, Math.min(200, myGpsLocation.accuracy || 20)),
      color: '#0284c7',
      fillColor: '#38bdf8',
      fillOpacity: 0.18,
      weight: 1.5,
      interactive: false,
    }).addTo(layerGroup);

    const gpsMarker = L.marker([myGpsLocation.lat, myGpsLocation.lng], {
      zIndexOffset: 800,
      icon: L.divIcon({
        className: 'topo-leaflet-marker-wrap',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
          <span style="position:absolute;width:24px;height:24px;border-radius:9999px;background:rgba(14,165,233,0.4);" class="animate-ping"></span>
          <span style="width:14px;height:14px;border-radius:9999px;background:#0284c7;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.45);"></span>
        </div>`,
      }),
    });

    gpsMarker.bindTooltip(
      `Lokasi Saya (${myGpsLocation.lat.toFixed(5)}, ${myGpsLocation.lng.toFixed(5)} · ±${
        myGpsLocation.accuracy
      } m)`,
      { direction: 'top', offset: [0, -10] }
    );
    gpsMarker.addTo(layerGroup);
  }, [myGpsLocation, hasMapNodes]);

  return (
    <div
      ref={fullscreenWrapperRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 w-screen h-screen theme-app-bg p-2 sm:p-3 flex flex-col gap-2 min-w-0 max-w-full overflow-hidden'
          : 'space-y-2 sm:space-y-2.5 min-w-0 max-w-full'
      }
    >
      {/* IN-FULLSCREEN TOAST OVERLAY (visible even inside browser native Fullscreen API) */}
      {isFullscreen && fsToast && (
        <div className="pointer-events-none fixed top-3 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-24px)] max-w-md flex justify-center">
          <div
            className={`pointer-events-auto px-3.5 py-2 rounded-xl border shadow-xl text-xs font-semibold flex items-center gap-2 ${
              fsToast.type === 'error'
                ? 'bg-red-600 border-red-500 text-white'
                : fsToast.type === 'warning'
                ? 'bg-amber-500 border-amber-400 text-slate-950'
                : fsToast.type === 'success'
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-slate-900 border-slate-700 text-white'
            }`}
          >
            <span className="break-words">{fsToast.text}</span>
          </div>
        </div>
      )}
      {/* COMPACT HEADER & LIVE STATUS SUMMARY */}
      <div
        className={`bg-white rounded-xl border border-slate-200 p-2 sm:p-2.5 space-y-2 min-w-0 ${
          isFullscreen ? 'shrink-0 max-h-[34vh] overflow-y-auto sm:max-h-none sm:overflow-visible' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg theme-accent-soft border flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                  Peta Satelit Topologi Jaringan
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {resolvedGraph.summary.totalNodes} Node ·{' '}
                  <strong className="text-emerald-600">{resolvedGraph.summary.onlineCount} Online</strong>
                  {resolvedGraph.summary.warningCount > 0 && (
                    <>
                      {' '}
                      · <strong className="text-amber-600">{resolvedGraph.summary.warningCount} Warning</strong>
                    </>
                  )}
                  {resolvedGraph.summary.faultCount > 0 && (
                    <>
                      {' '}
                      · <strong className="text-red-600">{resolvedGraph.summary.faultCount} Putus/LOS</strong>
                    </>
                  )}
                </span>
                {/* Sync Status Badge + Manual Refresh */}
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-semibold ${
                    syncStatus === 'syncing'
                      ? 'bg-sky-50 border-sky-200 text-sky-700'
                      : syncStatus === 'offline'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : syncStatus === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  }`}
                >
                  {syncStatus === 'syncing' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : syncStatus === 'offline' ? (
                    <CloudOff className="w-3 h-3" />
                  ) : syncStatus === 'error' ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : (
                    <Cloud className="w-3 h-3" />
                  )}
                  <span>
                    {syncStatus === 'syncing'
                      ? 'Sinkronisasi...'
                      : syncStatus === 'offline'
                      ? 'Offline (Antre Sync)'
                      : syncStatus === 'error'
                      ? 'Gagal Sync DB'
                      : 'Supabase Realtime'}
                  </span>
                </span>
              </div>
              <p className="hidden sm:block text-[11px] text-slate-500 truncate">
                Peta satelit interaktif ISP → MikroTik → OLT / HTB → Splitter / ODP → ONT Pelanggan (geser pin &amp; belokkan kabel mengikuti jalan)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto justify-start sm:justify-end">
            {onRefreshTopology && (
              <button
                type="button"
                onClick={onRefreshTopology}
                title="Muat ulang data topologi dari database"
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={handleToggleEditLock}
                  title={
                    isEditLocked
                      ? 'Mode edit & geser pin sedang terkunci. Klik untuk membuka kunci.'
                      : 'Mode edit & geser pin terbuka. Klik untuk mengunci agar tidak tergeser.'
                  }
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                    isEditLocked
                      ? 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-900'
                      : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {isEditLocked ? (
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isEditLocked ? 'Terkunci · Buka' : 'Terbuka · Kunci'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddNodeModal()}
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg theme-btn-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    isEditLocked ? 'opacity-65' : ''
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Node</span>
                </button>
                {safeNodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!requireUnlockedEdit()) return;
                      setAddNodeOnMapMode((v) => !v);
                      setAddWaypointOnMapMode(false);
                      setConnectMode(false);
                      setConnectSourceId(null);
                    }}
                    title="Klik titik mana saja pada peta satelit untuk menaruh node baru"
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                      addNodeOnMapMode
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    } ${isEditLocked ? 'opacity-65' : ''}`}
                  >
                    <MousePointerClick className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {addNodeOnMapMode ? 'Batal Klik Peta' : 'Taruh di Peta'}
                    </span>
                    <span className="sm:hidden">
                      {addNodeOnMapMode ? 'Batal' : 'Di Peta'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!requireUnlockedEdit()) return;
                    setConnectMode((v) => !v);
                    setConnectSourceId(null);
                    setAddNodeOnMapMode(false);
                    setAddWaypointOnMapMode(false);
                  }}
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                    connectMode
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  } ${isEditLocked ? 'opacity-65' : ''}`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{connectMode ? 'Batal Hubung' : 'Hubung Jalur'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleBuildAutoTopology}
                  title="Bangun peta otomatis dari data MikroTik, OLT, dan Pelanggan"
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    isEditLocked ? 'opacity-65' : ''
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 theme-accent-text" />
                  <span className="hidden sm:inline">Bangun Otomatis</span>
                  <span className="sm:hidden">Auto Map</span>
                </button>
                {safeNodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!requireUnlockedEdit()) return;
                      setResetConfirmChecked(false);
                      setResetModalStep(1);
                    }}
                    title="Reset atau hapus seluruh node & jalur topologi"
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      isEditLocked ? 'opacity-65' : ''
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Reset / Hapus Topologi</span>
                    <span className="sm:hidden">Reset</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              title={isFullscreen ? 'Keluar dari Mode Layar Penuh' : 'Buka Peta Layar Penuh'}
              className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                isFullscreen
                  ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-white'
                  : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Exit Full Screen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Full Screen</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* SYNC ERROR DIAGNOSTIC BANNER */}
        {syncStatus === 'error' && (
          <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold">Sinkronisasi Topologi ke Database Gagal</p>
                <p className="text-[11px] text-red-800 break-words">
                  {syncError || 'Terjadi kendala saat menyimpan ke tabel topology_nodes / topology_routes. Perubahan lokal tetap tersimpan di perangkat ini.'}
                </p>
              </div>
            </div>
            {(onRetrySync || onRefreshTopology) && (
              <button
                type="button"
                onClick={onRetrySync || onRefreshTopology}
                className="min-h-[34px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Coba Sync Lagi</span>
              </button>
            )}
          </div>
        )}

        {/* SEARCH + QUICK STATUS FILTER CHIPS + SATELLITE / STREET / PIN CONTROLS */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[180px] sm:max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari ODP, pelanggan, PPPoE, IP, SN..."
              className="w-full min-h-[38px] pl-8 pr-7 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 outline-none focus:border-emerald-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            {searchHits.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-1 space-y-0.5">
                {searchHits.map((st) => (
                  <button
                    key={st.node.id}
                    type="button"
                    onClick={() => {
                      centerOnNode(st.node);
                      setSelectedNodeId(st.node.id);
                      setSearchQuery('');
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-slate-100 text-left flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="font-semibold text-slate-800 truncate">{st.node.label}</span>
                    <span
                      className={`text-[10px] font-semibold shrink-0 ${
                        st.isActiveFlow ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {st.statusLabel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {/* Quick Status Filter Chips */}
            <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Filter status topologi">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                  statusFilter === 'all'
                    ? 'theme-btn-primary border-transparent shadow-xs'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                <span>Semua</span>
                <span className="font-mono text-[10.5px] opacity-85">
                  ({resolvedGraph.summary.totalNodes})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('online')}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                  statusFilter === 'online'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-emerald-50/70 hover:bg-emerald-100/80 border-emerald-200 text-emerald-800'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    statusFilter === 'online' ? 'bg-white' : 'bg-emerald-500'
                  }`}
                />
                <span>Aktif</span>
                <span className="font-mono text-[10.5px] opacity-90">
                  ({resolvedGraph.summary.onlineCount})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('fault')}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                  statusFilter === 'fault'
                    ? 'bg-red-600 text-white border-red-600 shadow-xs'
                    : 'bg-red-50/75 hover:bg-red-100/80 border-red-200 text-red-800'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    statusFilter === 'fault' ? 'bg-white' : 'bg-red-500'
                  }`}
                />
                <span>Bermasalah / LOS</span>
                <span className="font-mono text-[10.5px] opacity-90">
                  ({resolvedGraph.summary.faultCount + resolvedGraph.summary.warningCount})
                </span>
              </button>
            </div>

            {/* Satellite vs Street Map Toggle */}
            <button
              type="button"
              onClick={() => {
                setSatelliteAutoFallback(false);
                setMapBaseStyle((prev) => (prev === 'satellite' ? 'street' : 'satellite'));
              }}
              title={
                mapBaseStyle === 'satellite'
                  ? 'Ganti ke Tampilan Peta Jalan (OpenStreetMap)'
                  : 'Ganti ke Tampilan Peta Satelit (Esri World Imagery)'
              }
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                mapBaseStyle === 'satellite'
                  ? 'bg-slate-900 text-white border-slate-700'
                  : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              {mapBaseStyle === 'satellite' ? (
                <Satellite className="w-3.5 h-3.5 text-cyan-400" />
              ) : (
                <MapIcon className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>
                {mapBaseStyle === 'satellite'
                  ? 'Satelit'
                  : satelliteAutoFallback
                  ? 'OSM (Fallback)'
                  : 'Peta Jalan'}
              </span>
            </button>

            {mapBaseStyle === 'satellite' && (
              <button
                type="button"
                onClick={() => setShowMapLabels((v) => !v)}
                title="Tampilkan / Sembunyikan Label Wilayah pada Peta Satelit"
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  showMapLabels
                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {showMapLabels ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">Label Wilayah</span>
              </button>
            )}

            {canEdit && safeNodes.length > 0 && (
              <button
                type="button"
                onClick={handleAutoArrange}
                title="Rapikan susunan node & sesuaikan tampilan peta"
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  isEditLocked ? 'opacity-65' : ''
                }`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Rapikan</span>
              </button>
            )}
          </div>
        </div>

        {/* INTERACTIVE MODE BANNERS */}
        {connectMode && (
          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-2">
            <span>
              {connectSourceId
                ? `Sumber dipilih: "${
                    topology.nodes.find((n) => n.id === connectSourceId)?.label || ''
                  }" — sekarang klik pin node tujuan di peta untuk menyambungkan kabel.`
                : 'Mode Hubung Jalur aktif: klik pin node sumber (mis. OLT / HTB / Splitter / ODP), lalu klik pin node tujuan.'}
            </span>
            <button
              type="button"
              onClick={() => {
                setConnectMode(false);
                setConnectSourceId(null);
              }}
              className="text-xs font-bold underline shrink-0 cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {addNodeOnMapMode && (
          <div className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-center justify-between gap-2">
            <span className="font-medium">
              Mode Taruh Node aktif: klik titik lokasi (rumah/tiang/ODP) mana saja pada peta satelit untuk menaruh perangkat baru.
            </span>
            <button
              type="button"
              onClick={() => setAddNodeOnMapMode(false)}
              className="text-xs font-bold underline shrink-0 cursor-pointer"
            >
              Batal
            </button>
          </div>
        )}

        {addWaypointOnMapMode && selectedEdgeId && (
          <div className="px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs flex items-center justify-between gap-2">
            <span className="font-medium">
              Mode Titik Belok aktif: klik sepanjang jalan pada peta satelit untuk membelokkan jalur kabel yang dipilih, lalu geser pin biru jika perlu.
            </span>
            <button
              type="button"
              onClick={() => setAddWaypointOnMapMode(false)}
              className="text-xs font-bold underline shrink-0 cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}
      </div>

      {/* MAIN INTERACTIVE WORKSPACE: SATELLITE MAP + INSPECTOR */}
      <div
        className={
          isFullscreen
            ? 'relative flex-1 min-h-0 w-full flex flex-col'
            : 'grid grid-cols-1 lg:grid-cols-12 gap-2'
        }
      >
        {/* SATELLITE MAP VIEWPORT */}
        <div
          className={
            isFullscreen
              ? 'relative flex-1 min-h-0 h-full w-full bg-slate-950 rounded-xl border border-slate-200 flex flex-col'
              : `${
                  selectedResolvedNode || selectedResolvedEdge ? 'lg:col-span-8 xl:col-span-9' : 'lg:col-span-12'
                } relative bg-slate-950 rounded-xl border border-slate-200 flex flex-col h-[65vh] min-h-[420px] w-full`
          }
        >
          {safeNodes.length === 0 ? (
            <div className="flex-1 rounded-xl bg-white flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl theme-accent-soft border flex items-center justify-center">
                <Satellite className="w-7 h-7" />
              </div>
              <div className="max-w-md space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  Belum Ada Peta Satelit Topologi Jaringan
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Buat peta geografis ISP → MikroTik → OLT / HTB → Splitter / ODP → ONT Pelanggan
                  secara otomatis dari perangkat aktif atau susun node manual di atas peta satelit.
                </p>
              </div>
              {canEdit && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleBuildAutoTopology}
                    className={`min-h-[40px] px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      isEditLocked ? 'opacity-65' : ''
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Buat Otomatis dari Data Live</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddNodeModal({ type: 'isp', label: 'ISP Uplink' })}
                    className={`min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      isEditLocked ? 'opacity-65' : ''
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                    <span>Tambah Node Manual</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Isolated Leaflet Container (explicit dimensions without outer overflow-hidden clipping) */}
              <div
                ref={mapContainerRef}
                className={`topo-leaflet-root isolate relative z-0 ${
                  isFullscreen ? 'flex-1 h-full min-h-[300px] w-full' : 'h-[65vh] min-h-[420px] w-full'
                } ${addNodeOnMapMode || addWaypointOnMapMode ? 'cursor-crosshair' : ''}`}
              />

              {/* FLOATING GPS QUICK-ACTION CHIP WHEN USER LOCATION ACTIVE */}
              {myGpsLocation && canEdit && (
                <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 z-10 flex justify-start">
                  <div className="pointer-events-auto inline-flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900/92 text-white border border-sky-400/50 shadow-lg text-[11px]">
                    <span className="flex items-center gap-1 font-semibold">
                      <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>
                        GPS: {myGpsLocation.lat.toFixed(5)}, {myGpsLocation.lng.toFixed(5)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openAddNodeModal({
                          type: 'odp',
                          lat: String(myGpsLocation.lat),
                          lng: String(myGpsLocation.lng),
                        })
                      }
                      className="px-2 py-0.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white font-semibold cursor-pointer"
                    >
                      + Tambah Node di Lokasi Saya
                    </button>
                  </div>
                </div>
              )}

              {/* BOTTOM-LEFT LEGEND & MOBILE-FRIENDLY BOTTOM-RIGHT ZOOM / GPS CONTROLS */}
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-[30] flex items-end justify-between gap-2">
                <div className="pointer-events-auto hidden sm:flex bg-white/95 backdrop-blur border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-sm flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-700">
                  <span className="flex items-center gap-1.5">
                    <span className="w-4 h-0.5 bg-emerald-500 inline-block rounded" />
                    <span>Aktif (Mengalir)</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-4 h-0.5 bg-amber-500 inline-block rounded" />
                    <span>Redaman Tinggi (&lt;-25 dBm)</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-4 h-0.5 bg-red-500 inline-block rounded" />
                    <span>LOS / Mati / Isolir</span>
                  </span>
                </div>

                <div className="pointer-events-auto ml-auto flex items-center gap-1 bg-white/95 backdrop-blur border border-slate-200 rounded-xl p-1 shadow-md overflow-x-auto max-w-full no-scrollbar">
                  <button
                    type="button"
                    onClick={handleLocateMe}
                    disabled={isLocatingGps}
                    title="Pusatkan Peta ke Lokasi GPS Saya"
                    aria-label="Lokasi Saya GPS"
                    className="min-w-[40px] min-h-[40px] px-2.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {isLocatingGps ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LocateFixed className="w-4 h-4" />
                    )}
                    <span className="hidden xs:inline sm:inline">Lokasi Saya</span>
                  </button>

                  <span className="w-px h-6 bg-slate-200 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => handleZoomBy(-1)}
                    aria-label="Perkecil Peta"
                    className="min-w-[38px] min-h-[40px] rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="px-1 text-xs font-mono tabular-nums font-bold text-slate-700 min-w-[34px] text-center shrink-0">
                    Z{currentMapZoom}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleZoomBy(1)}
                    aria-label="Perbesar Peta"
                    className="min-w-[38px] min-h-[40px] rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => fitCanvasToNodes(topology.nodes)}
                    title="Reset & Sesuaikan Semua Node ke Peta"
                    className="min-w-[38px] min-h-[40px] px-2.5 rounded-lg hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Fit
                  </button>
                  {isFullscreen && (
                    <button
                      type="button"
                      onClick={() => void handleToggleFullscreen()}
                      title="Keluar dari Layar Penuh"
                      className="min-h-[40px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Exit Full Screen</span>
                      <span className="sm:hidden">Keluar</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* INSPECTOR PANEL (SELECTED NODE OR EDGE) — ALWAYS ON TOP IN FULLSCREEN */}
        {(selectedResolvedNode || selectedResolvedEdge) && (
          <aside
            ref={inspectorRef}
            className={
              isFullscreen
                ? 'absolute z-[60] bottom-16 left-2.5 right-2.5 sm:top-3 sm:right-3 sm:left-auto sm:bottom-auto sm:w-80 md:w-96 max-h-[58vh] sm:max-h-[calc(100%-76px)] overflow-y-auto bg-white rounded-xl border-2 border-slate-300 p-3 space-y-2.5 shadow-2xl'
                : 'relative z-20 lg:col-span-4 xl:col-span-3 bg-white rounded-xl border border-slate-200 p-3 space-y-2.5 self-start'
            }
          >
            {selectedResolvedNode && (() => {
              const st = selectedResolvedNode;
              const n = st.node;
              const vis = getHealthVisual(st.health);
              const Icon = getNodeTypeIcon(n.type);
              const incomingEdges = safeEdges.filter((e) => e.targetId === n.id);
              const outgoingEdges = safeEdges.filter((e) => e.sourceId === n.id);

              return (
                <>
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${vis.iconBg}`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[10.5px] font-semibold text-slate-500">
                          {getTopologyNodeMeta(n.type).label}
                        </p>
                        <h3 className="text-sm font-bold text-slate-900 truncate">{n.label}</h3>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(null)}
                      aria-label="Tutup detail"
                      className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Status + Signal Info */}
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Status Live</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${vis.badgeCls}`}
                      >
                        {st.statusLabel}
                      </span>
                    </div>

                    {st.offlineReasonLabel && !st.isActiveFlow && (
                      <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px] space-y-0.5">
                        <p className="font-bold flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{st.offlineReasonLabel}</span>
                        </p>
                        {st.offlineSinceAt && (
                          <p className="font-mono text-[10.5px]">
                            Sejak {formatTimeOnlyIndo(st.offlineSinceAt)} (
                            {formatOfflineDuration(st.offlineSinceAt, nowTick)})
                          </p>
                        )}
                      </div>
                    )}

                    {typeof st.rxPowerDbm === 'number' && !Number.isNaN(st.rxPowerDbm) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Redaman RX</span>
                        <span
                          className={`font-mono tabular-nums font-bold ${
                            st.rxPowerDbm < -27.99
                              ? 'text-red-600'
                              : st.rxPowerDbm < -25
                              ? 'text-amber-600'
                              : 'text-emerald-700'
                          }`}
                        >
                          {st.rxPowerDbm.toFixed(2)} dBm
                        </span>
                      </div>
                    )}

                    {typeof st.txPowerDbm === 'number' && !Number.isNaN(st.txPowerDbm) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Daya TX</span>
                        <span className="font-mono tabular-nums font-bold text-slate-800">
                          {st.txPowerDbm.toFixed(2)} dBm
                        </span>
                      </div>
                    )}

                    {typeof st.distanceMeters === 'number' && st.distanceMeters > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Jarak Kabel FO</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-800">
                          {st.distanceMeters} m
                        </span>
                      </div>
                    )}

                    {(n.pppoeUsername || st.matchedCustomer?.pppoeUsername) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">PPPoE</span>
                        <span className="font-mono font-semibold text-slate-800">
                          {n.pppoeUsername || st.matchedCustomer?.pppoeUsername}
                        </span>
                      </div>
                    )}

                    {(n.ipAddress || st.matchedCustomer?.lastIpAddress) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Alamat IP</span>
                        <span className="font-mono font-semibold text-slate-800">
                          {n.ipAddress || st.matchedCustomer?.lastIpAddress}
                        </span>
                      </div>
                    )}

                    {n.ponPort && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Port PON</span>
                        <span className="font-mono font-semibold text-slate-800">{n.ponPort}</span>
                      </div>
                    )}

                    {n.splitterPorts && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Kapasitas Pembagi</span>
                        <span className="font-mono font-semibold text-slate-800">
                          {outgoingEdges.length}/{n.splitterPorts} Port (1:{n.splitterPorts})
                        </span>
                      </div>
                    )}

                    {(() => {
                      const geo = geoCoordMap.get(n.id);
                      const hasSavedGps = isValidGpsCoord(n.lat, n.lng);
                      if (!geo && !hasSavedGps) return null;
                      return (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500">
                            {hasSavedGps ? 'Koordinat GPS' : 'Posisi Peta (Estimasi)'}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-slate-800">
                            {(hasSavedGps ? Number(n.lat) : geo!.lat).toFixed(5)},{' '}
                            {(hasSavedGps ? Number(n.lng) : geo!.lng).toFixed(5)}
                          </span>
                        </div>
                      );
                    })()}

                    {st.trafficText && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Info / Trafik</span>
                        <span className="font-mono text-[11px] font-semibold text-slate-800">
                          {st.trafficText}
                        </span>
                      </div>
                    )}

                    {st.matchedCustomer && (
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-200/80 space-y-0.5">
                        <p className="text-[10.5px] font-semibold text-slate-500">
                          Pelanggan Terhubung
                        </p>
                        <p className="text-xs font-bold text-slate-900">
                          {st.matchedCustomer.name}
                        </p>
                        <p className="text-[11px] font-mono text-slate-600">
                          {st.matchedCustomer.pppoeUsername || st.matchedCustomer.id} ·{' '}
                          {st.matchedCustomer.packageName || '-'}
                        </p>
                      </div>
                    )}

                    {n.notes && (
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600">
                        {n.notes}
                      </div>
                    )}

                    {/* Upstream & Downstream connections */}
                    {(incomingEdges.length > 0 || outgoingEdges.length > 0) && (
                      <div className="pt-1 border-t border-slate-100 space-y-1">
                        <p className="text-[10.5px] font-semibold text-slate-500">
                          Jalur Terhubung ({incomingEdges.length} masuk · {outgoingEdges.length} keluar)
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {outgoingEdges.map((ed) => {
                            const target = topology.nodes.find((tn) => tn.id === ed.targetId);
                            const edgeSt = resolvedGraph.edgeStates[ed.id];
                            return (
                              <button
                                key={ed.id}
                                type="button"
                                onClick={() => {
                                  if (target) setSelectedNodeId(target.id);
                                }}
                                className={`px-2 py-0.5 rounded border text-[10.5px] font-medium cursor-pointer ${
                                  edgeSt?.isActiveFlow
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : 'bg-red-50 border-red-200 text-red-800'
                                }`}
                              >
                                {ed.sourcePort ? `P${ed.sourcePort}: ` : ''}
                                {target?.label || ed.targetId}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => centerOnNode(n)}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer col-span-2"
                    >
                      <LocateFixed className="w-3.5 h-3.5" />
                      <span>Pusatkan di Peta Satelit</span>
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditNodeModal(n)}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const suggestedChildType: TopologyNodeType =
                              n.type === 'isp'
                                ? 'mikrotik'
                                : n.type === 'mikrotik'
                                ? 'olt'
                                : n.type === 'olt'
                                ? 'odp'
                                : n.type === 'htb'
                                ? 'splitter'
                                : 'ont';
                            openAddNodeModal({
                              type: suggestedChildType,
                              parentId: n.id,
                              linkedRouterId: n.linkedRouterId || '',
                              linkedOltId: n.linkedOltId || '',
                              ponPort: n.ponPort || '',
                            });
                          }}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg theme-btn-primary text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah Cabang</span>
                        </button>
                      </>
                    )}

                    {n.type === 'mikrotik' && onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('mikrotik')}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Router className="w-3.5 h-3.5" />
                        <span>Buka MikroTik</span>
                      </button>
                    )}

                    {n.type === 'olt' && onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('olt')}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Server className="w-3.5 h-3.5" />
                        <span>Buka OLT</span>
                      </button>
                    )}

                    {st.matchedCustomer && onOpenRemoteOnt && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRemoteOnt({
                            name: st.matchedCustomer!.name,
                            host: st.matchedCustomer!.lastIpAddress || '',
                            customerId: st.matchedCustomer!.id,
                            pppoeUsername: st.matchedCustomer!.pppoeUsername,
                            routerId: st.matchedCustomer!.routerId,
                          })
                        }
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-800 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Remote ONT</span>
                      </button>
                    )}

                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleDeleteNode(n.id)}
                        className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus Node</span>
                      </button>
                    )}
                  </div>
                </>
              );
            })()}

            {selectedResolvedEdge && (() => {
              const ed = selectedResolvedEdge.edge;
              const src = topology.nodes.find((n) => n.id === ed.sourceId);
              const dst = topology.nodes.find((n) => n.id === ed.targetId);
              return (
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-white ${
                          selectedResolvedEdge.isActiveFlow ? 'bg-emerald-600' : 'bg-red-600'
                        }`}
                      >
                        <Cable className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[10.5px] font-semibold text-slate-500">Jalur Koneksi</p>
                        <h3 className="text-xs font-bold text-slate-900 truncate">
                          {src?.label || '?'} → {dst?.label || '?'}
                        </h3>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedEdgeId(null)}
                      className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Status Sinyal</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-bold ${
                        selectedResolvedEdge.isActiveFlow
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-red-800 bg-red-50 border-red-200'
                      }`}
                    >
                      {selectedResolvedEdge.isActiveFlow
                        ? 'Aktif (Mengalir)'
                        : selectedResolvedEdge.faultReason || 'Terputus'}
                    </span>
                  </div>

                  {ed.label && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Label Port / Slot</span>
                      <span className="font-mono font-semibold text-slate-800">{ed.label}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Jenis Kabel</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {ed.cableType || 'FO Drop'}
                    </span>
                  </div>

                  {typeof ed.attenuationDbm === 'number' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Redaman Tercatat</span>
                      <span className="font-mono font-bold text-slate-800">
                        {ed.attenuationDbm.toFixed(2)} dBm
                      </span>
                    </div>
                  )}

                  {canEdit && (
                    <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        Titik Belok Kabel di Peta ({ed.waypoints?.length || 0})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (!requireUnlockedEdit()) return;
                            setAddWaypointOnMapMode((v) => !v);
                          }}
                          className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                            addWaypointOnMapMode
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-800'
                          } ${isEditLocked ? 'opacity-65' : ''}`}
                        >
                          <Route className="w-3.5 h-3.5" />
                          <span>
                            {addWaypointOnMapMode ? 'Selesai Klik Jalan' : 'Klik Jalan di Peta'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddEdgeWaypoint(ed.id)}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-semibold cursor-pointer"
                        >
                          + Titik Tengah
                        </button>
                        {(ed.waypoints?.length || 0) > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleRemoveLastEdgeWaypoint(ed.id)}
                              className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Hapus Titik
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResetEdgeWaypoints(ed.id)}
                              className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Reset
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {canEdit && (
                    <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditEdgeModal(ed)}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit Jalur</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEdge(ed.id)}
                        className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>Putus Jalur</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </aside>
        )}
      </div>

      {/* ADD / EDIT NODE MODAL */}
      {nodeModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {nodeForm.editingId ? 'Edit Node Topologi' : 'Tambah Node Topologi'}
              </h3>
              <button
                type="button"
                onClick={() => setNodeModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveNodeForm} className="p-4 space-y-3 overflow-y-auto text-xs">
              {/* Node Type Picker */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Jenis Perangkat / Node
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {(
                    Object.keys(TOPOLOGY_NODE_META) as TopologyNodeType[]
                  ).map((t) => {
                    const meta = TOPOLOGY_NODE_META[t];
                    const TIcon = getNodeTypeIcon(t);
                    const active = nodeForm.type === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setNodeForm((prev) => ({
                            ...prev,
                            type: t,
                            label:
                              prev.editingId || prev.label.trim()
                                ? prev.label
                                : meta.defaultLabel,
                          }))
                        }
                        className={`px-2 py-2 rounded-lg border text-left flex items-center gap-1.5 cursor-pointer transition ${
                          active
                            ? 'theme-accent-soft border font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <TIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate text-[11px]">{meta.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Link Live Entities */}
              {(nodeForm.type === 'mikrotik' || nodeForm.type === 'isp') &&
                routers.length > 0 && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Hubungkan ke Router MikroTik (Auto-Isi &amp; Live Sync)
                    </label>
                    <select
                      value={nodeForm.linkedRouterId}
                      onChange={(e) => {
                        const r = routers.find((item) => item.id === e.target.value);
                        setNodeForm((prev) => ({
                          ...prev,
                          linkedRouterId: e.target.value,
                          label:
                            prev.type === 'mikrotik' && r
                              ? r.name
                              : prev.label,
                          ipAddress: r ? r.host : prev.ipAddress,
                          subtitle:
                            prev.type === 'mikrotik' && r
                              ? `${r.host}:${r.port}`
                              : prev.subtitle,
                        }));
                      }}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                    >
                      <option value="">-- Pilih Router MikroTik (Opsional) --</option>
                      {routers.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              {(nodeForm.type === 'olt' || nodeForm.type === 'odp' || nodeForm.type === 'ont') &&
                oltDevices.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Perangkat OLT (Auto-Isi &amp; Live)
                      </label>
                      <select
                        value={nodeForm.linkedOltId}
                        onChange={(e) => {
                          const o = oltDevices.find((item) => item.id === e.target.value);
                          setNodeForm((prev) => ({
                            ...prev,
                            linkedOltId: e.target.value,
                            label: prev.type === 'olt' && o ? o.name : prev.label,
                            ipAddress: prev.type === 'olt' && o ? o.host : prev.ipAddress,
                            subtitle:
                              prev.type === 'olt' && o
                                ? `${o.vendor.toUpperCase()} · ${o.host}`
                                : prev.subtitle,
                          }));
                        }}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                      >
                        <option value="">-- Pilih OLT (Opsional) --</option>
                        {oltDevices.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name} ({o.vendor.toUpperCase()})
                          </option>
                        ))}
                      </select>
                    </div>

                    {(nodeForm.type === 'odp' || nodeForm.type === 'ont') && (
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Port PON (mis. EPON0/1)
                        </label>
                        {availableFormPonPorts.length > 0 ? (
                          <select
                            value={nodeForm.ponPort}
                            onChange={(e) =>
                              setNodeForm((prev) => ({
                                ...prev,
                                ponPort: e.target.value,
                                label:
                                  prev.type === 'odp' &&
                                  (!prev.label.trim() || prev.label.startsWith('ODP'))
                                    ? `ODP ${e.target.value}`
                                    : prev.label,
                              }))
                            }
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                          >
                            <option value="">-- Pilih Port PON --</option>
                            {availableFormPonPorts.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={nodeForm.ponPort}
                            onChange={(e) =>
                              setNodeForm((prev) => ({ ...prev, ponPort: e.target.value }))
                            }
                            placeholder="EPON0/1 atau GPON0/1"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}

              {(nodeForm.type === 'ont' || Boolean(nodeForm.linkedCustomerId)) && (
                <div className="space-y-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Pilih dari Pelanggan Terdaftar (Auto-Isi Data &amp; Status)
                    </label>
                    <div className="relative mb-1.5">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={customerSearchInForm}
                        onChange={(e) => setCustomerSearchInForm(e.target.value)}
                        placeholder="Cari nama, ID (BRK-xxx), PPPoE, IP, atau alamat..."
                        className="w-full min-h-[36px] pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none focus:border-emerald-600"
                      />
                    </div>
                    <select
                      value={nodeForm.linkedCustomerId}
                      onChange={(e) => applyCustomerToForm(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
                    >
                      <option value="">-- Pilih Pelanggan Terdaftar (Opsional) --</option>
                      {filteredFormCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} [{c.id}]
                          {c.pppoeUsername ? ` · ${c.pppoeUsername}` : ''} ·{' '}
                          {c.mikrotikStatus || 'Aktif'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {formLiveCustomerPreview && (
                    <div className="p-2 rounded-lg bg-white border border-slate-200 text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-600">
                          Sinkronisasi Status Otomatis
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border font-bold ${formLiveCustomerPreview.badgeCls}`}
                        >
                          {formLiveCustomerPreview.statusText}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-slate-600">
                        <span>ID: {formLiveCustomerPreview.customer.id}</span>
                        {formLiveCustomerPreview.customer.pppoeUsername && (
                          <span>PPPoE: {formLiveCustomerPreview.customer.pppoeUsername}</span>
                        )}
                        {(formLiveCustomerPreview.customer.lastIpAddress ||
                          formLiveCustomerPreview.customer.remoteAddress) && (
                          <span>
                            IP:{' '}
                            {formLiveCustomerPreview.customer.lastIpAddress ||
                              formLiveCustomerPreview.customer.remoteAddress}
                          </span>
                        )}
                        {typeof formLiveCustomerPreview.ontHit?.ont?.rxPowerDbm === 'number' && (
                          <span className="font-bold text-emerald-700">
                            RX {formLiveCustomerPreview.ontHit.ont.rxPowerDbm.toFixed(2)} dBm
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {availableFormOnts.length > 0 && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tautkan ke ONT OLT (untuk RX dBm Live)
                      </label>
                      <select
                        value={nodeForm.linkedOntId}
                        onChange={(e) => {
                          const hit = availableFormOnts.find(
                            (item) => item.ont.id === e.target.value
                          );
                          setNodeForm((prev) => ({
                            ...prev,
                            linkedOntId: e.target.value,
                            linkedOltId: hit ? hit.olt.id : prev.linkedOltId,
                            ponPort: hit ? hit.ont.ponPort : prev.ponPort,
                            attenuationDbm:
                              hit && typeof hit.ont.rxPowerDbm === 'number'
                                ? hit.ont.rxPowerDbm.toFixed(2)
                                : prev.attenuationDbm,
                            label:
                              !prev.linkedCustomerId && hit
                                ? hit.ont.customerName || hit.ont.pppoeUsername || hit.ont.sn
                                : prev.label,
                          }));
                        }}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
                      >
                        <option value="">-- Otomatis Cocokkan / Pilih ONT --</option>
                        {availableFormOnts.slice(0, 100).map(({ olt, ont }) => (
                          <option key={`${olt.id}:${ont.id}`} value={ont.id}>
                            {ont.customerName || ont.pppoeUsername || ont.sn} · {ont.ponPort} (
                            {typeof ont.rxPowerDbm === 'number'
                              ? `${ont.rxPowerDbm.toFixed(2)} dBm`
                              : ont.status}
                            )
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* Label & Subtitle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nama / Label Node *
                  </label>
                  <input
                    type="text"
                    required
                    value={nodeForm.label}
                    onChange={(e) => setNodeForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder={TOPOLOGY_NODE_META[nodeForm.type].defaultLabel}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Subjudul / Info Singkat
                  </label>
                  <input
                    type="text"
                    value={nodeForm.subtitle}
                    onChange={(e) => setNodeForm((p) => ({ ...p, subtitle: e.target.value }))}
                    placeholder="Lokasi tiang / paket / keterangan"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                  />
                </div>
              </div>

              {/* PPPoE & IP Address */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Username PPPoE
                  </label>
                  <input
                    type="text"
                    value={nodeForm.pppoeUsername}
                    onChange={(e) =>
                      setNodeForm((p) => ({ ...p, pppoeUsername: e.target.value }))
                    }
                    placeholder="mis. budi@abrizam.net"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Alamat IP Perangkat
                  </label>
                  <input
                    type="text"
                    value={nodeForm.ipAddress}
                    onChange={(e) => setNodeForm((p) => ({ ...p, ipAddress: e.target.value }))}
                    placeholder="mis. 10.10.20.15"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
              </div>

              {/* Parent connection + Port/Slot Label + Cable Type */}
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Induk / Parent (MikroTik / OLT / HTB / ODP / Joint Box)
                    </label>
                    <select
                      value={nodeForm.parentId}
                      onChange={(e) => setNodeForm((p) => ({ ...p, parentId: e.target.value }))}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
                    >
                      <option value="">-- Tidak Ada (Root / Mandiri) --</option>
                      {safeNodes
                        .filter((cand) => cand.id !== nodeForm.editingId)
                        .map((cand) => (
                          <option key={cand.id} value={cand.id}>
                            [{getTopologyNodeMeta(cand.type).shortLabel}] {cand.label}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Nomor Port Sumber
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={64}
                      value={nodeForm.sourcePort}
                      onChange={(e) => setNodeForm((p) => ({ ...p, sourcePort: e.target.value }))}
                      placeholder="mis. 1"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none font-mono"
                    />
                  </div>
                </div>
                {nodeForm.parentId && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Label Port / Slot (mis. Port 2 · Slot 1)
                      </label>
                      <input
                        type="text"
                        value={nodeForm.edgeLabel}
                        onChange={(e) =>
                          setNodeForm((p) => ({ ...p, edgeLabel: e.target.value }))
                        }
                        placeholder="mis. Port 1 / EPON0/1"
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Jenis Kabel Jalur
                      </label>
                      <select
                        value={nodeForm.cableType}
                        onChange={(e) =>
                          setNodeForm((p) => ({ ...p, cableType: e.target.value }))
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
                      >
                        {CABLE_TYPE_OPTIONS.map((ct) => (
                          <option key={ct} value={ct}>
                            {ct}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Splitter / ODP / HTB / Joint Box ports selector */}
              {(nodeForm.type === 'splitter' ||
                nodeForm.type === 'odp' ||
                nodeForm.type === 'htb' ||
                nodeForm.type === 'joint_box') && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Jumlah Cabang / Port Pembagi
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SPLITTER_PORT_OPTIONS.map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() =>
                          setNodeForm((p) => ({
                            ...p,
                            splitterPorts: String(cnt),
                            label:
                              p.type === 'splitter' &&
                              (!p.label.trim() || p.label.startsWith('Splitter'))
                                ? `Splitter 1:${cnt}`
                                : p.label,
                          }))
                        }
                        className={`px-2.5 py-1.5 rounded-lg border font-mono text-xs font-bold cursor-pointer ${
                          nodeForm.splitterPorts === String(cnt)
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        1:{cnt} ({cnt} Cabang)
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Optical attenuation, uplink info & status override */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Redaman / RX Tercatat (dBm)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={nodeForm.attenuationDbm}
                    onChange={(e) =>
                      setNodeForm((p) => ({ ...p, attenuationDbm: e.target.value }))
                    }
                    placeholder="Opsional, mis. -18.50"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mode Status Node
                  </label>
                  <select
                    value={nodeForm.manualStatus}
                    onChange={(e) =>
                      setNodeForm((p) => ({
                        ...p,
                        manualStatus: e.target.value as NodeFormState['manualStatus'],
                      }))
                    }
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                  >
                    <option value="auto">Otomatis (Ikuti Data Live)</option>
                    <option value="online">Paksa Aktif / Online</option>
                    <option value="offline">Paksa Mati / Offline</option>
                    <option value="los">Paksa LOS / Kabel Putus</option>
                  </select>
                </div>
              </div>

              {/* GPS Coordinates (Optional) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Latitude (GPS)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={nodeForm.lat}
                    onChange={(e) => setNodeForm((p) => ({ ...p, lat: e.target.value }))}
                    placeholder="-6.200000"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Longitude (GPS)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={nodeForm.lng}
                    onChange={(e) => setNodeForm((p) => ({ ...p, lng: e.target.value }))}
                    placeholder="106.816666"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleFillFormWithCurrentGps}
                  disabled={isLocatingGps}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isLocatingGps ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3.5 h-3.5" />
                  )}
                  <span>Ambil GPS</span>
                </button>
              </div>

              {nodeForm.type === 'isp' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Info Uplink / Bandwidth ISP
                  </label>
                  <input
                    type="text"
                    value={nodeForm.uplinkInfo}
                    onChange={(e) => setNodeForm((p) => ({ ...p, uplinkInfo: e.target.value }))}
                    placeholder="mis. Metro-E 500 Mbps / SFP+1"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Catatan Lapangan (Opsional)
                </label>
                <input
                  type="text"
                  value={nodeForm.notes}
                  onChange={(e) => setNodeForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="mis. Tiang RT 03 depan masjid"
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setNodeModalOpen(false)}
                  className="min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] px-4 py-2 rounded-lg theme-btn-primary font-semibold cursor-pointer"
                >
                  {nodeForm.editingId ? 'Simpan Perubahan' : 'Tambah ke Peta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT EDGE MODAL */}
      {edgeModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Edit Jalur Koneksi</h3>
              <button
                type="button"
                onClick={() => setEdgeModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdgeForm} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Label Jalur / Port (mis. EPON0/1 atau Port 1)
                </label>
                <input
                  type="text"
                  value={edgeForm.label}
                  onChange={(e) => setEdgeForm((p) => ({ ...p, label: e.target.value }))}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Jenis Kabel
                </label>
                <select
                  value={edgeForm.cableType}
                  onChange={(e) => setEdgeForm((p) => ({ ...p, cableType: e.target.value }))}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none"
                >
                  {CABLE_TYPE_OPTIONS.map((ct) => (
                    <option key={ct} value={ct}>
                      {ct}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Port Pembagi
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={edgeForm.sourcePort}
                    onChange={(e) => setEdgeForm((p) => ({ ...p, sourcePort: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Redaman Jalur (dBm)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={edgeForm.attenuationDbm}
                    onChange={(e) =>
                      setEdgeForm((p) => ({ ...p, attenuationDbm: e.target.value }))
                    }
                    placeholder="-18.20"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none font-mono"
                  />
                </div>
              </div>
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEdgeModalOpen(false)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[36px] px-4 py-1.5 rounded-lg theme-btn-primary font-semibold cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET / HAPUS TOPOLOGI DOUBLE-CONFIRMATION MODAL */}
      {resetModalStep > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-red-50 border border-red-200 text-red-600 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-slate-900">
                  {resetModalStep === 1
                    ? 'Reset / Hapus Topologi (Langkah 1 dari 2)'
                    : 'Konfirmasi Akhir Penghapusan (Langkah 2 dari 2)'}
                </h3>
              </div>
              <button
                type="button"
                disabled={isResettingTopology}
                onClick={() => {
                  setResetModalStep(0);
                  setResetConfirmChecked(false);
                }}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetModalStep === 1 ? (
              <div className="p-4 space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-900 space-y-1.5">
                  <p className="font-bold">
                    Anda akan menghapus seluruh peta topologi saat ini:
                  </p>
                  <p className="font-mono text-[11px]">
                    • {safeNodes.length} node perangkat &amp; pelanggan
                    <br />• {safeEdges.length} jalur koneksi &amp; titik belok kabel
                  </p>
                  <p className="text-[11px] text-red-800">
                    Data akan dihapus dari tampilan perangkat ini, penyimpanan lokal, dan database Supabase (tabel topology_nodes &amp; topology_routes).
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setResetModalStep(0);
                      setResetConfirmChecked(false);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetConfirmChecked(false);
                      setResetModalStep(2);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                  >
                    Lanjutkan ke Konfirmasi Akhir
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-700 leading-relaxed">
                  Pastikan Anda benar-benar ingin mengosongkan peta topologi atau membangunnya ulang otomatis dari data MikroTik, OLT, dan Pelanggan yang aktif.
                </p>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={resetConfirmChecked}
                    onChange={(e) => setResetConfirmChecked(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-red-600 rounded cursor-pointer shrink-0"
                  />
                  <span className="font-semibold text-slate-800">
                    Saya yakin ingin menghapus seluruh node &amp; jalur topologi dari database.
                  </span>
                </label>

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!resetConfirmChecked || isResettingTopology}
                    onClick={() => void handleConfirmResetTopology(false)}
                    className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isResettingTopology ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                    <span>Ya, Hapus Semua Topologi</span>
                  </button>

                  <button
                    type="button"
                    disabled={!resetConfirmChecked || isResettingTopology}
                    onClick={() => void handleConfirmResetTopology(true)}
                    className="w-full min-h-[42px] px-4 py-2 rounded-xl theme-btn-primary font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Hapus &amp; Bangun Ulang Otomatis</span>
                  </button>

                  <button
                    type="button"
                    disabled={isResettingTopology}
                    onClick={() => {
                      setResetModalStep(0);
                      setResetConfirmChecked(false);
                    }}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
