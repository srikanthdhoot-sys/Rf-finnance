import React from 'react';
import { AlertTriangle, RefreshCw, LogOut } from 'lucide-react';
import { signOutUser } from '../lib/firebase.ts';

interface CloudErrorBoundaryState {
  hasError: boolean;
  message: string;
  isPermissionError: boolean;
}

export class CloudErrorBoundary extends React.Component<
  { children: React.ReactNode },
  CloudErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      isPermissionError: false,
    };
  }

  static getDerivedStateFromError(error: unknown): CloudErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error || 'Unexpected error');
    let friendly = raw;
    let isPermissionError = false;

    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string };
      if (parsed && typeof parsed.error === 'string') {
        if (
          parsed.error.toLowerCase().includes('permission') ||
          parsed.error.toLowerCase().includes('insufficient')
        ) {
          isPermissionError = true;
          friendly =
            'Your account does not have permission to complete this cloud database operation. Please sign in again with a verified Google account.';
        } else {
          friendly = parsed.error;
        }
      }
    } catch {
      if (raw.toLowerCase().includes('permission')) {
        isPermissionError = true;
      }
    }

    return {
      hasError: true,
      message: friendly,
      isPermissionError,
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('CloudErrorBoundary caught error:', error);
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {this.state.isPermissionError ? 'Cloud Access Needs Refresh' : 'Something Went Wrong'}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a]"
            >
              <RefreshCw className="h-4 w-4" />
              Reload App
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await signOutUser();
                } catch {
                  // Ignore sign-out errors during recovery
                }
                window.location.reload();
              }}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              Sign Out &amp; Retry
            </button>
          </div>
        </div>
      </div>
    );
  }
}
