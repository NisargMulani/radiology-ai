import { useState, useEffect, useRef } from 'react';
import { fetchModelHealth } from '../api/reportApi';
import type { ModelHealth } from '../api/reportApi';

type HealthState = {
  loaded: boolean;
  error: string | null;
  loading: boolean;
  data: ModelHealth | null;
};

const POLL_INTERVAL_MS = 30_000; // 30 seconds

/**
 * Polls /api/model/health on mount and every 30 s.
 * Returns { loaded, error, loading, data }.
 */
export function useModelHealth(): HealthState {
  const [state, setState] = useState<HealthState>({
    loaded: false,
    error: null,
    loading: true,
    data: null,
  });
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function check() {
    try {
      const data = await fetchModelHealth();
      setState({ loaded: data.engine_loaded, error: data.engine_error, loading: false, data });
    } catch {
      setState({ loaded: false, error: 'Backend offline', loading: false, data: null });
    }
  }

  useEffect(() => {
    check();
    timerRef.current = setInterval(check, POLL_INTERVAL_MS);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  return state;
}
