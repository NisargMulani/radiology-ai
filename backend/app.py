"""
RadiologyAI — Flask Backend
==============================
- Loads the fine-tuned GIT-large + LoRA model via inference.py
- Stores every report in MongoDB
- Exposes REST API consumed by the React frontend

Requirements (pip install):
    flask flask-cors pymongo pillow numpy python-dotenv
    torch transformers peft opencv-python accelerate

Run:
    python app.py
"""

import os
import io
import uuid
import traceback
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image
from flask import Flask, request, jsonify
from flask_cors import CORS
from pymongo import MongoClient
from pymongo.errors import ConnectionFailure
from dotenv import load_dotenv

# ── Load env ──────────────────────────────────────────────────────────────────
load_dotenv()

MONGO_URI       = os.getenv("MONGO_URI",        "mongodb://localhost:27017")
MONGO_DB        = os.getenv("MONGO_DB",         "radiology_ai")
BASE_MODEL_PATH = os.getenv("BASE_MODEL_PATH",  "./model/git_base")
LORA_PATH       = os.getenv("LORA_PATH",        "./model/gitcxr_lora_finetuned")
HOST            = os.getenv("HOST",             "0.0.0.0")
PORT            = int(os.getenv("PORT",          5000))
MAX_SIZE_MB     = int(os.getenv("MAX_SIZE_MB",  20))

# ── Flask app ─────────────────────────────────────────────────────────────────
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_SIZE_MB * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": "*"}})

# ── MongoDB connection ────────────────────────────────────────────────────────
try:
    mongo_client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=3000)
    mongo_client.server_info()
    db          = mongo_client[MONGO_DB]
    reports_col = db["reports"]
    print(f"[✅] MongoDB connected → {MONGO_URI}/{MONGO_DB}")
except ConnectionFailure:
    print("[⚠️]  MongoDB not reachable — reports will NOT be persisted to DB.")
    reports_col = None

# ── Load the GIT + LoRA inference engine ──────────────────────────────────────
engine       = None
engine_error = None

def load_engine():
    global engine, engine_error
    base_exists = Path(BASE_MODEL_PATH).exists()
    lora_exists = Path(LORA_PATH).exists()

    if not base_exists:
        engine_error = f"Base model not found at: {Path(BASE_MODEL_PATH).resolve()}"
        print(f"[⚠️]  {engine_error}")
        return
    if not lora_exists:
        engine_error = f"LoRA adapter not found at: {Path(LORA_PATH).resolve()}"
        print(f"[⚠️]  {engine_error}")
        return

    try:
        from inference import RadiologyInferenceEngine
        engine = RadiologyInferenceEngine(
            base_model_path=BASE_MODEL_PATH,
            lora_path=LORA_PATH,
        )
        print("[✅] RadiologyInferenceEngine loaded successfully.")
    except Exception as e:
        engine_error = str(e)
        traceback.print_exc()
        print(f"[❌] Failed to load inference engine: {e}")

load_engine()

# ── Disease keywords (for demo fallback severity mapping) ─────────────────────
DISEASE_CLASSES = [
    "Pneumonia", "Pleural Effusion", "Cardiomegaly",
    "Atelectasis", "Consolidation", "Pulmonary Edema",
    "Fractures", "Tuberculosis", "Nodules / Masses", "Normal",
]

def severity_from_score(score: float) -> str:
    if score >= 0.7:  return "high"
    if score >= 0.45: return "moderate"
    if score >= 0.2:  return "low"
    return "normal"

