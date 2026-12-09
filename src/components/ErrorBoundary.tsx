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
    console.error('Yesaya ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FFF8F0] dark:bg-[#11100F] p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-8 text-center shadow-sm">
            <div className="flex justify-center mb-5">
              <YesayaLogo size={56} />
            </div>
            <h1 className="text-xl font-bold text-[#141414] dark:text-[#F7F2EC] mb-2">
              Unable to complete request
            </h1>
            <p className="text-sm text-[#5C544E] dark:text-[#A89F97] mb-6 leading-relaxed break-words">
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
