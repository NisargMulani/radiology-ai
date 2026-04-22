import { useState, useRef, useCallback, useEffect } from 'react';
import { reportStore } from '../store/reportStore';
import type { Report, Finding } from '../store/reportStore';
import { toastActions } from '../store/toastStore';
import FindingsList from '../components/FindingsList';
import { downloadReportPDF } from '../utils/pdfGenerator';
import { uploadXray } from '../api/reportApi';

// ── Loading steps shown during analysis ──────────────────────────────────────
const ANALYSIS_STEPS = [
  'Validating image format...',
  'Preprocessing X-ray (resize + CLAHE)...',
  'Loading GIT-large + LoRA adapter...',
  'Encoding image through CLIP processor...',
  'Running beam-search generation...',
  'Extracting disease keywords...',
  'Building findings & confidence scores...',
  'Saving report to MongoDB...',
  'Finalizing report...',
];

// ── Fallback mock — used when backend is not running ─────────────────────────
function mockAnalysis(file: File): Report {
  const conditions: Array<[string, number, Finding['severity']]> = [
    ['Pneumonia',        0.82, 'high'    ],
    ['Pleural Effusion', 0.45, 'moderate'],
    ['Atelectasis',      0.31, 'low'     ],
    ['Cardiomegaly',     0.67, 'moderate'],
    ['Consolidation',    0.22, 'low'     ],
    ['Normal',           0.18, 'normal'  ],
  ];

  const findings: Finding[] = conditions.map(([disease_name, confidence_score, severity]) => ({
    disease_name, confidence_score, severity,
  }));

  const topFinding = [...findings].sort((a, b) => b.confidence_score - a.confidence_score)[0];
  const generated =
    `Findings: The chest X-ray demonstrates patchy consolidation in the right lower lobe ` +
    `with increased opacity, consistent with community-acquired pneumonia ` +
    `(confidence ${(topFinding.confidence_score * 100).toFixed(0)}%). ` +
    `Mild blunting of the right costophrenic angle suggesting early pleural effusion. ` +
    `Cardiac silhouette is mildly enlarged. No pneumothorax identified. ` +
    `Impression: Findings most consistent with right lower lobe pneumonia with possible ` +
    `early pleural effusion. Clinical correlation recommended.`;

  return {
    _id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    filename: file.name,
    file_size: `${(file.size / 1024).toFixed(1)} KB`,
    upload_date: new Date().toISOString(),
    status: 'completed',
    model_predicted: topFinding.disease_name,
    disease_prediction: topFinding.disease_name,
    generated_report: generated,
    ai_summary: generated,
    engine_used: 'demo-fallback',
    processing_time_ms: Math.floor(Math.random() * 800) + 900,
    findings,
  };
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AnalyzePage() {
  const [file, setFile]                   = useState<File | null>(null);
  const [preview, setPreview]             = useState<string | null>(null);
  const [dragging, setDragging]           = useState(false);
  const [loading, setLoading]             = useState(false);
  const [progress, setProgress]           = useState(0);
  const [stepIdx, setStepIdx]             = useState(-1);
  const [report, setReport]               = useState<Report | null>(null);
  const [clinicalContext, setClinical]    = useState('');
  const [showContext, setShowContext]     = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Step-by-step loading animation
  useEffect(() => {
    if (!loading) { setProgress(0); setStepIdx(-1); return; }
    let step = 0;
    const total = ANALYSIS_STEPS.length;
    const interval = setInterval(() => {
      step++;
      setStepIdx(step - 1);
      setProgress(Math.round((step / total) * 100));
      if (step >= total) clearInterval(interval);
    }, 340);
    return () => clearInterval(interval);
  }, [loading]);

  // Accept file from drop or input
  const acceptFile = useCallback((f: File) => {
    if (!f.type.startsWith('image/')) {
      toastActions.error('Please upload a JPEG or PNG image.');
      return;
    }
    setFile(f);
    setReport(null);
    setShowContext(false);
    const reader = new FileReader();
    reader.onload = (e) => setPreview(e.target?.result as string);
    reader.readAsDataURL(f);
  }, []);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) acceptFile(f);
  };

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) acceptFile(f);
  };

  // ── Run analysis ────────────────────────────────────────────────────────────
  const runAnalysis = async () => {
    if (!file) return;
    setLoading(true);
    setReport(null);

    try {
      let result: Report;

      try {
        // Try real backend first
        result = await uploadXray(file, clinicalContext);
      } catch {
        // Backend not available — use mock + artificial delay
        await new Promise((res) => setTimeout(res, ANALYSIS_STEPS.length * 340 + 300));
        result = mockAnalysis(file);
        toastActions.info('Backend offline — showing demo results');
      }

      // Attach image preview for display
      result.image_data = preview ?? undefined;

      // Persist to store (localStorage + MongoDB via backend above)
      reportStore.add(result);
      setReport(result);
      toastActions.success('Analysis complete! Report ready.');
    } catch (err) {
      toastActions.error('Analysis failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const resetUpload = () => {
    setFile(null); setPreview(null); setReport(null);
    setClinical(''); setShowContext(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="container" style={{ maxWidth: 860 }}>
      {/* Header */}
      <div className="analyze-header">
        <span className="section-tag">X-Ray Analysis</span>
        <h1>Upload & Analyze X-Ray</h1>
        <p>Drag and drop your chest X-ray image below, then click Analyze to generate a full diagnostic report.</p>
      </div>

      {/* Upload zone — hidden when report is ready */}
      {!report && !loading && (
        <div className="upload-zone-wrapper animate-fade-up">
          {!file ? (
            <div
              id="upload-dropzone"
              className={`upload-zone${dragging ? ' dragging' : ''}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <div className="upload-icon-wrap">🩻</div>
              <div className="upload-zone-title">Drop your X-ray here</div>
              <div className="upload-zone-sub">or click to browse files</div>
              <button className="btn btn-primary" onClick={(e) => { e.stopPropagation(); inputRef.current?.click(); }}>
                📂 Choose File
              </button>
              <div className="upload-zone-formats">Accepted formats: JPEG · PNG · up to 20 MB</div>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/jpg"
                className="upload-input"
                onChange={onInputChange}
                id="xray-file-input"
              />
            </div>
          ) : (
            <div className="preview-card">
              <div className="preview-image-wrap">
                <img src={preview!} alt="X-ray preview" />
              </div>
              <div className="preview-details">
                <div className="preview-filename">📄 {file.name}</div>
                <div className="preview-meta">
                  Size: {formatBytes(file.size)} · Type: {file.type}
                </div>
                <div style={{ marginBottom: 12 }}>
                  <span className="badge badge-green">✓ Ready to analyze</span>
                </div>

                {/* Clinical context toggle */}
                <div className="clinical-context-wrap">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm clinical-toggle"
                    onClick={() => setShowContext((v) => !v)}
                  >
                    {showContext ? '▾' : '▸'} Clinical Context
                    <span className="badge badge-gray" style={{ marginLeft: 6, fontSize: '0.7rem' }}>optional</span>
                  </button>
                  {showContext && (
                    <textarea
                      id="clinical-context-input"
                      className="clinical-context-textarea"
                      placeholder="e.g. 65-year-old male, smoker, presenting with cough and shortness of breath for 3 days…"
                      value={clinicalContext}
                      onChange={(e) => setClinical(e.target.value)}
                      rows={3}
                    />
                  )}
                </div>

                <div className="preview-actions" style={{ marginTop: 16 }}>
                  <button id="analyze-btn" className="btn btn-primary btn-lg" onClick={runAnalysis}>
                    🔬 Analyze X-Ray
                  </button>
                  <button className="btn btn-ghost" onClick={resetUpload}>
                    🗑 Remove
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── LOADING ── */}
      {loading && (
        <div className="analysis-loading animate-fade-in">
          <div className="loading-spinner-large" />
          <div className="loading-title">Analyzing Your X-Ray...</div>
          <div className="loading-sub">Please wait while the AI model processes your image</div>

          {/* Step list */}
          <div className="loading-steps">
            {ANALYSIS_STEPS.map((step, i) => (
              <div
                key={i}
                className={`loading-step${i < stepIdx ? ' done' : i === stepIdx ? ' active' : ''}`}
              >
                <div className={`step-dot${i < stepIdx ? ' done' : i === stepIdx ? ' active' : ''}`}>
                  {i < stepIdx ? '✓' : i + 1}
                </div>
                {step}
              </div>
            ))}
          </div>

          {/* Progress bar */}
          <div className="progress-bar-wrap" style={{ marginTop: 24 }}>
            <div className="progress-bar-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="text-muted text-small" style={{ marginTop: 8 }}>{progress}% complete</div>
        </div>
      )}

      {/* ── REPORT ── */}
      {report && !loading && (
        <div className="report-section">
          {/* Top bar */}
          <div className="report-top-bar">
            <div>
              <span className="section-tag">Analysis Complete</span>
              <h2 className="report-title">Diagnostic Report</h2>
            </div>
            <div className="report-actions">
              <button
                id="download-pdf-btn"
                className="btn btn-primary"
                onClick={() => { downloadReportPDF(report); toastActions.success('PDF downloaded!'); }}
              >
                ⬇️ Download PDF
              </button>
              <button className="btn btn-outline" onClick={resetUpload}>
                🩻 New Analysis
              </button>
            </div>
          </div>

          {/* 2-column grid */}
          <div className="report-grid">
            {/* Left: X-ray image */}
            <div className="report-xray-panel">
              <div className="report-panel-title">X-Ray Image</div>
              {preview && <img src={preview} alt="Analyzed X-ray" />}

              {/* Meta grid */}
              <div className="report-meta-grid">
                {[
                  { label: 'Filename',   value: report.filename },
                  { label: 'Size',       value: report.file_size },
                  { label: 'Date',       value: new Date(report.upload_date).toLocaleDateString() },
                  { label: 'Speed',      value: `${report.processing_time_ms} ms` },
                ].map((m) => (
                  <div className="report-meta-item" key={m.label}>
                    <div className="report-meta-label">{m.label}</div>
                    <div className="report-meta-value">{m.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: findings + summary */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {/* Primary prediction */}
              <div className="report-panel">
                <div className="report-panel-title">
                  Primary Prediction
                  {report.engine_used && (
                    <span
                      className={`badge ${report.engine_used === 'GIT-large + LoRA' ? 'badge-green' : 'badge-yellow'}`}
                      style={{ marginLeft: 10, fontSize: '0.7rem' }}
                    >
                      {report.engine_used === 'GIT-large + LoRA' ? '🤖 GIT-large + LoRA' : '⚠️ Demo Mode'}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontSize: '2rem' }}>🔬</span>
                  <div>
                    <div style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--gray-900)' }}>
                      {report.model_predicted}
                    </div>
                    {report.disease_prediction && report.disease_prediction !== report.model_predicted && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--gray-500)', marginTop: 2 }}>
                        Also: {report.disease_prediction}
                      </div>
                    )}
                    <span className="badge badge-green">✅ AI Predicted</span>
                  </div>
                </div>
              </div>

              {/* Raw generated report from GIT model */}
              {report.generated_report && (
                <div className="report-panel">
                  <div className="report-panel-title">🧠 Model Generated Report</div>
                  <div className="ai-summary-box" style={{
                    fontFamily: 'monospace',
                    fontSize: '0.85rem',
                    lineHeight: 1.7,
                    whiteSpace: 'pre-wrap',
                    background: 'var(--gray-50)',
                    borderLeft: '3px solid var(--green-400)',
                    paddingLeft: 16,
                  }}>
                    {report.generated_report}
                  </div>
                </div>
              )}

              {/* Clinical context (if provided) */}
              {report.clinical_context && (
                <div className="report-panel">
                  <div className="report-panel-title">🩺 Clinical Context Provided</div>
                  <div className="ai-summary-box" style={{ fontStyle: 'italic', color: 'var(--gray-600)' }}>
                    {report.clinical_context}
                  </div>
                </div>
              )}

              {/* AI Summary (enriched) */}
              <div className="report-panel">
                <div className="report-panel-title">📋 AI Summary</div>
                <div className="ai-summary-box">{report.ai_summary}</div>
              </div>

              {/* Findings */}
              <div className="report-panel">
                <div className="report-panel-title">
                  Findings ({report.findings?.length ?? 0})
                </div>
                <FindingsList findings={report.findings} />
              </div>
            </div>
          </div>

          {/* Download CTA again */}
          <div style={{
            textAlign: 'center', marginTop: 32, padding: '28px',
            background: 'var(--green-50)', borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--green-200)',
          }}>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 6, color: 'var(--gray-800)' }}>
              📋 Report is ready
            </div>
            <p className="text-muted text-small" style={{ marginBottom: 16 }}>
              This report has been saved to your history. Download it as a PDF for sharing.
            </p>
            <button
              className="btn btn-primary btn-lg"
              onClick={() => { downloadReportPDF(report); toastActions.success('PDF downloaded!'); }}
            >
              ⬇️ Download Full PDF Report
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
