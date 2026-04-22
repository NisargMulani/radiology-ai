import type { Report } from '../store/reportStore';
import FindingsList from './FindingsList';

interface Props {
  report: Report;
  onClose: () => void;
  onDownload: () => void;
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      dateStyle: 'medium', timeStyle: 'short',
    });
  } catch { return iso; }
}

export default function ReportModal({ report, onClose, onDownload }: Props) {
  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box" id="report-modal-content">
        {/* Header */}
        <div className="modal-header">
          <div>
            <div className="modal-title">📋 Analysis Report</div>
            <div className="text-small text-muted" style={{ marginTop: 2 }}>
              ID: {report._id}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={onDownload}>
              ⬇️ Download PDF
            </button>
            <button className="modal-close" onClick={onClose}>✕</button>
          </div>
        </div>

        {/* Body */}
        <div className="modal-body">
          {/* X-ray image */}
          {report.image_data && (
            <div style={{ marginBottom: 20 }}>
              <div className="report-panel-title">X-Ray Image</div>
              <img
                src={report.image_data}
                alt="X-Ray"
                style={{
                  width: '100%',
                  maxHeight: 280,
                  objectFit: 'contain',
                  background: '#111',
                  borderRadius: 8,
                  border: '1px solid #e5e7eb',
                }}
              />
            </div>
          )}

          {/* Metadata */}
          <div className="report-meta-grid" style={{ marginBottom: 20 }}>
            {[
              { label: 'File Name',  value: report.filename },
              { label: 'File Size',  value: report.file_size },
              { label: 'Upload Date', value: formatDate(report.upload_date) },
              { label: 'Processing', value: `${report.processing_time_ms} ms` },
              { label: 'Model',      value: report.model_predicted, full: true },
              { label: 'Status',     value: report.status.toUpperCase() },
            ].map((m, i) => (
              <div key={i} className="report-meta-item" style={m.full ? { gridColumn: '1/-1' } : {}}>
                <div className="report-meta-label">{m.label}</div>
                <div className="report-meta-value">{m.value}</div>
              </div>
            ))}
          </div>

          {/* Engine badge */}
          {report.engine_used && (
            <div style={{ marginBottom: 16 }}>
              <span className={`badge ${
                report.engine_used === 'GIT-large + LoRA' ? 'badge-green' : 'badge-yellow'
              }`}>
                {report.engine_used === 'GIT-large + LoRA' ? '🤖 GIT-large + LoRA' : '⚠️ Demo Mode'}
              </span>
            </div>
          )}

          {/* Raw model output */}
          {report.generated_report && (
            <div style={{ marginBottom: 20 }}>
              <div className="report-panel-title">🧠 Model Generated Report</div>
              <div className="ai-summary-box" style={{
                fontFamily: 'monospace',
                fontSize: '0.82rem',
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                background: 'var(--gray-50)',
                borderLeft: '3px solid var(--green-400)',
                paddingLeft: 14,
              }}>
                {report.generated_report}
              </div>
            </div>
          )}

          {/* AI Summary */}
          <div style={{ marginBottom: 20 }}>
            <div className="report-panel-title">📋 AI Summary</div>
            <div className="ai-summary-box">{report.ai_summary}</div>
          </div>

          {/* Findings */}
          <div>
            <div className="report-panel-title">Findings & Confidence Scores</div>
            <FindingsList findings={report.findings} />
          </div>
        </div>
      </div>
    </div>
  );
}
