import { Link } from '../../lib/router';

export function PersonLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="p-4 sm:p-6">
      <div className="mx-auto max-w-md rounded-lg border border-app-border bg-app-card p-4 text-center">
        <p role="alert" className="text-app-error [overflow-wrap:anywhere]">Error: {message}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm">
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[32px] pointer-coarse:min-h-[44px] rounded bg-app-accent/20 px-3 py-1 font-medium text-app-accent hover:bg-app-accent/30"
          >
            Retry
          </button>
          <Link to="/" className="inline-flex min-h-[32px] pointer-coarse:min-h-[44px] items-center text-app-accent hover:underline">
            Back to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
