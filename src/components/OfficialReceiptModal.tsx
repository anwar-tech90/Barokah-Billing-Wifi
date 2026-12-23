import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileImage,
  MessageCircle,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  BillingRecord,
  PaymentMethodLabels,
  ReceiptExtraFeeItem,
  ReceiptSettings,
  WifiPackage,
} from '../types/billing';
import {
  DEFAULT_LOGO_URL,
  formatDateTimeWIB,
  formatRupiah,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getUsagePeriod,
  normalizePhoneForWA,
} from '../utils/billing';
import {
  buildNormalizedWaLink,
  buildOfficialReceiptCaption,
  buildReceiptLineItems,
  buildReceiptSentKey,
  getReceiptSentMap,
  markReceiptSent,
  normalizeExtraFees,
  parseRupiahInput,
  renderOfficialReceiptJpg,
  type ReceiptSentLogEntry,
  type RenderOfficialReceiptResult,
} from '../utils/officialReceipt';

interface OfficialReceiptModalProps {
  isOpen: boolean;
  record: BillingRecord | null;
  workspaceId?: string;
  settings: ReceiptSettings;
  fallbackLogoUrl?: string;
  packages?: WifiPackage[];
  selectedMonth: number;
  selectedYear: number;
  paymentMethodLabels?: PaymentMethodLabels;
  onSaveExtraFees?: (
    customerId: string,
    billingYear: number,
    billingMonth: number,
    extraFees: ReceiptExtraFeeItem[]
  ) => void;
  onClose: () => void;
  onShowToast?: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

function toThreeSlots(
  existing: ReceiptExtraFeeItem[] | undefined,
  defaultPeriod: string
): [ReceiptExtraFeeItem, ReceiptExtraFeeItem, ReceiptExtraFeeItem] {
  const clean = normalizeExtraFees(existing);
  return [
    clean[0] ?? { label: '', period: defaultPeriod, amount: 0 },
    clean[1] ?? { label: '', period: defaultPeriod, amount: 0 },
    clean[2] ?? { label: '', period: defaultPeriod, amount: 0 },
  ];
}

export function OfficialReceiptModal({
  isOpen,
  record,
  workspaceId,
  settings,
  fallbackLogoUrl,
  packages = [],
  selectedMonth,
  selectedYear,
  paymentMethodLabels,
  onSaveExtraFees,
  onClose,
  onShowToast,
}: OfficialReceiptModalProps) {
  const usage = useMemo(
    () => getUsagePeriod(selectedMonth, selectedYear),
    [selectedMonth, selectedYear]
  );
  const usageLabel = useMemo(
    () => getMonthYearLabel(usage.month, usage.year),
    [usage.month, usage.year]
  );

  const [extraSlots, setExtraSlots] = useState<
    [ReceiptExtraFeeItem, ReceiptExtraFeeItem, ReceiptExtraFeeItem]
  >([
    { label: '', period: usageLabel, amount: 0 },
    { label: '', period: usageLabel, amount: 0 },
    { label: '', period: usageLabel, amount: 0 },
  ]);
  const [showExtraEditor, setShowExtraEditor] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [rendered, setRendered] = useState<RenderOfficialReceiptResult | null>(null);
  const [sentEntry, setSentEntry] = useState<ReceiptSentLogEntry | null>(null);
  const [confirmResendOpen, setConfirmResendOpen] = useState(false);
  const [sendingWa, setSendingWa] = useState(false);

  const sentKey = useMemo(
    () => (record?.payment ? buildReceiptSentKey(record.payment) : ''),
    [record?.payment]
  );

  // Sync extra slots & sent status when modal opens for a payment
  useEffect(() => {
    if (!isOpen || !record?.payment) return;
    const initialSlots = toThreeSlots(record.payment.extraFees, usageLabel);
    setExtraSlots(initialSlots);
    setShowExtraEditor(normalizeExtraFees(record.payment.extraFees).length > 0);
    setConfirmResendOpen(false);
    setRenderError('');

    const sentMap = getReceiptSentMap(workspaceId);
    setSentEntry(sentKey ? sentMap[sentKey] || null : null);
  }, [isOpen, record, usageLabel, workspaceId, sentKey]);

  const activeExtras = useMemo(() => normalizeExtraFees(extraSlots), [extraSlots]);

  const liveSummary = useMemo(() => {
    if (!record?.payment) return null;
    return buildReceiptLineItems({
      customer: record.customer,
      payment: record.payment,
      packages,
      selectedMonth,
      selectedYear,
      extraFeesOverride: activeExtras,
    });
  }, [record, packages, selectedMonth, selectedYear, activeExtras]);

  const generatePreview = useCallback(async () => {
    if (!isOpen || !record?.payment) return;
    setRendering(true);
    setRenderError('');
    try {
      const result = await renderOfficialReceiptJpg({
        settings,
        customer: record.customer,
        payment: record.payment,
        packages,
        selectedMonth,
        selectedYear,
        paymentMethodLabels,
        extraFeesOverride: activeExtras,
        fallbackLogoUrl: fallbackLogoUrl || DEFAULT_LOGO_URL,
      });
      setRendered(result);
    } catch (err) {
      setRendered(null);
      setRenderError(
        err instanceof Error ? err.message : 'Gagal membuat preview kuitansi JPG.'
      );
    } finally {
      setRendering(false);
    }
  }, [
    isOpen,
    record,
    settings,
    packages,
    selectedMonth,
    selectedYear,
    paymentMethodLabels,
    activeExtras,
    fallbackLogoUrl,
  ]);

  useEffect(() => {
    if (!isOpen || !record?.payment) return;
    const timer = window.setTimeout(() => {
      void generatePreview();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isOpen, record?.payment, generatePreview]);

  if (!isOpen || !record || !record.payment || !liveSummary) {
    return null;
  }

  const { customer, payment } = record;
  const normalizedPhone = normalizePhoneForWA(customer.whatsapp);
  const methodLabel = getPaymentMethodLabel(payment.method, paymentMethodLabels);

  const handleSlotChange = (
    idx: 0 | 1 | 2,
    patch: Partial<ReceiptExtraFeeItem>
  ) => {
    setExtraSlots((prev) => {
      const next: [ReceiptExtraFeeItem, ReceiptExtraFeeItem, ReceiptExtraFeeItem] = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
      ];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const handlePersistExtraFees = () => {
    if (onSaveExtraFees) {
      onSaveExtraFees(customer.id, payment.billingYear, payment.billingMonth, activeExtras);
      onShowToast?.('Biaya tambahan kuitansi diperbarui', 'success');
    }
  };

  const triggerDownload = (result: RenderOfficialReceiptResult) => {
    const link = document.createElement('a');
    link.href = result.dataUrl;
    link.download = result.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleDownloadJpg = async () => {
    setRendering(true);
    let target: RenderOfficialReceiptResult;
    try {
      // Always render freshly so JPG matches the latest active extra fees, total, and Terbilang
      target = await renderOfficialReceiptJpg({
        settings,
        customer,
        payment,
        packages,
        selectedMonth,
        selectedYear,
        paymentMethodLabels,
        extraFeesOverride: activeExtras,
        fallbackLogoUrl: fallbackLogoUrl || DEFAULT_LOGO_URL,
      });
      setRendered(target);
    } catch (err) {
      onShowToast?.(
        err instanceof Error ? err.message : 'Gagal mengunduh JPG kuitansi',
        'error'
      );
      return;
    } finally {
      setRendering(false);
    }
    triggerDownload(target);
    onShowToast?.(`Kuitansi JPG diunduh: ${target.fileName}`, 'success');
  };

  const executeSendWhatsApp = async () => {
    if (!normalizedPhone) {
      onShowToast?.('Nomor WhatsApp pelanggan belum diisi.', 'warning');
      return;
    }

    setSendingWa(true);
    setConfirmResendOpen(false);
    try {
      // Always render freshly so JPG and WhatsApp caption (Total & Terbilang) stay 100% synced
      const fresh = await renderOfficialReceiptJpg({
        settings,
        customer,
        payment,
        packages,
        selectedMonth,
        selectedYear,
        paymentMethodLabels,
        extraFeesOverride: activeExtras,
        fallbackLogoUrl: fallbackLogoUrl || DEFAULT_LOGO_URL,
      });
      setRendered(fresh);

      const caption = buildOfficialReceiptCaption({
        settings,
        customer,
        receiptNumber: fresh.receiptNumber,
        usageLabel,
        total: fresh.summary.total,
        terbilang: fresh.summary.terbilang,
        methodLabel,
      });

      const jpgFile = new File([fresh.blob], fresh.fileName, { type: 'image/jpeg' });
      const navWithShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };

      let usedWebShare = false;
      if (
        typeof navWithShare.share === 'function' &&
        typeof navWithShare.canShare === 'function' &&
        navWithShare.canShare({ files: [jpgFile] })
      ) {
        try {
          await navWithShare.share({
            files: [jpgFile],
            title: `Kuitansi ${fresh.receiptNumber}`,
            text: caption,
          });
          usedWebShare = true;
        } catch (shareErr) {
          // User canceled share sheet -> do not mark as sent
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            onShowToast?.('Berbagi kuitansi dibatalkan.', 'info');
            return;
          }
          usedWebShare = false;
        }
      }

      if (!usedWebShare) {
        triggerDownload(fresh);
        const waUrl = buildNormalizedWaLink(customer.whatsapp, caption);
        const a = document.createElement('a');
        a.href = waUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      const logEntry: ReceiptSentLogEntry = {
        sentAt: new Date().toISOString(),
        phone: normalizedPhone,
        method: usedWebShare ? 'web_share' : 'download_wa',
        receiptNumber: fresh.receiptNumber,
      };
      markReceiptSent(workspaceId, sentKey, logEntry);
      setSentEntry(logEntry);

      onShowToast?.(
        usedWebShare
          ? `Kuitansi JPG dibagikan & ditandai terkirim ke ${normalizedPhone}`
          : `JPG diunduh & WhatsApp dibuka (${normalizedPhone}). Lampirkan file ${fresh.fileName} di chat.`,
        'success'
      );
    } catch (err) {
      onShowToast?.(
        err instanceof Error ? err.message : 'Gagal menyiapkan pengiriman WhatsApp',
        'error'
      );
    } finally {
      setSendingWa(false);
    }
  };

  const handleClickSendWa = () => {
    if (sentEntry) {
      setConfirmResendOpen(true);
      return;
    }
    void executeSendWhatsApp();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <FileImage className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-slate-900 truncate">
                Kuitansi Pembayaran Resmi (JPG)
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {customer.name} ({customer.id}) · {usageLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup kuitansi resmi"
            className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 bg-slate-100">
          {/* Sent status banner (anti-duplicate) */}
          {sentEntry && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-start gap-2 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold">Sudah pernah dikirim ke WhatsApp</p>
                <p className="text-[11px] text-emerald-800">
                  No. {sentEntry.receiptNumber} · Tujuan {sentEntry.phone} ·{' '}
                  {formatDateTimeWIB(sentEntry.sentAt)}
                </p>
              </div>
            </div>
          )}

          {/* Optional extra fees editor */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowExtraEditor((v) => !v)}
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Plus className="w-3.5 h-3.5 text-emerald-700" />
                Biaya Tambahan Opsional (maks. 3 baris)
                {activeExtras.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                    {activeExtras.length} aktif
                  </span>
                )}
              </span>
              <span className="text-[11px] font-semibold text-emerald-700">
                {showExtraEditor ? 'Tutup' : 'Atur'}
              </span>
            </button>

            {showExtraEditor && (
              <div className="px-3 pb-3 pt-1 border-t border-slate-100 space-y-2.5">
                {([0, 1, 2] as const).map((idx) => {
                  const slot = extraSlots[idx];
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                    >
                      <div className="sm:col-span-5">
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Deskripsi Biaya #{idx + 1}
                        </label>
                        <input
                          type="text"
                          value={slot.label}
                          onChange={(e) => handleSlotChange(idx, { label: e.target.value })}
                          placeholder="Mis. Kabel tambahan / Jasa setting"
                          className="w-full min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Periode (opsional)
                        </label>
                        <input
                          type="text"
                          value={slot.period}
                          onChange={(e) => handleSlotChange(idx, { period: e.target.value })}
                          placeholder={usageLabel}
                          className="w-full min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Nominal (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={slot.amount > 0 ? slot.amount : ''}
                          onChange={(e) =>
                            handleSlotChange(idx, {
                              amount: parseRupiahInput(e.target.value),
                            })
                          }
                          placeholder="0"
                          className="w-full min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>
                  );
                })}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-slate-600">
                    Total:{' '}
                    <strong className="font-mono text-slate-900">
                      {formatRupiah(liveSummary.total)}
                    </strong>{' '}
                    <span className="italic text-slate-500">({liveSummary.terbilang})</span>
                  </p>
                  {onSaveExtraFees && (
                    <button
                      type="button"
                      onClick={handlePersistExtraFees}
                      className="min-h-[32px] px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Simpan Biaya Tambahan
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* JPG Preview */}
          <div className="bg-white rounded-xl p-2.5 border border-slate-200 shadow-xs">
            {renderError ? (
              <div className="py-10 text-center space-y-2">
                <AlertTriangle className="w-6 h-6 text-amber-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">{renderError}</p>
                <button
                  type="button"
                  onClick={() => void generatePreview()}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Coba Render Ulang
                </button>
              </div>
            ) : rendering && !rendered ? (
              <div className="py-14 text-center space-y-2 text-slate-500">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto text-emerald-700" />
                <p className="text-xs font-medium">Merender kuitansi resmi JPG...</p>
              </div>
            ) : rendered ? (
              <div className="space-y-1.5">
                <img
                  src={rendered.dataUrl}
                  alt={`Kuitansi ${rendered.receiptNumber}`}
                  className="w-full h-auto rounded-lg border border-slate-200 block"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10.5px] text-slate-500">
                  <span>
                    {rendered.fileName} · {rendered.printedAtWIB}
                  </span>
                  {rendering && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      Memperbarui...
                    </span>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          {/* Confirm resend dialog inline */}
          {confirmResendOpen && sentEntry && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 space-y-2">
              <p className="text-xs font-bold text-amber-950">
                Kuitansi ini sudah pernah dikirim pada {formatDateTimeWIB(sentEntry.sentAt)}.
                Kirim ulang sekarang?
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void executeSendWhatsApp()}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                >
                  Ya, Kirim Ulang
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResendOpen(false)}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="p-3.5 border-t border-slate-200 bg-white space-y-2 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={rendering}
              onClick={() => void handleDownloadJpg()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              Unduh JPG
            </button>
            <button
              type="button"
              disabled={sendingWa || rendering}
              onClick={handleClickSendWa}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              {sendingWa
                ? 'Menyiapkan...'
                : sentEntry
                ? 'Kirim Ulang ke WhatsApp'
                : 'Kirim ke WhatsApp'}
            </button>
          </div>
          <p className="text-[10.5px] text-center text-slate-500">
            Tujuan WA: <strong className="font-mono text-slate-700">{normalizedPhone || '-'}</strong>{' '}
            · Di perangkat yang mendukung Web Share file JPG dibagikan langsung; lainnya mengunduh JPG &amp; membuka chat wa.me dengan caption otomatis.
          </p>
        </div>
      </div>
    </div>
  );
}