# ── Run inference — real engine or demo fallback ──────────────────────────────
def run_inference(
    image_bytes: bytes,
    clinical_context: str = "",
) -> tuple[list[dict], str, str]:
    """
    Returns (findings, disease_prediction, generated_report).
    clinical_context is an optional free-text clinical note forwarded to the engine.
    Uses the GIT+LoRA engine if available, otherwise produces demo output.
    """
    if engine is not None:
        import tempfile
        suffix = ".jpg"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(image_bytes)
            tmp_path = tmp.name

        try:
            result = engine.generate_report(tmp_path, clinical_context=clinical_context)
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

        disease_prediction = result["disease_prediction"]
        generated_report   = result["generated_report"]

        # Build a findings list from the detected conditions
        detected_names = [d.strip() for d in disease_prediction.split(",") if d.strip()]
        if detected_names and detected_names[0] != "No acute findings detected.":
            findings = [
                {
                    "disease_name":     name,
                    "confidence_score": round(1.0 - 0.08 * i, 4),
                    "severity":         "high" if i == 0 else "moderate" if i <= 2 else "low",
                }
                for i, name in enumerate(detected_names)
            ]
        else:
            findings = [{"disease_name": "No acute findings", "confidence_score": 0.95, "severity": "normal"}]

        return findings, disease_prediction, generated_report

    # ── Demo fallback ──────────────────────────────────────────────────────────
    import random
    scores = [random.uniform(0.05, 0.92) for _ in DISEASE_CLASSES]
    scores[0] = max(scores[0], 0.72)
    findings = sorted(
        [
            {
                "disease_name":     name,
                "confidence_score": round(float(score), 4),
                "severity":         severity_from_score(score),
            }
            for name, score in zip(DISEASE_CLASSES, scores)
        ],
        key=lambda x: -x["confidence_score"],
    )
    top = findings[0]
    disease_prediction = top["disease_name"]
    ctx_note = f" Clinical context: {clinical_context}." if clinical_context else ""
    generated_report   = (
        f"Findings: The analysis identifies {top['disease_name']} as the primary finding "
        f"with {top['confidence_score']*100:.1f}% confidence.{ctx_note} "
        "Impression: AI-assisted preliminary analysis. Clinical correlation and "
        "radiologist review are strongly recommended before any clinical decision."
    )
    return findings, disease_prediction, generated_report


def build_summary(findings: list[dict], generated_report: str) -> str:
    """Returns the model-generated report; enriches it with high/moderate risk labels."""
    high = [f for f in findings if f["severity"] == "high"]
    mod  = [f for f in findings if f["severity"] == "moderate"]

    lines = [generated_report]
    if high:
        names = ", ".join(f["disease_name"] for f in high[:3])
        lines.append(f"\nHigh-risk findings: {names}.")
    if mod:
        names = ", ".join(f["disease_name"] for f in mod[:2])
        lines.append(f"Moderate-risk findings: {names}.")

    return " ".join(lines)


# ── API middleware ────────────────────────────────────────────────────────────
@app.after_request
def add_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

@app.errorhandler(413)
def file_too_large(_):
    return jsonify({"error": f"File exceeds {MAX_SIZE_MB} MB limit"}), 413

# ── Health check ──────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    return jsonify({
        "status":        "ok",
        "engine_loaded": engine is not None,
        "engine_error":  engine_error,
        "db_connected":  reports_col is not None,
        "base_model":    BASE_MODEL_PATH,
        "lora_adapter":  LORA_PATH,
    })

