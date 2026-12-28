import React, { Component } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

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
