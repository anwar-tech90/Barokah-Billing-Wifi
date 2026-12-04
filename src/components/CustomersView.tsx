import React, { useRef } from 'react';
import {
  Activity,
  Download,
  Edit2,
  Globe,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type {
  Customer,
  MikrotikPppoeSecret,
  MikrotikRouter,
} from '../types/billing';
import {
  formatClientSpeedRate,
  formatMikrotikUptime,
  formatRupiah,
  formatShortCustomerId,
  formatTrafficBytes,
} from '../utils/billing';
import { ExportMenuButton } from './ExportMenuButton';

interface CustomersViewProps {
  isAdmin: boolean;
  canFullManage: boolean;
  canAccessRemoteOnt: boolean;
  customers: Customer[];
  routers: MikrotikRouter[];
  isSyncing: boolean;
  totalCount: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onRefreshRealtime: () => void;
  onAddCustomer: () => void;
  onEditCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customer: Customer) => void;
  onImportFile: (file: File) => void;
  onExportCustomersExcel: () => void;
  onExportCustomersCSV: () => void;
  onDownloadTemplate: () => void;
  onOpenRemoteOnt: (customer: Customer) => void;
}

function findMatchedSecret(
  customer: Customer,
  routers: MikrotikRouter[]
): { secret: MikrotikPppoeSecret | null; router: MikrotikRouter | null } {
  const pppoeLower = (customer.pppoeUsername || '').trim().toLowerCase();
  const ipClean = (customer.lastIpAddress || '').split('/')[0].trim();

  const orderedRouters = customer.routerId
    ? [
        ...routers.filter((r) => r.id === customer.routerId),
        ...routers.filter((r) => r.id !== customer.routerId),
      ]
    : routers;

  for (const router of orderedRouters) {
    const secrets = router.syncedSecrets || [];
    if (pppoeLower) {
      const byName = secrets.find(
        (s) => (s.name || '').trim().toLowerCase() === pppoeLower
      );
      if (byName) return { secret: byName, router };
    }
    if (ipClean) {
      const byIp = secrets.find((s) => {
        const sAddr = (s.address || '').split('/')[0].trim();
        const sRem = (s.remoteAddress || '').split('/')[0].trim();
        return sAddr === ipClean || sRem === ipClean;
      });
      if (byIp) return { secret: byIp, router };
    }
  }

  return { secret: null, router: orderedRouters[0] || null };
}

