import React, { useRef, useState } from 'react';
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
import type { Customer } from '../types/billing';
import {
  formatClientSpeedRate,
  formatRupiah,
  formatTrafficBytes,
} from '../utils/billing';
import { ExportMenuButton } from './ExportMenuButton';

interface CustomersViewProps {
  customers: Customer[];
  totalCount: number;
  searchQuery: string;
  canImportExport?: boolean;
  canAddCustomer?: boolean;
  canDeleteCustomer?: boolean;
  isKasirRestricted?: boolean;
  onSearchChange: (q: string) => void;
  onAddCustomer: () => void;
  onEditCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customer: Customer) => void;
  onImportFile: (file: File) => void;
  onExportCustomersExcel: () => void;
  onExportCustomersCSV: () => void;
  onDownloadTemplate: () => void;
  onOpenRemoteOnt: (customer: Customer) => void;
  onRefreshCustomerUsage?: (customer: Customer) => Promise<void>;
}

export function CustomersView({
  customers,
  totalCount,
  searchQuery,
  canImportExport = true,
  canAddCustomer = true,
  canDeleteCustomer = true,
  isKasirRestricted = false,
  onSearchChange,
  onAddCustomer,
  onEditCustomer,
  onDeleteCustomer,
  onImportFile,
  onExportCustomersExcel,
  onExportCustomersCSV,
  onDownloadTemplate,
  onOpenRemoteOnt,
  onRefreshCustomerUsage,
}: CustomersViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportFile(file);
    }
    e.target.value = '';
  };

  const handleRefreshOne = async (customer: Customer) => {
    if (!onRefreshCustomerUsage) return;
    setRefreshingId(customer.id);
    try {
      await onRefreshCustomerUsage(customer);
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* TOOLBAR */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base text-slate-900">
              Manajemen Pelanggan ({totalCount})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isKasirRestricted
                ? 'Akses Kasir: lihat daftar pelanggan Admin induk, ubah Alamat & Nomor HP, dan remote router pelanggan.'
                : canImportExport
                ? 'Kelola data pelanggan, import massal, dan export data pelanggan ke CSV atau Excel.'
                : 'Kelola data pelanggan dan koneksi PPPoE MikroTik milik Admin induk.'}
            </p>
          </div>

          {canAddCustomer && (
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

        {/* IMPORT & EXPORT EXCEL/CSV (Khusus Admin / Super Admin) */}
        {canImportExport && (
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
                {canAddCustomer
                  ? 'Belum ada pelanggan terdaftar. Tambahkan pelanggan baru untuk mulai mencatat layanan.'
                  : 'Belum ada pelanggan terdaftar dari Admin induk Anda.'}
              </p>
              {canAddCustomer && (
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
            const dlBytes = customer.usageDownloadBytes ?? 0;
            const ulBytes = customer.usageUploadBytes ?? 0;
            const totBytes = customer.usageTotalBytes ?? dlBytes + ulBytes;
            const isRefreshing = refreshingId === customer.id;

            return (
              <article
                key={customer.id}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-base text-slate-900 truncate">
                        {customer.name}
                      </h3>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-xs font-medium text-emerald-800 shrink-0">
                        {customer.id}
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
                      <span className="truncate">{customer.address || 'Alamat belum diisi'}</span>
                    </p>
                    <p className="flex flex-wrap items-center gap-1.5 font-mono">
                      <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{customer.whatsapp || '-'}</span>
                      {customer.pppoeUsername && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600">PPPoE: {customer.pppoeUsername}</span>
                        </>
                      )}
                      {customer.lastIpAddress && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 font-semibold">
                            IP: {customer.lastIpAddress}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  {/* REAL-TIME DATA USAGE: UNDUH, UNGGAH, TOTAL */}
                  <div className="pt-2 mt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <Activity className="w-3 h-3 shrink-0" />
                        Unduh: {formatTrafficBytes(dlBytes)}
                      </span>
                      <span>Unggah: {formatTrafficBytes(ulBytes)}</span>
                      <span className="font-bold text-slate-800">
                        Total: {formatTrafficBytes(totBytes)}
                      </span>
                      {(customer.usageDownloadMbps || customer.usageUploadMbps) ? (
                        <span className="text-blue-700">
                          ({formatClientSpeedRate(customer.usageDownloadMbps)}/
                          {formatClientSpeedRate(customer.usageUploadMbps)})
                        </span>
                      ) : null}
                    </div>
                    {onRefreshCustomerUsage && customer.pppoeUsername && (
                      <button
                        type="button"
                        disabled={isRefreshing}
                        onClick={() => void handleRefreshOne(customer)}
                        title="Refresh pemakaian data real-time"
                        className="px-2 py-0.5 rounded-md bg-slate-50 hover:bg-emerald-50 border border-slate-200 text-emerald-800 font-sans font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
                        <span>Live</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenRemoteOnt(customer)}
                    title={`Remote Router / ONT ${customer.name}`}
                    aria-label={`Remote Router / ONT ${customer.name}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-cyan-50 hover:bg-cyan-100 text-cyan-700 flex items-center justify-center transition cursor-pointer"
                  >
                    <Globe className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditCustomer(customer)}
                    title={
                      isKasirRestricted
                        ? `Ubah Alamat & Nomor HP ${customer.name}`
                        : `Edit ${customer.name}`
                    }
                    aria-label={
                      isKasirRestricted
                        ? `Ubah Alamat & Nomor HP ${customer.name}`
                        : `Edit ${customer.name}`
                    }
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center justify-center transition cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  {canDeleteCustomer && (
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
