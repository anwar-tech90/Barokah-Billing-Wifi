import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  Send,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  AuthUser,
  Customer,
  DepositRecord,
  PaymentRecord,
} from '../types/billing';
import {
  formatDateTimeIndo,
  formatRupiah,
  formatTanggalLengkap,
  getMonthYearLabel,
} from '../utils/billing';

interface SetoranViewProps {
  currentUser: AuthUser;
  isAdmin: boolean;
  customers: Customer[];
  payments: PaymentRecord[];
  deposits: DepositRecord[];
  selectedMonth: number;
  selectedYear: number;
  onSubmitDeposit: (payload: {
    paymentIds: string[];
    billingMonth: number;
    billingYear: number;
    note?: string;
  }) => Promise<boolean>;
  onConfirmDeposit: (depositId: string) => Promise<void>;
  onCancelDeposit: (depositId: string) => Promise<void>;
}

function isKasirHeldPayment(p: PaymentRecord): boolean {
  return p.collectedByIsAdmin === false && !p.settledToAdmin;
}

export function SetoranView({
  currentUser,
  isAdmin,
  customers,
  payments,
  deposits,
  selectedMonth,
  selectedYear,
  onSubmitDeposit,
  onConfirmDeposit,
  onCancelDeposit,
}: SetoranViewProps) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const customerMap = useMemo(() => {
    const m = new Map<string, Customer>();
    for (const c of customers) m.set(c.id, c);
    return m;
  }, [customers]);

  const monthPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.billingMonth === selectedMonth && p.billingYear === selectedYear
      ),
    [payments, selectedMonth, selectedYear]
  );

  // Totals across selected billing period (and all-time held balances)
  const summary = useMemo(() => {
    let adminDirectOrSettledMonth = 0;
    let kasirHeldMonth = 0;
    for (const p of monthPayments) {
      if (isKasirHeldPayment(p)) {
        kasirHeldMonth += p.amount;
      } else {
        adminDirectOrSettledMonth += p.amount;
      }
    }
    const allHeldPayments = payments.filter((p) => isKasirHeldPayment(p));
    const totalHeldAllTime = allHeldPayments.reduce((s, p) => s + p.amount, 0);
    const pendingDeposits = deposits.filter((d) => d.status === 'Menunggu');
    const pendingDepositTotal = pendingDeposits.reduce((s, d) => s + d.amount, 0);

    return {
      adminDirectOrSettledMonth,
      kasirHeldMonth,
      totalHeldAllTime,
      pendingCount: pendingDeposits.length,
      pendingDepositTotal,
      allHeldPayments,
    };
  }, [monthPayments, payments, deposits]);

  // My un-deposited payments (ready to submit by current Kasir/user)
  const myReadyPayments = useMemo(
    () =>
      payments
        .filter(
          (p) =>
            (p.collectedByUsername || '').toLowerCase() ===
              currentUser.username.toLowerCase() &&
            p.collectedByIsAdmin === false &&
            !p.settledToAdmin &&
            !p.depositId
        )
        .sort((a, b) => String(b.paidDate).localeCompare(String(a.paidDate))),
    [payments, currentUser.username]
  );

  const myReadyTotal = useMemo(
    () => myReadyPayments.reduce((s, p) => s + p.amount, 0),
    [myReadyPayments]
  );

  // Per-cashier held summary (useful for Admin)
  const heldByKasir = useMemo(() => {
    const map = new Map<
      string,
      {
        username: string;
        name: string;
        readyAmount: number;
        readyCount: number;
        waitingConfirmAmount: number;
        waitingConfirmCount: number;
      }
    >();
    for (const p of summary.allHeldPayments) {
      const uname = p.collectedByUsername || 'kasir';
      const entry = map.get(uname) || {
        username: uname,
        name: p.collectedByName || uname,
        readyAmount: 0,
        readyCount: 0,
        waitingConfirmAmount: 0,
        waitingConfirmCount: 0,
      };
      if (p.depositId) {
        entry.waitingConfirmAmount += p.amount;
        entry.waitingConfirmCount += 1;
      } else {
        entry.readyAmount += p.amount;
        entry.readyCount += 1;
      }
      map.set(uname, entry);
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.readyAmount +
        b.waitingConfirmAmount -
        (a.readyAmount + a.waitingConfirmAmount)
    );
  }, [summary.allHeldPayments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (myReadyPayments.length === 0) return;
    setSubmitting(true);
    try {
      const ok = await onSubmitDeposit({
        paymentIds: myReadyPayments.map((p) => p.id),
        billingMonth: selectedMonth,
        billingYear: selectedYear,
        note: note.trim() || undefined,
      });
      if (ok) setNote('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (id: string) => {
    setBusyId(id);
    try {
      await onConfirmDeposit(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (id: string) => {
    setBusyId(id);
    try {
      await onCancelDeposit(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* HEADER + SUMMARY */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-4">
        <div>
          <h2 className="font-bold text-base text-slate-900 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-emerald-700" />
            Setoran Kasir ke Admin
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pelanggan yang dibayar melalui Kasir tetap tercatat <strong>Lunas</strong> di semua laporan, sementara uangnya berada di saldo <strong>Tertahan di Kasir</strong> sampai disetor & diterima Admin.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
            <p className="text-[11px] font-semibold text-emerald-800">
              Masuk Kas Admin ({getMonthYearLabel(selectedMonth, selectedYear)})
            </p>
            <p className="text-lg font-extrabold font-mono tabular-nums text-emerald-950 mt-1">
              {formatRupiah(summary.adminDirectOrSettledMonth)}
            </p>
            <p className="text-[11px] text-emerald-700 mt-0.5">
              Langsung Admin + setoran terkonfirmasi
            </p>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
            <p className="text-[11px] font-semibold text-amber-800">
              Saldo Tertahan di Kasir
            </p>
            <p className="text-lg font-extrabold font-mono tabular-nums text-amber-950 mt-1">
              {formatRupiah(summary.totalHeldAllTime)}
            </p>
            <p className="text-[11px] text-amber-700 mt-0.5">
              Bulan ini: {formatRupiah(summary.kasirHeldMonth)} ({summary.allHeldPayments.length} transaksi)
            </p>
          </div>

          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
            <p className="text-[11px] font-semibold text-blue-800">
              Menunggu Konfirmasi Admin
            </p>
            <p className="text-lg font-extrabold font-mono tabular-nums text-blue-950 mt-1">
              {formatRupiah(summary.pendingDepositTotal)}
            </p>
            <p className="text-[11px] text-blue-700 mt-0.5">
              {summary.pendingCount} pengajuan setoran
            </p>
          </div>
        </div>
      </div>

      {/* KASIR DEPOSIT FORM */}
      {(!isAdmin || myReadyPayments.length > 0) && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-amber-600" />
                Saldo Tertahan Anda (@{currentUser.username})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {myReadyPayments.length > 0
                  ? `${myReadyPayments.length} pembayaran pelanggan siap disetorkan ke Admin.`
                  : 'Semua pembayaran yang Anda terima sudah diajukan atau disetorkan ke Admin.'}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-slate-500">Total Siap Setor</p>
              <p className="text-base font-extrabold font-mono text-amber-700">
                {formatRupiah(myReadyTotal)}
              </p>
            </div>
          </div>

          {myReadyPayments.length > 0 && (
            <>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {myReadyPayments.map((p) => {
                  const cust = customerMap.get(p.customerId);
                  return (
                    <div
                      key={p.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {cust?.name || p.customerId}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {p.method} · {formatTanggalLengkap(p.paidDate)} · Periode{' '}
                          {getMonthYearLabel(p.billingMonth, p.billingYear)}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-900 shrink-0">
                        {formatRupiah(p.amount)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Catatan setoran (opsional, misal: Setor tunai sore)"
                  className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {submitting
                    ? 'Mengirim...'
                    : `Setor ke Admin (${formatRupiah(myReadyTotal)})`}
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* ADMIN PER-CASHIER BREAKDOWN */}
      {isAdmin && heldByKasir.length > 0 && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-700" />
            Rincian Saldo Tertahan per Kasir / Petugas
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {heldByKasir.map((row) => (
              <div
                key={row.username}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-bold text-xs text-slate-900 truncate">
                    {row.name}{' '}
                    <span className="font-mono font-normal text-slate-500">
                      (@{row.username})
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Belum setor: {row.readyCount} trx ({formatRupiah(row.readyAmount)})
                    {row.waitingConfirmCount > 0
                      ? ` · Menunggu: ${row.waitingConfirmCount} trx`
                      : ''}
                  </p>
                </div>
                <span className="font-mono font-bold text-xs text-amber-800 shrink-0">
                  {formatRupiah(row.readyAmount + row.waitingConfirmAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DEPOSIT HISTORY */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
        <h3 className="font-bold text-sm text-slate-900">
          Riwayat Setoran Kasir ({deposits.length})
        </h3>
        {deposits.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            Belum ada riwayat pengajuan setoran kasir.
          </p>
        ) : (
          <div className="space-y-2.5">
            {deposits.map((dep) => {
              const isMine =
                dep.kasirUsername.toLowerCase() === currentUser.username.toLowerCase();
              const isBusy = busyId === dep.id;
              return (
                <div
                  key={dep.id}
                  className="rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">
                        {dep.kasirName}
                      </span>
                      <span className="font-mono text-xs text-slate-500">
                        @{dep.kasirUsername}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          dep.status === 'Diterima'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {dep.status === 'Diterima' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {dep.status === 'Diterima' ? 'Diterima Admin' : 'Menunggu Konfirmasi'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      <strong className="font-mono text-slate-900">
                        {formatRupiah(dep.amount)}
                      </strong>{' '}
                      · {dep.paymentCount} transaksi · Diajukan{' '}
                      {formatDateTimeIndo(dep.submittedAt)}
                    </p>
                    {dep.note && (
                      <p className="text-[11px] text-slate-500 italic">
                        Catatan: {dep.note}
                      </p>
                    )}
                    {dep.status === 'Diterima' && dep.confirmedAt && (
                      <p className="text-[11px] text-emerald-700">
                        Diterima oleh @{dep.confirmedByUsername || 'admin'} pada{' '}
                        {formatDateTimeIndo(dep.confirmedAt)}
                      </p>
                    )}
                  </div>

                  {dep.status === 'Menunggu' && (
                    <div className="flex items-center gap-2 shrink-0">
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleConfirm(dep.id)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Terima Setoran
                        </button>
                      )}
                      {(isAdmin || isMine) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCancel(dep.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {isAdmin ? 'Tolak' : 'Batalkan'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
