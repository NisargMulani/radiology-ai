import axios from 'axios';
import type { Report } from '../store/reportStore';

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000';

/**
 * Uploads X-ray to the Flask backend, returns the saved report.
 */
export async function uploadXray(file: File): Promise<Report> {
  const form = new FormData();
  form.append('file', file);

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
