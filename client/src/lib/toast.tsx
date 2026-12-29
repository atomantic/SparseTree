import { useEffect, useRef, useSyncExternalStore } from 'react';
import { CheckCircle2, Loader2, XCircle } from './icons';

type Type = 'blank' | 'success' | 'error' | 'loading';
interface Options { id?: string; icon?: string; duration?: number }
interface Toast { id: string; type: Type; message: string; icon?: string; duration: number }

const DURATION: Record<Type, number> = { blank: 4000, error: 4000, success: 2000, loading: Infinity };
const LIMIT = 20;
let toasts: readonly Toast[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: readonly Toast[]) => { toasts = next; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const show = (type: Type) => (message: string, { id = `toast-${++nextId}`, icon, duration = DURATION[type] }: Options = {}) => {
  const entry: Toast = { id, type, message, icon, duration };
  publish(toasts.some(item => item.id === id) ? toasts.map(item => item.id === id ? entry : item) : [entry, ...toasts].slice(0, LIMIT));
  return id;
};
export const toast = Object.assign(show('blank'), {
  success: show('success'), error: show('error'), loading: show('loading'),
  dismiss: (id: string) => publish(toasts.filter(item => item.id !== id)),
});
export default toast;

function ToastItem({ entry }: { entry: Toast }) {
  const left = useRef(0);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pause = () => { clearTimeout(timer.current); left.current -= Date.now() - startedAt.current; };
  const resume = () => {
    startedAt.current = Date.now();
    if (Number.isFinite(left.current)) timer.current = setTimeout(() => toast.dismiss(entry.id), Math.max(0, left.current));
  };
  useEffect(() => { left.current = entry.duration; resume(); return () => clearTimeout(timer.current); }, [entry]);
  return (
    <div onMouseEnter={pause} onMouseLeave={resume} className="toast-enter pointer-events-auto flex max-w-[350px] items-center gap-2 rounded-lg border border-app-border bg-app-card px-3 py-2 text-app-text shadow-lg">
      {entry.icon ? <span aria-hidden="true">{entry.icon}</span>
        : entry.type === 'success' ? <CheckCircle2 size={20} className="shrink-0 text-app-success" />
        : entry.type === 'error' ? <XCircle size={20} className="shrink-0 text-app-error" />
        : entry.type === 'loading' ? <Loader2 size={20} className="shrink-0 animate-spin" /> : null}
      <div role="status" aria-live="polite" className="whitespace-pre-line">{entry.message}</div>
    </div>
  );
}

export function Toaster() {
  const items = useSyncExternalStore(subscribe, () => toasts);
  return <div className="pointer-events-none fixed inset-4 z-[9999] flex flex-col-reverse items-end gap-2">{items.map(entry => <ToastItem key={entry.id} entry={entry} />)}</div>;
}
