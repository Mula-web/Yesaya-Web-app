import React from 'react';
import { YesayaLogo, YesayaWordmark } from './YesayaLogo';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'Something went wrong.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        readable = `${parsed.error}${parsed.path ? ` (${parsed.operationType} on ${parsed.path})` : ''}`;
      }
    } catch {
      // Keep original message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('yesaya ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F6F2] dark:bg-[#101416] p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-8 text-center shadow-sm">
            <div className="flex justify-center mb-5">
              <YesayaLogo size={56} />
            </div>
            <h1 className="text-xl font-bold text-[#182026] dark:text-[#EBF0F2] mb-2">
              Unable to complete request
            </h1>
            <p className="text-sm text-[#5A6570] dark:text-[#9BA7AE] mb-6 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl solar-gradient text-white text-sm font-semibold hover:opacity-95 transition-opacity cursor-pointer"
            >
              Reload <YesayaWordmark />
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
