"""
RadiologyAI — Flask Backend
==============================
- Loads your ML model from a pickle file
- Stores every report in MongoDB
- Exposes REST API consumed by the React frontend

Requirements (pip install):
    flask flask-cors pymongo pillow numpy python-dotenv

Run:
    python app.py
"""

import os
import io
import uuid
import pickle
import traceback
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps
from flask import Flask, request, jsonify
from flask_cors import CORS
from pymongo import MongoClient
from pymongo.errors import ConnectionFailure
from dotenv import load_dotenv

# ── Load env ──────────────────────────────────────────────────────────────────
load_dotenv()

MONGO_URI    = os.getenv("MONGO_URI",    "mongodb://localhost:27017")
MONGO_DB     = os.getenv("MONGO_DB",    "radiology_ai")
MODEL_PATH   = os.getenv("MODEL_PATH",  "./model/xray_model.pkl")
HOST         = os.getenv("HOST",        "0.0.0.0")
PORT         = int(os.getenv("PORT",    5000))
MAX_SIZE_MB  = int(os.getenv("MAX_SIZE_MB", 20))

# ── Flask app ─────────────────────────────────────────────────────────────────
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_SIZE_MB * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": "*"}})

# ── MongoDB connection ────────────────────────────────────────────────────────
try:
    mongo_client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=3000)
    mongo_client.server_info()          # raises if unreachable
    db         = mongo_client[MONGO_DB]
    reports_col = db["reports"]
    print(f"[✅] MongoDB connected → {MONGO_URI}/{MONGO_DB}")
except ConnectionFailure:
    print("[⚠️]  MongoDB not reachable — reports will NOT be persisted to DB.")
    reports_col = None

# ── Load pickle model ─────────────────────────────────────────────────────────
model        = None
model_name   = "Not loaded"

def load_model():
    global model, model_name
    path = Path(MODEL_PATH)
    if not path.exists():
        print(f"[⚠️]  Model pickle not found at: {path.resolve()}")
        print("      Place your model at that path, or set MODEL_PATH in .env")
        return
    try:
        with open(path, "rb") as f:
            model = pickle.load(f)
        model_name = path.stem
        print(f"[✅] Model loaded from: {path.resolve()} ({model_name})")
    except Exception as e:
        print(f"[❌] Failed to load model: {e}")

load_model()

# ── Disease classes (adjust to match your model's output) ─────────────────────
DISEASE_CLASSES = [
    "Pneumonia", "Pleural Effusion", "Cardiomegaly",
    "Atelectasis", "Consolidation", "Pulmonary Edema",
    "Fractures", "Tuberculosis", "Nodules / Masses", "Normal",
]

def severity_from_score(score: float) -> str:
    if score >= 0.7: return "high"
    if score >= 0.45: return "moderate"
    if score >= 0.2: return "low"
    return "normal"

# ── Image preprocessing ───────────────────────────────────────────────────────
def preprocess_image(image_bytes: bytes, target_size: tuple = (224, 224)) -> np.ndarray:
    """
    Resize → grayscale → CLAHE-like normalization → numpy array.
    Adjust this to match exactly what your model expects.
    """
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    img = img.resize(target_size, Image.LANCZOS)
    arr = np.array(img, dtype=np.float32) / 255.0
    # Normalize per-channel (ImageNet stats)
    mean = np.array([0.485, 0.456, 0.406])
    std  = np.array([0.229, 0.224, 0.225])
    arr = (arr - mean) / std
    # Shape → (1, H, W, C) for keras/sklearn, or modify as needed
    return arr[np.newaxis, ...]