function formatSyncTimeLabel(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function CustomersView({
  isAdmin,
  canFullManage,
  canAccessRemoteOnt,
  customers,
  routers,
  isSyncing,
  totalCount,
  searchQuery,
  onSearchChange,
  onRefreshRealtime,
  onAddCustomer,
  onEditCustomer,
  onDeleteCustomer,
  onImportFile,
  onExportCustomersExcel,
  onExportCustomersCSV,
  onDownloadTemplate,
  onOpenRemoteOnt,
}: CustomersViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasConfiguredRouter = routers.some((r) => Boolean(r.host && r.username));
  const latestSyncIso = routers
    .map((r) => r.lastSyncAt)
    .filter((v): v is string => Boolean(v))
    .sort()
    .pop();
  const latestSyncLabel = formatSyncTimeLabel(latestSyncIso);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-4">
      {/* TOOLBAR */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold text-base text-slate-900">
                Manajemen Pelanggan ({totalCount})
              </h2>
              {hasConfiguredRouter && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live{latestSyncLabel ? ` · ${latestSyncLabel}` : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdmin
                ? 'Kelola data pelanggan, pantau pemakaian data real-time, import massal, dan export Excel/CSV.'
                : canFullManage
                ? 'Daftar pelanggan & pemakaian data real-time disinkronkan dari cloud Admin dan MikroTik.'
                : 'Mode Kasir: pantau pelanggan, edit alamat & No. HP, serta akses Remote Router/ONT klien.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasConfiguredRouter && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={onRefreshRealtime}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                />
                <span>{isSyncing ? 'Menyinkronkan...' : 'Sync Real-Time'}</span>
              </button>
            )}
            {canFullManage && (
              <button
                type="button"
                onClick={onAddCustomer}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Tambah Pelanggan
              </button>
            )}
          </div>
        </div>

        {/* IMPORT & EXPORT EXCEL/CSV (HANYA ADMIN) */}
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4 shrink-0" />
              Import CSV / Excel
            </button>
            <ExportMenuButton
              onExportExcel={onExportCustomersExcel}
              onExportCSV={onExportCustomersCSV}
            />
            <button
              type="button"
              onClick={onDownloadTemplate}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              Template Import
            </button>
          </div>
        )}

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Cari ID, nama, alamat, atau nomor WhatsApp..."
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
          />
        </div>
      </div>

      {/* CUSTOMER LIST */}
      {customers.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200">
          {totalCount === 0 ? (
            <div className="space-y-3 max-w-sm mx-auto">
              <p className="text-sm text-slate-600">
                {isAdmin
                  ? 'Belum ada pelanggan terdaftar. Tambahkan pelanggan baru atau import dari file CSV/Excel.'
                  : 'Belum ada pelanggan dari cloud Admin. Pelanggan yang di-import Admin akan otomatis tampil di sini.'}
              </p>
              {canFullManage && (
                <button
                  type="button"
                  onClick={onAddCustomer}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Tambah Pelanggan Pertama
                </button>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              Tidak ada pelanggan yang cocok dengan kata kunci pencarian.
            </p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {customers.map((customer) => {
            const { secret } = findMatchedSecret(customer, routers);
            const downloadBytes = Number(secret?.downloadBytes || 0);
            const uploadBytes = Number(secret?.uploadBytes || 0);
            const totalBytes = Number(secret?.totalBytes ?? downloadBytes + uploadBytes);
            const downloadMbps = Number(secret?.downloadMbps || 0);
            const uploadMbps = Number(secret?.uploadMbps || 0);
            const isOnline = Boolean(secret?.online);
            const uptimeRaw = secret?.uptime || customer.lastUptime || '';
            const uptimeText = uptimeRaw
              ? formatMikrotikUptime(uptimeRaw)
              : isOnline
              ? 'Terhubung'
              : '-';
            const liveIp =
              secret?.address || secret?.remoteAddress || customer.lastIpAddress || '';

            return (
              <article
                key={customer.id}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex items-start justify-between gap-3"
              >
                <div className="flex-1 min-w-0 space-y-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-base text-slate-900 truncate">
                        {customer.name}
                      </h3>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-xs font-medium text-emerald-800 shrink-0">
                        {formatShortCustomerId(customer.id)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <Wifi className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="font-medium">{customer.packageName || '-'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums font-bold text-emerald-800">
                        {formatRupiah(customer.monthlyFee)}/bln
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          (customer.mikrotikStatus ?? 'Aktif') === 'Aktif'
                            ? 'text-emerald-700'
                            : customer.mikrotikStatus === 'Isolir'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {customer.mikrotikStatus ?? 'Aktif'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 pt-1 text-xs text-slate-500">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {customer.address || 'Alamat belum diisi'}
                      </span>
                    </p>
                    <p className="flex flex-wrap items-center gap-1.5 font-mono">
                      <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{customer.whatsapp || '-'}</span>
                      {customer.pppoeUsername && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600">
                            PPPoE: {customer.pppoeUsername}
                          </span>
                        </>
                      )}
                      {liveIp && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 font-semibold">
                            IP: {liveIp}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  {/* PENGGUNAAN DATA REAL-TIME */}
                  <div className="pt-2.5 mt-1 border-t border-slate-100 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                      <div className="flex items-center gap-1.5 font-mono text-slate-700">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isOnline
                              ? 'bg-emerald-500 animate-pulse'
                              : secret
                              ? 'bg-slate-400'
                              : 'bg-slate-300'
                          }`}
                        />
                        <span className="font-semibold">
                          {isOnline ? 'Online' : secret ? 'Offline' : 'Pemakaian'}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span>Up: {uptimeText}</span>
                      </div>

                      {(isOnline || downloadMbps > 0 || uploadMbps > 0) && (
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700">
                          <Activity className="w-3 h-3 shrink-0" />
                          <span>
                            ↓ {formatClientSpeedRate(downloadMbps)} · ↑{' '}
                            {formatClientSpeedRate(uploadMbps)}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-xl px-2.5 py-2 border border-slate-100">
                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500">Download</p>
                        <p className="text-xs font-bold font-mono tabular-nums text-slate-900 truncate">
                          {formatTrafficBytes(downloadBytes)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500">Upload</p>
                        <p className="text-xs font-bold font-mono tabular-nums text-slate-900 truncate">
                          {formatTrafficBytes(uploadBytes)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500">Total</p>
                        <p className="text-xs font-bold font-mono tabular-nums text-emerald-800 truncate">
                          {formatTrafficBytes(totalBytes)}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 shrink-0">
                  {canAccessRemoteOnt && (
                    <button
                      type="button"
                      onClick={() => onOpenRemoteOnt(customer)}
                      title={`Remote Router / ONT ${customer.name}`}
                      aria-label={`Remote Router / ONT ${customer.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-cyan-50 hover:bg-cyan-100 text-cyan-700 flex items-center justify-center transition cursor-pointer"
                    >
                      <Globe className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onEditCustomer(customer)}
                    title={canFullManage ? `Edit ${customer.name}` : `Edit Alamat & No. HP ${customer.name}`}
                    aria-label={canFullManage ? `Edit ${customer.name}` : `Edit Alamat & No. HP ${customer.name}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center justify-center transition cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  {canFullManage && (
                    <button
                      type="button"
                      onClick={() => onDeleteCustomer(customer)}
                      aria-label={`Hapus ${customer.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-red-50 hover:bg-red-100 text-red-700 flex items-center justify-center transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
