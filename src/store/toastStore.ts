import { useState, useEffect } from 'react';

// Simple toast store (no Zustand needed — plain module state + listeners)
type ToastType = 'success' | 'error' | 'info';

interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

type Listener = () => void;

let toasts: Toast[] = [];
const listeners: Set<Listener> = new Set();

function notify() {
  listeners.forEach((l) => l());
}

export const toastActions = {
  show(message: string, type: ToastType = 'info', duration = 3000) {
    const id = Date.now().toString();
    toasts = [...toasts, { id, message, type }];
    notify();
    setTimeout(() => {
      toasts = toasts.filter((t) => t.id !== id);
      notify();
    }, duration);
  },
  success(message: string) { this.show(message, 'success'); },
  error(message: string)   { this.show(message, 'error'); },
  info(message: string)    { this.show(message, 'info'); },
};


export function useToastStore() {
  const [, rerender] = useState(0);

  useEffect(() => {
    const listener = () => rerender((n) => n + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  return { toasts };
}