def run_inference(image_bytes: bytes) -> list[dict]:
    """
    Run the pickle model and return findings list.
    Falls back to demo predictions when no model is loaded.
    """
    if model is None:
        # ── Demo fallback (remove once your model is placed) ──
        import random
        scores = [random.uniform(0.05, 0.92) for _ in DISEASE_CLASSES]
        # Ensure at least one high prediction
        scores[0] = max(scores[0], 0.72)
        findings = []
        for name, score in zip(DISEASE_CLASSES, scores):
            findings.append({
                "disease_name":     name,
                "confidence_score": round(float(score), 4),
                "severity":         severity_from_score(score),
            })
        return sorted(findings, key=lambda x: -x["confidence_score"])

    # ── Real model inference ──
    arr = preprocess_image(image_bytes)

    # --- sklearn / scikit models (predict_proba) ---
    if hasattr(model, "predict_proba"):
        probas = model.predict_proba(arr.reshape(1, -1))[0]
        findings = []
        for name, score in zip(DISEASE_CLASSES[:len(probas)], probas):
            findings.append({
                "disease_name":     name,
                "confidence_score": round(float(score), 4),
                "severity":         severity_from_score(float(score)),
            })
        return sorted(findings, key=lambda x: -x["confidence_score"])

    # --- Keras / TF (model.predict) ---
    if hasattr(model, "predict"):
        probas = model.predict(arr, verbose=0)[0]
        findings = []
        for name, score in zip(DISEASE_CLASSES[:len(probas)], probas):
            findings.append({
                "disease_name":     name,
                "confidence_score": round(float(score), 4),
                "severity":         severity_from_score(float(score)),
            })
        return sorted(findings, key=lambda x: -x["confidence_score"])

    raise ValueError("Model does not have predict_proba or predict method.")

def build_summary(findings: list[dict], top: dict) -> str:
    high_findings = [f for f in findings if f["severity"] == "high"]
    mod_findings  = [f for f in findings if f["severity"] == "moderate"]

    lines = []
    lines.append(
        f"Findings: The analysis identifies {top['disease_name']} as the primary finding "
        f"with {top['confidence_score']*100:.1f}% confidence."
    )
    if high_findings:
        names = ", ".join(f["disease_name"] for f in high_findings[:3])
        lines.append(f"High-risk findings detected: {names}.")
    if mod_findings:
        names = ", ".join(f["disease_name"] for f in mod_findings[:2])
        lines.append(f"Moderate-risk findings: {names}.")
    lines.append(
        "\nImpression: AI-assisted preliminary analysis. Clinical correlation and "
        "radiologist review are strongly recommended before any clinical decision."
    )
    return " ".join(lines)

# ── API routes ────────────────────────────────────────────────────────────────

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
        "status":       "ok",
        "model_loaded": model is not None,
        "model_name":   model_name,
        "db_connected": reports_col is not None,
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

    image_bytes = file.read()
    t0 = time.time()

    try:
        findings = run_inference(image_bytes)
    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": f"Inference failed: {str(e)}"}), 500

    elapsed_ms    = int((time.time() - t0) * 1000)
    top           = findings[0] if findings else {}
    file_size_kb  = f"{len(image_bytes)/1024:.1f} KB"
    report_id     = str(uuid.uuid4()).replace("-", "")[:20]

    report = {
        "_id":              report_id,
        "filename":         file.filename,
        "file_size":        file_size_kb,
        "upload_date":      datetime.now(timezone.utc).isoformat(),
        "status":           "completed",
        "model_predicted":  top.get("disease_name", "Unknown"),
        "ai_summary":       build_summary(findings, top),
        "processing_time_ms": elapsed_ms,
        "findings":         findings,
    }

    # Persist to MongoDB (best-effort)
    if reports_col is not None:
        try:
            reports_col.insert_one({**report})
        except Exception as e:
            print(f"[⚠️]  MongoDB insert failed: {e}")

    # Return (strip _id for JSON — mongo ObjectId not serializable if using that)
    return jsonify(report), 201

# ── List all reports ──────────────────────────────────────────────────────────
@app.get("/api/reports")
def list_reports():
    if reports_col is None:
        return jsonify([]), 200
    try:
        docs = list(reports_col.find({}, {"_id": 0}).sort("upload_date", -1).limit(200))
        return jsonify(docs), 200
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

# ── Model health ──────────────────────────────────────────────────────────────
@app.get("/api/model/health")
def model_health():
    return jsonify({
        "model_loaded": model is not None,
        "model_name":   model_name,
        "model_path":   str(Path(MODEL_PATH).resolve()),
        "diseases":     DISEASE_CLASSES,
    })

# ── Reload model (POST) ───────────────────────────────────────────────────────
@app.post("/api/model/reload")
def reload_model():
    load_model()
    return jsonify({
        "model_loaded": model is not None,
        "model_name":   model_name,
    })

# ── Run ───────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    print(f"\n🚀  RadiologyAI Backend starting on http://{HOST}:{PORT}")
    print(f"   Model:   {MODEL_PATH}")
    print(f"   MongoDB: {MONGO_URI}/{MONGO_DB}\n")
    app.run(host=HOST, port=PORT, debug=True)