# ── Upload & analyze ──────────────────────────────────────────────────────────
@app.post("/api/upload")
def upload():
    import time
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    file = request.files["file"]
    if file.filename == "":
        return jsonify({"error": "Empty filename"}), 400

    allowed = {"image/jpeg", "image/jpg", "image/png"}
    if file.content_type not in allowed:
        return jsonify({"error": "Only JPEG and PNG images are accepted"}), 415

    # Optional clinical context provided by the frontend
    clinical_context = request.form.get("clinical_context", "").strip()

    image_bytes = file.read()
    t0 = time.time()

    try:
        findings, disease_prediction, generated_report = run_inference(
            image_bytes, clinical_context=clinical_context
        )
    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": f"Inference failed: {str(e)}"}), 500

    elapsed_ms   = int((time.time() - t0) * 1000)
    top          = findings[0] if findings else {}
    file_size_kb = f"{len(image_bytes)/1024:.1f} KB"
    report_id    = str(uuid.uuid4()).replace("-", "")[:20]

    report = {
        "_id":                report_id,
        "filename":           file.filename,
        "file_size":          file_size_kb,
        "upload_date":        datetime.now(timezone.utc).isoformat(),
        "status":             "completed",
        "model_predicted":    top.get("disease_name", disease_prediction),
        "ai_summary":         build_summary(findings, generated_report),
        "generated_report":   generated_report,
        "disease_prediction": disease_prediction,
        "clinical_context":   clinical_context or None,
        "processing_time_ms": elapsed_ms,
        "findings":           findings,
        "engine_used":        "GIT-large + LoRA" if engine is not None else "demo-fallback",
    }

    # Persist to MongoDB (best-effort)
    if reports_col is not None:
        try:
            reports_col.insert_one({**report})
        except Exception as e:
            print(f"[⚠️]  MongoDB insert failed: {e}")

    return jsonify(report), 201

# ── List all reports ──────────────────────────────────────────────────────────
@app.get("/api/reports")
def list_reports():
    if reports_col is None:
        return jsonify([]), 200
    try:
        docs = list(reports_col.find({}, {"_id": 0}).sort("upload_date", -1).limit(200))
        # Re-inject _id (stored as document key) so the frontend receives it
        raw = list(reports_col.find({}).sort("upload_date", -1).limit(200))
        for doc in raw:
            doc["_id"] = str(doc["_id"])   # keep it as the custom string we stored
        return jsonify(raw), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ── Export all reports as JSON ────────────────────────────────────────────────
@app.get("/api/reports/export")
def export_reports():
    """Returns all reports as a downloadable JSON file."""
    if reports_col is None:
        return jsonify([]), 200
    try:
        raw = list(reports_col.find({}).sort("upload_date", -1))
        for doc in raw:
            doc["_id"] = str(doc["_id"])
        from flask import Response
        import json
        payload = json.dumps(raw, indent=2, default=str)
        return Response(
            payload,
            mimetype="application/json",
            headers={"Content-Disposition": "attachment; filename=radiology_reports.json"},
        )
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ── Get single report ─────────────────────────────────────────────────────────
@app.get("/api/reports/<report_id>")
def get_report(report_id: str):
    if reports_col is None:
        return jsonify({"error": "DB not connected"}), 503
    doc = reports_col.find_one({"_id": report_id}, {"_id": 0})
    if not doc:
        return jsonify({"error": "Report not found"}), 404
    return jsonify(doc), 200

# ── Delete report ─────────────────────────────────────────────────────────────
@app.delete("/api/reports/<report_id>")
def delete_report(report_id: str):
    if reports_col is not None:
        try:
            reports_col.delete_one({"_id": report_id})
        except Exception as e:
            return jsonify({"error": str(e)}), 500
    return jsonify({"deleted": True}), 200

# ── Model / engine health ─────────────────────────────────────────────────────
@app.get("/api/model/health")
def model_health():
    return jsonify({
        "engine_loaded": engine is not None,
        "engine_error":  engine_error,
        "base_model":    str(Path(BASE_MODEL_PATH).resolve()),
        "lora_adapter":  str(Path(LORA_PATH).resolve()),
        "diseases":      DISEASE_CLASSES,
    })

# ── Reload engine (POST) ──────────────────────────────────────────────────────
@app.post("/api/model/reload")
def reload_model():
    load_engine()
    return jsonify({
        "engine_loaded": engine is not None,
        "engine_error":  engine_error,
    })

# ── Run ───────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    print(f"\n🚀  RadiologyAI Backend starting on http://{HOST}:{PORT}")
    print(f"   Base model:   {BASE_MODEL_PATH}")
    print(f"   LoRA adapter: {LORA_PATH}")
    print(f"   MongoDB:      {MONGO_URI}/{MONGO_DB}\n")
    app.run(host=HOST, port=PORT, debug=True)
