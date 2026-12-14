import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileSpreadsheet } from 'lucide-react';

interface ExportMenuButtonProps {
  onExportExcel: () => void;
  onExportCSV: () => void;
  className?: string;
  compact?: boolean;
}

export function ExportMenuButton({
  onExportExcel,
  onExportCSV,
  className = '',
  compact = false,
}: ExportMenuButtonProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (evt: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(evt.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${
          compact
            ? 'min-h-[34px] px-2.5 py-1 rounded-lg'
            : 'min-h-[42px] px-3.5 py-2 rounded-xl'
        } bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer`}
      >
        <FileSpreadsheet className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0`} />
        <span>Export Excel/Csv</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-30"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onExportExcel();
            }}
            className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 flex items-center gap-2 transition cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Export Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onExportCSV();
            }}
            className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 flex items-center gap-2 transition cursor-pointer"
          >
            <Download className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Export CSV (.csv)</span>
          </button>
        </div>
      )}
    </div>
  );
}
