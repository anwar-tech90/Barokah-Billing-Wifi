import { AlertTriangle, CheckCircle2, CloudOff, RefreshCw } from 'lucide-react';
import type { CloudSyncState } from '../services/supabaseData';
import { formatTimeOnlyIndo } from '../utils/billing';

interface CloudSyncBadgeProps {
  syncState: CloudSyncState;
  variant?: 'topbar' | 'mobile' | 'sidebar';
  userEmail?: string;
  onClick?: () => void;
}

export function CloudSyncBadge({
  syncState,
  variant = 'topbar',
  userEmail,
  onClick,
}: CloudSyncBadgeProps) {
  const { status, lastSyncedAt, errorMessage, counts } = syncState;
  const timeLabel = lastSyncedAt ? formatTimeOnlyIndo(lastSyncedAt) : '';

  if (variant === 'sidebar') {
    const toneClass =
      status === 'error'
        ? 'bg-red-950/60 border-red-700/60 text-red-100'
        : status === 'offline'
        ? 'bg-amber-950/60 border-amber-700/60 text-amber-100'
        : 'bg-emerald-900/70 border-emerald-800 text-emerald-100';

    return (
      <button
        type="button"
        onClick={onClick}
        title={errorMessage || 'Klik untuk sinkronisasi Supabase Cloud'}
        className={`w-full text-left rounded-xl border px-3 py-2.5 transition hover:brightness-110 cursor-pointer space-y-1 ${toneClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
            {status === 'syncing' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-300 shrink-0" />
            ) : status === 'offline' ? (
              <CloudOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            ) : status === 'error' ? (
              <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            )}
            <span>
              {status === 'syncing'
                ? 'Menyinkronkan Cloud...'
                : status === 'offline'
                ? 'Mode Offline'
                : status === 'error'
                ? 'Gagal Sync Cloud'
                : 'Supabase Cloud Aktif'}
            </span>
          </span>
          {timeLabel && (
            <span className="text-[10px] font-mono text-emerald-300/90 shrink-0">
              {timeLabel}
            </span>
          )}
        </div>
        {userEmail && (
          <p className="text-[10px] font-mono text-emerald-200/80 truncate">{userEmail}</p>
        )}
        <p className="text-[10px] text-emerald-200/75 font-mono">
          {counts.customers} Plg · {counts.invoices} Inv · {counts.transactions} Trx ·{' '}
          {counts.activityLogs} Log
        </p>
      </button>
    );
  }

  if (variant === 'mobile') {
    const mobileClass =
      status === 'error'
        ? 'bg-red-500/25 text-red-100 border-red-300/40'
        : status === 'offline'
        ? 'bg-amber-500/25 text-amber-100 border-amber-300/40'
        : 'bg-white/15 text-emerald-100 border-white/20';

    return (
      <button
        type="button"
        onClick={onClick}
        aria-label="Status Sinkronisasi Cloud"
        title={errorMessage || 'Sinkronisasi Supabase Cloud'}
        className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${mobileClass}`}
      >
        {status === 'syncing' ? (
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : status === 'offline' ? (
          <CloudOff className="w-3.5 h-3.5 shrink-0" />
        ) : status === 'error' ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
        )}
        <span className="whitespace-nowrap">
          {status === 'syncing'
            ? 'Sync...'
            : status === 'offline'
            ? 'Offline'
            : status === 'error'
            ? 'Sync Gagal'
            : timeLabel
            ? `Sync ${timeLabel.slice(0, 5)}`
            : 'Tersinkron'}
        </span>
      </button>
    );
  }

  const topbarClass =
    status === 'error'
      ? 'bg-red-50 hover:bg-red-100 border-red-200 text-red-700'
      : status === 'offline'
      ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800'
      : status === 'syncing'
      ? 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-800'
      : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800';

  return (
    <button
      type="button"
      onClick={onClick}
      title={errorMessage || 'Klik untuk sinkronisasi manual dengan Supabase Cloud'}
      className={`hidden lg:inline-flex min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${topbarClass}`}
    >
      {status === 'syncing' ? (
        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
      ) : status === 'offline' ? (
        <CloudOff className="w-3.5 h-3.5 shrink-0" />
      ) : status === 'error' ? (
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
      )}
      <span>
        {status === 'syncing'
          ? 'Menyinkronkan Cloud...'
          : status === 'offline'
          ? 'Cloud Offline'
          : status === 'error'
          ? 'Sync Error · Coba Lagi'
          : `Cloud Tersinkron${timeLabel ? ` · ${timeLabel.slice(0, 5)}` : ''}`}
      </span>
    </button>
  );
}
