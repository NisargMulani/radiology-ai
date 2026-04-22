import axios from 'axios';
import type { Report } from '../store/reportStore';

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000';

/**
 * Uploads X-ray to the Flask backend, returns the saved report.
 * Optionally includes clinical context text.
 */
export async function uploadXray(file: File, clinicalContext = ''): Promise<Report> {
  const form = new FormData();
  form.append('file', file);
  if (clinicalContext.trim()) {
    form.append('clinical_context', clinicalContext.trim());
  }

  const { data } = await axios.post<Report>(`${BASE_URL}/api/upload`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

/**
 * Fetches all stored reports from backend.
 */
export async function fetchReports(): Promise<Report[]> {
  const { data } = await axios.get<Report[]>(`${BASE_URL}/api/reports`);
  return data;
}

/**
 * Deletes a report by ID.
 */
export async function deleteReport(id: string): Promise<void> {
  await axios.delete(`${BASE_URL}/api/reports/${id}`);
}

/**
 * Fetches model/engine health from backend.
 */
export interface ModelHealth {
  engine_loaded: boolean;
  engine_error: string | null;
  base_model: string;
  lora_adapter: string;
  diseases: string[];
}

export async function fetchModelHealth(): Promise<ModelHealth> {
  const { data } = await axios.get<ModelHealth>(`${BASE_URL}/api/model/health`, {
    timeout: 4000,
  });
  return data;
}

/**
 * Triggers a JSON download of all MongoDB reports.
 */
export function exportReports(): void {
  window.open(`${BASE_URL}/api/reports/export`, '_blank');
}
