import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, CheckCircle2, Printer, X } from 'lucide-react';
import type {
  BillingRecord,
  PaymentMethodLabels,
  WifiPackage,
} from '../types/billing';
import { APP_NAME } from '../config/branding';
import { AppLogo } from './AppLogo';
import {
  formatDateTimeIndo,
  formatRupiah,
  formatTanggalLengkap,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getUsagePeriod,
} from '../utils/billing';
import {
  isWebBluetoothSupported,
  printViaWebBluetooth,
  type ThermalPaperWidth,
  type ThermalReceiptData,
} from '../utils/thermalPrint';

interface ThermalReceiptModalProps {
  isOpen: boolean;
  record: BillingRecord | null;
  businessName?: string;
  brandName: string;
  logoUrl?: string;
  packages?: WifiPackage[];
  selectedMonth: number;
  selectedYear: number;
  paymentMethodLabels?: PaymentMethodLabels;
  receiptFooter?: string;
  fallbackCollectorName?: string;
  onClose: () => void;
  onShowToast?: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const PAPER_WIDTH_STORAGE_KEY = 'barokahnet_thermal_width';

function loadSavedPaperWidth(): ThermalPaperWidth {
  try {
    const raw = localStorage.getItem(PAPER_WIDTH_STORAGE_KEY);
    return raw === '80mm' ? '80mm' : '58mm';
  } catch {
    return '58mm';
  }
}

export function ThermalReceiptModal({
  isOpen,
  record,
  businessName,
  brandName,
  logoUrl,
  packages = [],
  selectedMonth,
  selectedYear,
  paymentMethodLabels,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  fallbackCollectorName = 'Admin',
  onClose,
  onShowToast,
}: ThermalReceiptModalProps) {
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>(loadSavedPaperWidth);
  const [printingBt, setPrintingBt] = useState(false);
  const [connectedPrinter, setConnectedPrinter] = useState<string>('');

  const btSupported = isWebBluetoothSupported();

  const handleChangePaperWidth = (next: ThermalPaperWidth) => {
    setPaperWidth(next);
    try {
      localStorage.setItem(PAPER_WIDTH_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures
    }
  };

  // Toggle thermal-only print mode while modal is open so window.print() prints only the receipt
  useEffect(() => {
    if (!isOpen || !record?.payment) return;

    document.body.classList.add('printing-thermal-receipt');
    document.body.setAttribute('data-thermal-width', paperWidth);

    const styleEl = document.createElement('style');
    styleEl.id = 'thermal-receipt-page-style';
    styleEl.textContent =
      paperWidth === '80mm'
        ? `@media print { @page { size: 80mm auto; margin: 3mm; } }`
        : `@media print { @page { size: 58mm auto; margin: 2mm; } }`;
    document.head.appendChild(styleEl);

    return () => {
      document.body.classList.remove('printing-thermal-receipt');
      document.body.removeAttribute('data-thermal-width');
      styleEl.remove();
    };
  }, [isOpen, record, paperWidth]);

  const receiptData = useMemo<ThermalReceiptData | null>(() => {
    if (!record || !record.payment) return null;
    const { customer, payment } = record;

    const usage = getUsagePeriod(selectedMonth, selectedYear);
    const billingPeriodLabel = getMonthYearLabel(selectedMonth, selectedYear);
    const usagePeriodLabel = getMonthYearLabel(usage.month, usage.year);

    const pkgName = (customer.packageName || 'Paket WiFi').trim();
    const matchedPkg = packages.find(
      (p) => p.name.trim().toLowerCase() === pkgName.toLowerCase()
    );
    const speedPart =
      matchedPkg?.speed && !pkgName.toLowerCase().includes(matchedPkg.speed.toLowerCase())
        ? ` (${matchedPkg.speed})`
        : '';
    const packageLabel = `${pkgName}${speedPart}`;

    const displayBusiness = (businessName || brandName || APP_NAME).trim();
    const displayBrand = (brandName || displayBusiness).trim();

    const rawIdSuffix = (payment.id || customer.id || '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-6)
      .toUpperCase();
    const receiptNo = `${selectedYear}${String(selectedMonth).padStart(2, '0')}-${
      customer.id || rawIdSuffix || '001'
    }`;

    return {
      businessName: displayBusiness,
      brandName: displayBrand,
      customerName: customer.name,
      customerId: customer.id,
      packageLabel,
      billingPeriodLabel,
      usagePeriodLabel,
      amountFormatted: formatRupiah(payment.amount || customer.monthlyFee),
      paymentMethodLabel: getPaymentMethodLabel(payment.method, paymentMethodLabels),
      paidDateFormatted: formatTanggalLengkap(payment.paidDate),
      collectorName: (payment.confirmedByName || fallbackCollectorName || 'Admin').trim(),
      receiptNo,
      footerText: receiptFooter,
      printedAtLabel: formatDateTimeIndo(new Date().toISOString()),
    };
  }, [
    record,
    businessName,
    brandName,
    packages,
    selectedMonth,
    selectedYear,
    paymentMethodLabels,
    receiptFooter,
    fallbackCollectorName,
  ]);

  if (!isOpen || !record || !record.payment || !receiptData) {
    return null;
  }

  const resolvedLogoSrc = logoUrl || undefined;

  const handleBrowserPrint = () => {
    window.print();
  };

  const handleBluetoothPrint = async () => {
    if (!btSupported) {
      onShowToast?.(
        'Browser ini tidak mendukung Web Bluetooth. Membuka dialog cetak browser...',
        'info'
      );
      window.print();
      return;
    }

    setPrintingBt(true);
    try {
      const result = await printViaWebBluetooth(receiptData, paperWidth);
      if (result.ok) {
        setConnectedPrinter(result.deviceName);
        onShowToast?.(`Struk berhasil dikirim ke ${result.deviceName}`, 'success');
      } else if (result.unsupportedOrBlocked) {
        onShowToast?.(
          `${result.message} Dialihkan ke dialog cetak browser...`,
          'warning'
        );
        window.print();
      } else if (result.cancelled) {
        onShowToast?.(result.message, 'info');
      } else {
        onShowToast?.(result.message, 'error');
      }
    } finally {
      setPrintingBt(false);
    }
  };

  const receiptSheet = (
    <div
      className={`theme-keep-light bg-white text-slate-900 mx-auto font-mono ${
        paperWidth === '80mm' ? 'w-full max-w-[300px]' : 'w-full max-w-[232px]'
      } text-[11px] leading-snug`}
    >
      {/* Header Usaha & Logo */}
      <div className="text-center pb-2 border-b border-dashed border-slate-400">
        <AppLogo
          src={resolvedLogoSrc}
          alt={receiptData.businessName || 'Logo Usaha'}
          allowEmptyPlaceholder
          placeholderText={receiptData.businessName ? receiptData.businessName.slice(0, 2) : ''}
          className="w-11 h-11 mx-auto mb-1.5 rounded-lg overflow-hidden border border-slate-300 bg-white flex items-center justify-center grayscale contrast-125"
          imgClassName="w-full h-full object-contain p-0.5"
        />
        <p className="font-bold text-[13px] tracking-tight text-slate-950 leading-tight">
          {receiptData.businessName}
        </p>
        {receiptData.brandName &&
          receiptData.brandName.toLowerCase() !== receiptData.businessName.toLowerCase() && (
            <p className="text-[10px] text-slate-700">{receiptData.brandName}</p>
          )}
        <p className="mt-1 text-[10.5px] font-bold tracking-wider uppercase text-slate-900">
          STRUK PEMBAYARAN WIFI
        </p>
        <p className="text-[9.5px] text-slate-600">No: {receiptData.receiptNo}</p>
      </div>

      {/* Rincian Pelanggan & Pembayaran */}
      <div className="py-2 space-y-1 border-b border-dashed border-slate-400 text-[10.5px]">
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Pelanggan</span>
          <span className="font-bold text-right text-slate-950 break-words">
            {receiptData.customerName}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">ID Pel.</span>
          <span className="font-semibold text-right text-slate-900">
            {receiptData.customerId}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Paket</span>
          <span className="font-semibold text-right text-slate-900 break-words">
            {receiptData.packageLabel}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Periode</span>
          <span className="font-semibold text-right text-slate-900">
            {receiptData.billingPeriodLabel}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Pemakaian</span>
          <span className="text-right text-slate-800">{receiptData.usagePeriodLabel}</span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Metode</span>
          <span className="font-semibold text-right text-slate-900">
            {receiptData.paymentMethodLabel}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Tgl Bayar</span>
          <span className="text-right text-slate-900">{receiptData.paidDateFormatted}</span>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-slate-600 shrink-0">Petugas</span>
          <span className="text-right text-slate-900 break-words">
            {receiptData.collectorName}
          </span>
        </div>
      </div>

      {/* Nominal & Status Lunas */}
      <div className="py-2 border-b border-dashed border-slate-400 space-y-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-bold text-[11px] text-slate-900">TOTAL BAYAR</span>
          <span className="font-bold text-[13px] tabular-nums text-slate-950">
            {receiptData.amountFormatted}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] text-slate-600">Status</span>
          <span className="inline-flex items-center gap-1 font-bold text-[11px] tracking-wide text-slate-950 border border-slate-900 px-1.5 py-0.5 rounded-xs">
            <CheckCircle2 className="w-3 h-3" />
            LUNAS
          </span>
        </div>
      </div>

      {/* Footer */}
      <div className="pt-2 text-center space-y-1">
        <p className="text-[10px] text-slate-800 leading-snug">{receiptData.footerText}</p>
        <p className="text-[9px] text-slate-500">Dicetak: {receiptData.printedAtLabel}</p>
      </div>
    </div>
  );

  return (
    <>
      {/* Modal Preview di Layar */}
      <div
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
          {/* Header Modal */}
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                Struk Pembayaran Thermal
              </h3>
              <p className="text-[11px] text-slate-500">
                Preview ukuran kertas {paperWidth} untuk printer kasir / HP
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup preview struk"
              className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body: Pilih Lebar Kertas + Preview Kertas Putih */}
          <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 bg-slate-100">
            {/* Toggle Lebar Kertas 58mm / 80mm */}
            <div className="flex items-center justify-between gap-2 bg-white rounded-xl p-1.5 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-600 pl-2">
                Lebar Kertas
              </span>
              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                {(['58mm', '80mm'] as ThermalPaperWidth[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => handleChangePaperWidth(w)}
                    className={`min-h-[30px] px-3 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                      paperWidth === w
                        ? 'theme-btn-primary text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            {/* Simulasi Kertas Struk Putih */}
            <div className="theme-keep-light bg-white rounded-xl p-4 border border-slate-200 shadow-sm mx-auto w-fit max-w-full">
              {receiptSheet}
            </div>

            {connectedPrinter && (
              <p className="text-center text-[11px] text-emerald-700 font-medium">
                Terhubung ke: {connectedPrinter}
              </p>
            )}
          </div>

          {/* Action Buttons */}
          <div className="p-3.5 border-t border-slate-200 bg-white space-y-2 shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleBrowserPrint}
                className="min-h-[42px] px-3.5 py-2 rounded-xl theme-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Printer className="w-4 h-4 shrink-0" />
                Cetak (Browser / Print)
              </button>
              <button
                type="button"
                disabled={printingBt}
                onClick={() => void handleBluetoothPrint()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Bluetooth className="w-4 h-4 shrink-0" />
                {printingBt
                  ? 'Menghubungkan...'
                  : 'Cetak Bluetooth Thermal (ESC/POS)'}
              </button>
            </div>
            {!btSupported && (
              <p className="text-[11px] text-center text-slate-500">
                Web Bluetooth tidak tersedia di browser ini — tombol Bluetooth otomatis dialihkan ke Print Browser.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Portal Print-Only Khusus Struk Termal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`thermal-receipt-print-root ${
              paperWidth === '80mm' ? 'thermal-w-80' : 'thermal-w-58'
            }`}
          >
            {receiptSheet}
          </div>,
          document.body
        )}
    </>
  );
}
