import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  MessageCircle,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import type { BillingRecord } from '../types/billing';
import {
  buildReminderMessage,
  buildReminderWALink,
  formatRupiah,
  getMonthYearLabel,
  getUsagePeriod,
  normalizePhoneForWA,
} from '../utils/billing';

interface BulkLateWaModalProps {
  isOpen: boolean;
  records: BillingRecord[];
  selectedMonth: number;
  selectedYear: number;
  waBrandName: string;
  dueDay: number;
  onClose: () => void;
  onShowToast?: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export function BulkLateWaModal({
  isOpen,
  records,
  selectedMonth,
  selectedYear,
  waBrandName,
  dueDay,
  onClose,
  onShowToast,
}: BulkLateWaModalProps) {
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [copiedAll, setCopiedAll] = useState(false);

  const sentSet = useMemo(() => new Set(sentIds), [sentIds]);
  const usage = getUsagePeriod(selectedMonth, selectedYear);

  const { sendableRecords, missingPhoneRecords, totalLateAmount } = useMemo(() => {
    const sendable: BillingRecord[] = [];
    const missing: BillingRecord[] = [];
    let total = 0;
    for (const r of records) {
      total += Number(r.customer.monthlyFee) || 0;
      const phone = normalizePhoneForWA(r.customer.whatsapp);
      if (phone.length >= 9) {
        sendable.push(r);
      } else {
        missing.push(r);
      }
    }
    return {
      sendableRecords: sendable,
      missingPhoneRecords: missing,
      totalLateAmount: total,
    };
  }, [records]);

  if (!isOpen) return null;

  const nextTarget = sendableRecords.find((r) => !sentSet.has(r.customer.id)) || null;
  const sentCount = sendableRecords.filter((r) => sentSet.has(r.customer.id)).length;
  const progressPct =
    sendableRecords.length > 0 ? Math.round((sentCount / sendableRecords.length) * 100) : 0;

  const markSent = (customerId: string) => {
    setSentIds((prev) => (prev.includes(customerId) ? prev : [...prev, customerId]));
  };

  const toggleSent = (customerId: string) => {
    setSentIds((prev) =>
      prev.includes(customerId) ? prev.filter((id) => id !== customerId) : [...prev, customerId]
    );
  };

  const handleCopySummary = () => {
    const lines: string[] = [
      `REKAP TAGIHAN TELAT BAYAR — ${waBrandName}`,
      `Periode Bayar: ${getMonthYearLabel(selectedMonth, selectedYear)} (Pemakaian ${getMonthYearLabel(
        usage.month,
        usage.year
      )})`,
      `Total: ${records.length} pelanggan (${formatRupiah(totalLateAmount)})`,
      '',
      ...records.map(
        (r, i) =>
          `${i + 1}. ${r.customer.name} (${r.customer.id}) — ${formatRupiah(
            r.customer.monthlyFee
          )} — WA: ${r.customer.whatsapp || '-'}`
      ),
    ];
    if (records[0]) {
      lines.push(
        '',
        '--- Contoh Format Pesan WA ---',
        buildReminderMessage(
          records[0].customer,
          records[0].status,
          selectedMonth,
          selectedYear,
          waBrandName,
          dueDay
        )
      );
    }
    void navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedAll(true);
    onShowToast?.('Rekap daftar tagihan telat bayar disalin ke clipboard', 'info');
    window.setTimeout(() => setCopiedAll(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base text-slate-900 truncate">
                Kirim Tagihan WA Telat Bayar ({records.length})
              </h3>
              <p className="text-xs text-slate-500">
                Total tunggakan: <strong className="font-mono text-red-700">{formatRupiah(totalLateAmount)}</strong> · Batas tgl {dueDay}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal kirim WA"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* PROGRESS & NEXT QUEUE ACTION */}
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-3 mb-3 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-emerald-950">
              Antrean Pengiriman WhatsApp ({sentCount}/{sendableRecords.length} dibuka)
            </span>
            <span className="font-mono font-bold text-emerald-800">{progressPct}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-emerald-100 overflow-hidden">
            <div
              className="h-full bg-emerald-700 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {nextTarget ? (
              <a
                href={buildReminderWALink(
                  nextTarget.customer,
                  nextTarget.status,
                  selectedMonth,
                  selectedYear,
                  waBrandName,
                  dueDay
                )}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => markSent(nextTarget.customer.id)}
                className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Kirim Berikutnya: {nextTarget.customer.name} ({formatRupiah(nextTarget.customer.monthlyFee)})
                </span>
              </a>
            ) : sendableRecords.length > 0 ? (
              <div className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Semua {sendableRecords.length} pengingat WA telah dibuka!</span>
              </div>
            ) : (
              <div className="flex-1 text-xs text-amber-900 font-medium">
                Belum ada pelanggan telat bayar yang memiliki nomor WhatsApp valid.
              </div>
            )}

            <button
              type="button"
              onClick={handleCopySummary}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-emerald-200 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedAll ? 'Disalin' : 'Salin Rekap'}</span>
            </button>

            {sentIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSentIds([])}
                title="Reset antrean kirim"
                className="min-h-[42px] px-2.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* LIST OF OVERDUE CUSTOMERS */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
          {records.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Tidak ada pelanggan telat bayar pada periode ini.
            </p>
          ) : (
            records.map(({ customer, status }) => {
              const phone = normalizePhoneForWA(customer.whatsapp);
              const hasValidPhone = phone.length >= 9;
              const isSent = sentSet.has(customer.id);
              return (
                <div
                  key={customer.id}
                  className={`p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    isSent ? 'bg-emerald-50/40' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        {customer.name}
                      </p>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {customer.id}
                      </span>
                      {isSent && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
                          Sudah Dibuka
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                      {formatRupiah(customer.monthlyFee)} · WA:{' '}
                      {hasValidPhone ? customer.whatsapp : 'Nomor belum valid'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasValidPhone ? (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleSent(customer.id)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                        >
                          {isSent ? 'Batal Tandai' : 'Tandai'}
                        </button>
                        <a
                          href={buildReminderWALink(
                            customer,
                            status,
                            selectedMonth,
                            selectedYear,
                            waBrandName,
                            dueDay
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => markSent(customer.id)}
                          className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition ${
                            isSent
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200'
                          }`}
                        >
                          <Send className="w-3 h-3" />
                          <span>{isSent ? 'Kirim Ulang' : 'Kirim WA'}</span>
                        </a>
                      </>
                    ) : (
                      <span className="text-[11px] font-semibold text-red-700 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 border border-red-200">
                        <AlertTriangle className="w-3 h-3" />
                        No. WA Kosong
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {missingPhoneRecords.length > 0 && (
          <p className="text-[11px] text-amber-800 mt-2.5 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
            <span>
              {missingPhoneRecords.length} pelanggan telat bayar belum memiliki nomor WA yang valid sehingga dilewati dari antrean kirim WA.
            </span>
          </p>
        )}
      </div>
    </div>
  );
}
