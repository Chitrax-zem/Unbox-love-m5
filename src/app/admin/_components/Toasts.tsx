'use client';
import { useCallback, useState } from 'react';

export type Toast = { id: number; kind: 'success' | 'error'; text: string };

/** Tiny local toast state. `region` goes once in the component's JSX; `notify` shows a message for a few seconds. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const notify = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  const region = (
    <div className="adm-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`adm-toast adm-toast--${t.kind}`}>{t.text}</div>
      ))}
    </div>
  );
  return { notify, region };
}
