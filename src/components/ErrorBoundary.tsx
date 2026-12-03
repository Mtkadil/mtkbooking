import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Si è verificato un errore imprevisto.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Applicazione ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly =
        this.state.errorMessage || 'Si è verificato un errore imprevisto.';
      try {
        const parsed = JSON.parse(friendly) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed && parsed.error) {
          friendly = `Errore di sincronizzazione Firestore (${parsed.operationType || 'operazione'} su ${parsed.path || 'archivio'}): ${parsed.error}`;
        }
      } catch {
        // Not JSON, keep message as-is
      }

      return (
        <div className="min-h-screen bg-[#f7f7f5] flex items-center justify-center p-6 text-[#141517]">
          <div className="max-w-md w-full rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
            <p className="text-xs font-medium uppercase tracking-wider text-red-700">
              Brera Barba · Ripristino Sessione
            </p>
            <h1 className="font-display text-2xl font-semibold text-zinc-900">
              Impossibile completare l&apos;operazione
            </h1>
            <p className="text-sm text-zinc-600 break-words">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-[#141517] px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Ricarica applicazione
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
