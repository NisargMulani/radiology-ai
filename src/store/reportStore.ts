import { useState, useEffect } from 'react';

// Simple report store (module-level state)
export interface Finding {
  disease_name: string;
  confidence_score: number;
  severity: 'normal' | 'low' | 'moderate' | 'high';
}

export interface Report {
  _id: string;
  filename: string;
  file_size: string;
  upload_date: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  model_predicted: string;
  ai_summary: string;
  generated_report?: string;    // raw GIT model output text
  disease_prediction?: string;  // comma-separated detected conditions
  clinical_context?: string;    // optional clinical note submitted with the image
  engine_used?: string;         // 'GIT-large + LoRA' or 'demo-fallback'
  processing_time_ms: number;
  findings: Finding[];
  image_url?: string;           // base64 or URL stored locally
  image_data?: string;          // base64 preview (not persisted to backend)
}

type Listener = () => void;
const listeners: Set<Listener> = new Set();

let reports: Report[] = (() => {
  try {
    const saved = localStorage.getItem('xray_reports');
    return saved ? JSON.parse(saved) : [];
  } catch { return []; }
})();

function notify() { listeners.forEach((l) => l()); }
function save()   { localStorage.setItem('xray_reports', JSON.stringify(reports)); }

export const reportStore = {
  getAll(): Report[]            { return reports; },
  getById(id: string): Report | undefined { return reports.find((r) => r._id === id); },

  add(report: Report) {
    reports = [report, ...reports];
    save(); notify();
  },

  update(id: string, patch: Partial<Report>) {
    reports = reports.map((r) => r._id === id ? { ...r, ...patch } : r);
    save(); notify();
  },

  remove(id: string) {
    reports = reports.filter((r) => r._id !== id);
    save(); notify();
  },

  clearAll() {
    reports = [];
    save(); notify();
  },

  /**
   * Non-destructively merges records fetched from the backend into the local store.
   * Backend records win on conflict (same _id). image_data is preserved from local.
   */
  mergeFromBackend(remoteReports: Report[]) {
    const localMap = new Map(reports.map((r) => [r._id, r]));
    for (const remote of remoteReports) {
      const local = localMap.get(remote._id);
      // Preserve local image_data blob (not stored server-side)
      localMap.set(remote._id, { ...remote, image_data: local?.image_data });
    }
    // Sort by upload_date descending
    reports = Array.from(localMap.values()).sort(
      (a, b) => new Date(b.upload_date).getTime() - new Date(a.upload_date).getTime()
    );
    save(); notify();
  },

  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};


export function useReports() {
  const [data, setData] = useState<Report[]>(reportStore.getAll());
  useEffect(() => { return reportStore.subscribe(() => setData(reportStore.getAll())); }, []);
  return data;
}
