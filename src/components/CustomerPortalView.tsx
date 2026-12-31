import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileText,
  Headset,
  History,
  Home,
  LogOut,
  MessageCircle,
  Phone,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
  User,
  Wifi,
  X,
} from 'lucide-react';
import type { CustomerPortalData, ExtraBankAccount, SupportTicket } from '../types/billing';
import { AppLogo } from './AppLogo';
import {
  formatClientSpeedRate,
  formatDateTimeIndo,
  formatDateTimeWIB,
  formatMikrotikUptime,
  formatRupiah,
  formatTanggalLengkap,
  formatTrafficBytes,
  getMonthYearLabel,
  normalizePhoneForWA,
} from '../utils/billing';
import { getValidExtraBankAccounts } from '../utils/officialReceipt';
import { loadPublicQrisFromReceiptSettings } from '../services/supabaseCloud';

type ClientTab = 'home' | 'billing' | 'history' | 'account';

interface CustomerPortalViewProps {
  customerToken: string;
  portalData: CustomerPortalData;
  onUpdatePortal: (next: CustomerPortalData) => void;
  onLogout: () => void;
}

function getStatusPillStyle(status: string) {
  if (status === 'Aktif' || status === 'Lunas') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'Belum Masuk Periode') {
    return 'bg-sky-50 text-sky-800 border-sky-200';
  }
  if (status === 'Isolir' || status === 'Tunggakan/Terlambat') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function getTicketStatusBadge(status: SupportTicket['status']) {
  if (status === 'Selesai') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Proses') return 'bg-blue-50 text-blue-700 border-blue-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

export function CustomerPortalView({
  customerToken,
  portalData,
  onUpdatePortal,
  onLogout,
}: CustomerPortalViewProps) {
  const [activeTab, setActiveTab] = useState<ClientTab>('home');
  const [refreshing, setRefreshing] = useState(false);
  const [copiedAccountKey, setCopiedAccountKey] = useState<string | null>(null);
  const [gangguanOpen, setGangguanOpen] = useState(false);
  const [issueText, setIssueText] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [qrisPreviewOpen, setQrisPreviewOpen] = useState(false);
  const [cloudQrisUrl, setCloudQrisUrl] = useState<string | null>(null);
  const [cloudExtraBanks, setCloudExtraBanks] = useState<ExtraBankAccount[] | null>(null);
  const [qrisImgError, setQrisImgError] = useState(false);

  const paymentSectionRef = useRef<HTMLDivElement>(null);

  const { customer, packageInfo, billingPeriod, payments, tickets, branding, usage } =
    portalData;

  const normalizeRenderableQrisUrl = (raw?: string | null): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed) && trimmed.length <= 2048) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return trimmed;
      } catch {
        return '';
      }
    }
    if (
      trimmed.startsWith('/') &&
      !trimmed.startsWith('//') &&
      trimmed.length <= 512 &&
      !trimmed.includes('\\') &&
      !trimmed.includes('..') &&
      !/\s/.test(trimmed)
    ) {
      return trimmed;
    }
    const dataMatch = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (dataMatch) {
      const mime = dataMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : dataMatch[1].toLowerCase();
      const cleanB64 = dataMatch[2].replace(/\s+/g, '');
      if (cleanB64) return `data:image/${mime};base64,${cleanB64}`;
    }
    return '';
  };

  const effectiveQrisUrl =
    normalizeRenderableQrisUrl(cloudQrisUrl) || normalizeRenderableQrisUrl(branding.qrisUrl);
  const isQrisDataUri = effectiveQrisUrl.startsWith('data:image/');
  const validExtraBanks = getValidExtraBankAccounts(
    cloudExtraBanks && cloudExtraBanks.length > 0 ? cloudExtraBanks : branding.extraBanks
  );
  const primaryAccountValue = (branding.bankAccountNumber || branding.bankInfo || '').trim();
  const hasPrimaryAccount = Boolean(primaryAccountValue);

  useEffect(() => {
    setQrisImgError(false);
  }, [effectiveQrisUrl]);

  useEffect(() => {
    const wsId = branding.workspaceId;
    setCloudQrisUrl(null);
    setCloudExtraBanks(null);
    if (!wsId) return;
    let active = true;
    void loadPublicQrisFromReceiptSettings(wsId).then((res) => {
      if (!active) return;
      if (!res) return;
      const safeCloudQris = normalizeRenderableQrisUrl(res.qrisUrl);
      if (safeCloudQris) {
        setCloudQrisUrl(safeCloudQris);
      }
      if (Array.isArray(res.extraBanks) && res.extraBanks.length > 0) {
        setCloudExtraBanks(res.extraBanks);
      }
    });
    return () => {
      active = false;
    };
  }, [branding.workspaceId, branding.qrisUrl, usage.updatedAt]);

  const displayBrand = (branding.businessName || branding.waBrandName || '').trim();
  const displaySpeed = packageInfo?.speed || customer.packageName || '-';
  const clientStatus = customer.mikrotikStatus || 'Aktif';
  const adminWaNormalized = normalizePhoneForWA(branding.adminWa);

  const updatedDate = new Date(usage.updatedAt);
  const updatedTimeText = Number.isNaN(updatedDate.getTime())
    ? '--:--'
    : `${String(updatedDate.getHours()).padStart(2, '0')}:${String(
        updatedDate.getMinutes()
      ).padStart(2, '0')}`;

  const handleRefresh = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const headers: Record<string, string> = {};
        if (customerToken) {
          headers.Authorization = `Bearer ${customerToken}`;
        }
        const res = await fetch('/api/customer/portal', {
          credentials: 'include',
          headers,
        });
        const json = (await res.json()) as {
          ok?: boolean;
          portal?: CustomerPortalData;
        };
        if (res.ok && json.ok && json.portal) {
          onUpdatePortal(json.portal);
        }
      } catch {
        // Ignore transient refresh failure
      } finally {
        if (!silent) setRefreshing(false);
      }
    },
    [customerToken, onUpdatePortal]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      void handleRefresh(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [handleRefresh]);

  const handleCopyAccount = (key: string, value: string) => {
    const acc = value.trim();
    if (!acc) return;
    void navigator.clipboard?.writeText(acc);
    setCopiedAccountKey(key);
    window.setTimeout(() => {
      setCopiedAccountKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleBayarClick = () => {
    if (activeTab === 'home' && paymentSectionRef.current) {
      paymentSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      setActiveTab('billing');
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setTicketFeedback(null);
    const clean = issueText.trim();
    if (clean.length < 5) {
      setTicketFeedback({
        type: 'error',
        text: 'Jelaskan kendala Anda minimal 5 karakter.',
      });
      return;
    }

    setSubmittingTicket(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (customerToken) {
        headers.Authorization = `Bearer ${customerToken}`;
      }
      const res = await fetch('/api/customer/tickets', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ issue: clean }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        ticket?: SupportTicket;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.ticket) {
        setTicketFeedback({
          type: 'error',
          text: json.error || 'Gagal mengirim laporan gangguan.',
        });
        return;
      }
      onUpdatePortal({
        ...portalData,
        tickets: [json.ticket, ...tickets],
      });
      setIssueText('');
      setTicketFeedback({
        type: 'success',
        text: 'Laporan gangguan terkirim ke Admin/Teknisi dan akan segera ditindaklanjuti.',
      });
    } catch {
      setTicketFeedback({
        type: 'error',
        text: 'Tidak dapat menghubungi server. Coba lagi.',
      });
    } finally {
      setSubmittingTicket(false);
    }
  };

  const waPaymentLink = adminWaNormalized
    ? `https://wa.me/${adminWaNormalized}?text=${encodeURIComponent(
        `Halo Admin ${displayBrand}, saya ${customer.name} (PPPoE: ${
          customer.pppoeUsername || '-'
        }) ingin konfirmasi pembayaran tagihan WiFi bulan ${
          billingPeriod.label
        } sebesar ${formatRupiah(customer.monthlyFee)}.`
      )}`
    : '#';

  const waAdminLink = adminWaNormalized
    ? `https://wa.me/${adminWaNormalized}?text=${encodeURIComponent(
        `Halo Admin ${displayBrand}, saya ${customer.name} (PPPoE: ${
          customer.pppoeUsername || '-'
        }).`
      )}`
    : '#';

  const renderPaymentSection = () => (
    <div ref={paymentSectionRef} className="space-y-2.5">
      <div className="flex items-center gap-2 px-1">
        <div className="w-5 h-5 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center">
          <CreditCard className="w-3.5 h-3.5" />
        </div>
        <h2 className="font-bold text-sm text-slate-900">Cara Bayar</h2>
      </div>

      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-4">
        <div className="space-y-3">
          {/* Rekening Utama */}
          {(hasPrimaryAccount || validExtraBanks.length === 0) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900">
                  {branding.bankName || 'Transfer Bank'}
                </p>
                {hasPrimaryAccount && validExtraBanks.length > 0 && (
                  <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                    Utama
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 tracking-tight break-all">
                  {primaryAccountValue || 'Hubungi Admin'}
                </p>
                {hasPrimaryAccount && (
                  <button
                    type="button"
                    onClick={() => handleCopyAccount('primary', primaryAccountValue)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-700 hover:bg-emerald-50 inline-flex items-center gap-1 shrink-0 transition cursor-pointer"
                  >
                    {copiedAccountKey === 'primary' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedAccountKey === 'primary' ? 'Disalin' : 'Salin'}</span>
                  </button>
                )}
              </div>
              {branding.bankAccountHolder && (
                <p className="text-xs sm:text-sm text-slate-500">
                  a.n. {branding.bankAccountHolder}
                </p>
              )}
            </div>
          )}

          {/* Rekening / Metode Pembayaran Opsional (Multi-Bank) */}
          {validExtraBanks.length > 0 && (
            <div className={hasPrimaryAccount ? 'pt-3 border-t border-slate-100 space-y-2.5' : 'space-y-2.5'}>
              {hasPrimaryAccount && (
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Rekening / E-Wallet Alternatif
                </p>
              )}
              {validExtraBanks.map((bank, idx) => {
                const cardKey = bank.id || `extra-${idx}`;
                const isCopied = copiedAccountKey === cardKey;
                return (
                  <div
                    key={cardKey}
                    className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 space-y-1"
                  >
                    <p className="text-xs sm:text-sm font-bold text-slate-900">
                      {bank.bank_name}
                    </p>
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-base sm:text-lg font-extrabold font-mono tabular-nums text-slate-900 tracking-tight break-all">
                        {bank.account_number}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleCopyAccount(cardKey, bank.account_number)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-emerald-50 hover:border-emerald-200 text-xs font-bold text-emerald-700 inline-flex items-center gap-1 shrink-0 transition cursor-pointer"
                      >
                        {isCopied ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{isCopied ? 'Disalin' : 'Salin'}</span>
                      </button>
                    </div>
                    {bank.account_holder && (
                      <p className="text-xs text-slate-600">a.n. {bank.account_holder}</p>
                    )}
                    {bank.note && (
                      <p className="text-[11px] text-slate-500">{bank.note}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          {effectiveQrisUrl && !qrisImgError ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <QrCode className="w-4 h-4 text-emerald-700" />
                  <span>Pembayaran via QRIS</span>
                </p>
                <button
                  type="button"
                  onClick={() => setQrisPreviewOpen(true)}
                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Perbesar QRIS
                </button>
              </div>
              <button
                type="button"
                onClick={() => setQrisPreviewOpen(true)}
                className="block mx-auto bg-white p-2.5 rounded-xl border border-slate-200 hover:border-emerald-300 transition cursor-pointer"
              >
                <img
                  src={effectiveQrisUrl}
                  alt="QRIS Pembayaran"
                  referrerPolicy={isQrisDataUri ? undefined : 'no-referrer'}
                  onError={() => setQrisImgError(true)}
                  className="w-48 h-48 object-contain mx-auto"
                />
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Scan QRIS dari aplikasi e-wallet atau mobile banking Anda.
              </p>
            </div>
          ) : (
            <p className="text-xs sm:text-sm text-slate-600">
              {qrisImgError
                ? 'Gambar QRIS gagal dimuat. Tekan Refresh atau hubungi Admin.'
                : 'Admin belum mengunggah gambar QRIS. Silakan transfer ke rekening di atas atau hubungi Admin.'}
            </p>
          )}
        </div>

        {adminWaNormalized && (
          <a
            href={waPaymentLink}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>Konfirmasi Pembayaran ke Admin</span>
          </a>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f4f8f5] pb-24">
      {/* CURVED GREEN HERO HEADER (SESUAI GAMBAR 2) */}
      <header className="relative bg-gradient-to-br from-emerald-800 via-emerald-700 to-emerald-600 text-white pt-5 pb-12 px-4 sm:px-6 overflow-hidden">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AppLogo
              src={branding.logoUrl}
              alt={`Logo ${displayBrand || 'Usaha'}`}
              allowEmptyPlaceholder
              placeholderText={displayBrand ? displayBrand.slice(0, 2) : ''}
              className="w-10 h-10 rounded-xl bg-white p-0.5 overflow-hidden flex items-center justify-center shrink-0 shadow-xs"
              imgClassName="w-full h-full object-contain rounded-lg"
            />
            <span className="font-bold text-lg sm:text-xl tracking-tight truncate">
              {displayBrand || (
                <span className="opacity-70 font-normal italic text-base">Nama Usaha</span>
              )}
            </span>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            aria-label="Perbarui data pelanggan"
            className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Perbarui</span>
          </button>
        </div>

        <div className="max-w-2xl mx-auto mt-4">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
            Halo, {customer.name}
          </h1>
        </div>

        {/* White curved wave bottom edge matching Gambar 2 */}
        <svg
          viewBox="0 0 1440 60"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 w-full h-7 text-[#f4f8f5] fill-current pointer-events-none"
        >
          <path d="M0,36 C360,0 1080,68 1440,22 L1440,60 L0,60 Z" />
        </svg>
      </header>

      {/* MAIN CONTENT */}
      <main className="max-w-2xl mx-auto px-4 sm:px-6 -mt-4 relative z-10 space-y-4">
        {activeTab === 'home' && (
          <>
            {/* KARTU PAKET & STATUS */}
            <section className="bg-white rounded-2xl p-4 border border-emerald-100/80 shadow-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <Wifi className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm sm:text-base text-slate-900 truncate">
                    {packageInfo?.name || customer.packageName || 'Paket WiFi'}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {displaySpeed} · {displayBrand}
                  </p>
                  <p className="text-xs font-bold font-mono text-slate-900 mt-0.5 truncate">
                    {customer.pppoeUsername || customer.id}
                  </p>
                </div>
              </div>

              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border shrink-0 ${getStatusPillStyle(
                  clientStatus
                )}`}
              >
                {clientStatus}
              </span>
            </section>

            {/* TAGIHAN BULAN INI */}
            <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-bold text-base text-slate-900">Tagihan bulan ini</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {billingPeriod.status === 'Belum Masuk Periode' && billingPeriod.firstBillingLabel
                      ? `${billingPeriod.label} · mulai ditagih ${billingPeriod.firstBillingLabel}`
                      : `${billingPeriod.label} · jatuh tempo ${billingPeriod.dueDateIso}`}
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border shrink-0 ${getStatusPillStyle(
                    billingPeriod.status
                  )}`}
                >
                  {billingPeriod.status === 'Belum Masuk Periode'
                    ? 'Belum ada tagihan'
                    : billingPeriod.status === 'Belum Bayar'
                    ? 'Belum bayar'
                    : billingPeriod.status === 'Tunggakan/Terlambat'
                    ? 'Terlambat'
                    : 'Lunas'}
                </span>
              </div>

              <p className="text-3xl font-extrabold font-mono tabular-nums text-slate-900 tracking-tight">
                {billingPeriod.status === 'Belum Masuk Periode'
                  ? formatRupiah(0)
                  : formatRupiah(customer.monthlyFee)}
              </p>

              {billingPeriod.status === 'Belum Masuk Periode' ? (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  <p className="font-semibold">
                    Tagihan pertama Anda dijadwalkan mulai{' '}
                    <span className="font-bold">
                      {billingPeriod.firstBillingLabel || 'bulan berikutnya'}
                    </span>
                    . Saat ini belum ada tagihan untuk bulan berjalan.
                  </p>
                </div>
              ) : billingPeriod.status === 'Lunas' && billingPeriod.currentPayment ? (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs text-emerald-900">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    Dibayar {formatTanggalLengkap(billingPeriod.currentPayment.paidDate)} (
                    {billingPeriod.currentPayment.method})
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="font-bold text-emerald-800 hover:underline shrink-0 cursor-pointer"
                  >
                    Riwayat
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleBayarClick}
                  className="w-full min-h-[46px] rounded-xl bg-[#438e4c] hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xs transition cursor-pointer"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Bayar</span>
                </button>
              )}
            </section>

            {/* 3 TOMBOL CEPAT: RIWAYAT, GANGGUAN, PROFIL */}
            <section className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className="bg-white hover:bg-emerald-50/50 rounded-2xl py-3.5 px-2 border border-emerald-100/80 shadow-xs flex flex-col items-center justify-center gap-2 transition cursor-pointer min-h-[92px]"
              >
                <div className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
                  <History className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold text-slate-800">Riwayat</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTicketFeedback(null);
                  setGangguanOpen(true);
                }}
                className="bg-white hover:bg-emerald-50/50 rounded-2xl py-3.5 px-2 border border-emerald-100/80 shadow-xs flex flex-col items-center justify-center gap-2 transition cursor-pointer min-h-[92px]"
              >
                <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <Headset className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold text-slate-800">Gangguan</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('account')}
                className="bg-white hover:bg-emerald-50/50 rounded-2xl py-3.5 px-2 border border-emerald-100/80 shadow-xs flex flex-col items-center justify-center gap-2 transition cursor-pointer min-h-[92px]"
              >
                <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold text-slate-800">Profil</span>
              </button>
            </section>

            {/* PAKET ANDA */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-2 px-1">
                <Wifi className="w-4 h-4 text-emerald-700" />
                <h2 className="font-bold text-sm text-slate-900">Paket Anda</h2>
              </div>

              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center">
                  <Wifi className="w-5 h-5" />
                </div>
                <div className="pt-1">
                  <p className="text-base font-extrabold text-slate-900">{displaySpeed}</p>
                  <p className="text-xs text-slate-500">Kecepatan</p>
                </div>
                {(packageInfo?.downloadSpeed || packageInfo?.uploadSpeed) && (
                  <p className="text-xs text-slate-600 font-mono">
                    Download {packageInfo.downloadSpeed || '-'} · Upload{' '}
                    {packageInfo.uploadSpeed || '-'}
                  </p>
                )}
                {packageInfo?.description && (
                  <p className="text-xs text-slate-600 leading-relaxed pt-1 border-t border-slate-100">
                    {packageInfo.description}
                  </p>
                )}
              </div>
            </section>

            {/* PENGGUNAAN */}
            <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold text-sm sm:text-base text-slate-900">
                    Penggunaan
                  </h2>
                  <p className="text-xs text-slate-500">Diperbarui {updatedTimeText}</p>
                  <p className="text-sm font-bold text-slate-900 mt-1 font-mono">
                    Uptime{' '}
                    {usage.uptime
                      ? formatMikrotikUptime(usage.uptime)
                      : usage.online
                      ? 'Terhubung'
                      : 'Tidak aktif'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void handleRefresh(false)}
                  aria-label="Refresh pemakaian"
                  className="min-h-[36px] min-w-[36px] rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-emerald-700 flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <p className="text-xs text-slate-500">Unduh (Download)</p>
                  <p className="mt-0.5 text-sm sm:text-base font-extrabold font-mono tabular-nums text-slate-900">
                    {formatTrafficBytes(usage.downloadBytes)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Unggah (Upload)</p>
                  <p className="mt-0.5 text-sm sm:text-base font-extrabold font-mono tabular-nums text-slate-900">
                    {formatTrafficBytes(usage.uploadBytes)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Total Pemakaian</p>
                  <p className="mt-0.5 text-sm sm:text-base font-extrabold font-mono tabular-nums text-emerald-800">
                    {formatTrafficBytes(usage.totalBytes)}
                  </p>
                </div>
              </div>

              <p className="text-xs font-bold font-mono text-slate-800 pt-1">
                {formatClientSpeedRate(usage.downloadMbps)} unduh ·{' '}
                {formatClientSpeedRate(usage.uploadMbps)} unggah
              </p>

              <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                    <Smartphone className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900">
                      Perangkat Terhubung:{' '}
                      <span className="font-mono text-emerald-800">
                        {typeof customer.connectedDevicesCount === 'number'
                          ? `${customer.connectedDevicesCount} device`
                          : 'Belum diisi'}
                      </span>
                    </p>
                    {customer.connectedDevicesUpdatedAt && (
                      <p className="text-[10.5px] font-mono text-slate-400">
                        Diperbarui {formatDateTimeWIB(customer.connectedDevicesUpdatedAt)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* CARA BAYAR */}
            {renderPaymentSection()}
          </>
        )}

        {activeTab === 'billing' && (
          <div className="space-y-4">
            <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-bold text-base text-slate-900">
                    Tagihan Bulan Ini
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Periode {billingPeriod.label} · Pemakaian {billingPeriod.usageLabel}
                  </p>
                  <p className="text-xs text-slate-500">
                    Jatuh tempo {billingPeriod.dueDateIso}
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border shrink-0 ${getStatusPillStyle(
                    billingPeriod.status
                  )}`}
                >
                  {billingPeriod.status === 'Belum Masuk Periode'
                    ? 'Belum ada tagihan'
                    : billingPeriod.status === 'Belum Bayar'
                    ? 'Belum bayar'
                    : billingPeriod.status === 'Tunggakan/Terlambat'
                    ? 'Terlambat'
                    : 'Lunas'}
                </span>
              </div>

              <p className="text-3xl font-extrabold font-mono tabular-nums text-slate-900">
                {billingPeriod.status === 'Belum Masuk Periode'
                  ? formatRupiah(0)
                  : formatRupiah(customer.monthlyFee)}
              </p>

              {billingPeriod.status === 'Belum Masuk Periode' && (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                  <p className="font-bold">Belum Masuk Periode Tagihan</p>
                  <p>
                    Jadwal tagihan pertama dimulai pada{' '}
                    <strong>{billingPeriod.firstBillingLabel || 'bulan berikutnya'}</strong>.
                  </p>
                </div>
              )}

              {billingPeriod.currentPayment && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    Pembayaran Lunas
                  </p>
                  <p>
                    Tanggal bayar: {formatTanggalLengkap(billingPeriod.currentPayment.paidDate)} ·{' '}
                    {billingPeriod.currentPayment.method}
                  </p>
                </div>
              )}
            </section>

            {renderPaymentSection()}
          </div>
        )}

        {activeTab === 'history' && (
          <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base text-slate-900">
                  Riwayat Pembayaran ({payments.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Catatan tagihan yang telah dibayarkan untuk akun Anda.
                </p>
              </div>
              <History className="w-5 h-5 text-emerald-700 shrink-0" />
            </div>

            {payments.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                Belum ada riwayat pembayaran yang tercatat.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-900">
                        {getMonthYearLabel(p.billingMonth, p.billingYear)}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatTanggalLengkap(p.paidDate)} · {p.method}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold font-mono tabular-nums text-sm text-emerald-800">
                        {formatRupiah(p.amount)}
                      </p>
                      <span className="inline-block text-[11px] font-bold text-emerald-700">
                        Lunas
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'account' && (
          <div className="space-y-4">
            <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3.5">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <User className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-bold text-base text-slate-900 truncate">
                    {customer.name}
                  </h2>
                  <p className="text-xs font-mono text-slate-500">
                    ID: {customer.id} · PPPoE: {customer.pppoeUsername || '-'}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-slate-500">Username PPPoE</span>
                  <span className="font-mono font-bold text-slate-900">
                    {customer.pppoeUsername || '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 py-1 border-t border-slate-100">
                  <span className="text-slate-500">No. HP / WhatsApp</span>
                  <span className="font-mono font-bold text-slate-900">
                    {customer.whatsapp || '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 py-1 border-t border-slate-100">
                  <span className="text-slate-500">Paket WiFi</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {packageInfo?.name || customer.packageName || '-'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-4 py-1 border-t border-slate-100">
                  <span className="text-slate-500 shrink-0">Alamat</span>
                  <span className="font-medium text-slate-800 text-right">
                    {customer.address || '-'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-4 py-1 border-t border-slate-100">
                  <span className="text-slate-500 shrink-0">Perangkat Terhubung</span>
                  <div className="text-right">
                    <span className="font-mono font-bold text-slate-900">
                      {typeof customer.connectedDevicesCount === 'number'
                        ? `${customer.connectedDevicesCount} device`
                        : 'Belum diisi'}
                    </span>
                    {customer.connectedDevicesUpdatedAt && (
                      <p className="text-[10px] font-mono text-slate-400">
                        {formatDateTimeWIB(customer.connectedDevicesUpdatedAt)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* INFO KONTAK ADMIN & TOMBOL WA ADMIN */}
            <section className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-100/80 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-slate-900">
                    Kontak Admin {displayBrand}
                  </h3>
                  <p className="text-xs font-mono text-slate-600 mt-0.5 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{branding.adminWa}</span>
                  </p>
                </div>
              </div>

              {adminWaNormalized && (
                <a
                  href={waAdminLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Chat WhatsApp Admin</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  setTicketFeedback(null);
                  setGangguanOpen(true);
                }}
                className="w-full min-h-[44px] rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Headset className="w-4 h-4" />
                <span>Laporan Gangguan ({tickets.length})</span>
              </button>

              <button
                type="button"
                onClick={onLogout}
                className="w-full min-h-[44px] rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Keluar dari Akun Pelanggan</span>
              </button>
            </section>
          </div>
        )}
      </main>

      {/* BOTTOM NAVIGATION BAR (4 TAB SESUAI GAMBAR 2 & 3) */}
      <nav
        aria-label="Navigasi portal pelanggan"
        className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200"
      >
        <div className="max-w-2xl mx-auto grid grid-cols-4 gap-1 px-2 py-1.5">
          {(
            [
              { id: 'home', label: 'Beranda', icon: Home },
              { id: 'billing', label: 'Tagihan', icon: FileText },
              { id: 'history', label: 'Riwayat', icon: History },
              { id: 'account', label: 'Akun', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[48px] rounded-2xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
                  active
                    ? 'bg-[#438e4c] text-white font-bold shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="text-[11px] leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* MODAL LAPORAN GANGGUAN */}
      {gangguanOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                <Headset className="w-5 h-5 text-emerald-700" />
                <span>Laporan Gangguan</span>
              </h3>
              <button
                type="button"
                onClick={() => setGangguanOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitTicket(e)} className="space-y-3 mb-4">
              {ticketFeedback && (
                <div
                  className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2 border ${
                    ticketFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {ticketFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{ticketFeedback.text}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jelaskan kendala WiFi / koneksi Anda
                </label>
                <textarea
                  rows={3}
                  required
                  value={issueText}
                  onChange={(e) => setIssueText(e.target.value)}
                  placeholder="Contoh: Lampu LOS merah berkedip sejak pagi / internet lambat..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <button
                type="submit"
                disabled={submittingTicket}
                className="w-full min-h-[44px] rounded-xl bg-[#438e4c] hover:bg-emerald-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>
                  {submittingTicket ? 'Mengirim Laporan...' : 'Kirim Laporan Gangguan'}
                </span>
              </button>
            </form>

            <div className="border-t border-slate-100 pt-3 flex-1 overflow-y-auto space-y-2.5">
              <p className="text-xs font-bold text-slate-700">
                Riwayat Laporan Anda ({tickets.length})
              </p>
              {tickets.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Belum ada laporan gangguan yang dikirim.
                </p>
              ) : (
                tickets.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">
                        {formatDateTimeIndo(t.createdAt)}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${getTicketStatusBadge(
                          t.status
                        )}`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800">{t.issue}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL PREVIEW QRIS */}
      {qrisPreviewOpen && effectiveQrisUrl && !qrisImgError && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-3 text-center">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">
                QRIS {displayBrand}
              </h3>
              <button
                type="button"
                onClick={() => setQrisPreviewOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={effectiveQrisUrl}
              alt="QRIS Pembayaran"
              referrerPolicy={isQrisDataUri ? undefined : 'no-referrer'}
              onError={() => setQrisImgError(true)}
              className="w-72 h-72 object-contain mx-auto border border-slate-200 rounded-xl p-2 bg-white"
            />
            <p className="text-xs text-slate-600">
              Tagihan {formatRupiah(customer.monthlyFee)} · {billingPeriod.label}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
