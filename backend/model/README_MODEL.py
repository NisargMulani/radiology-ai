"""
Place your trained model pickle file as:
  backend/model/xray_model.pkl

The file is gitignored. This placeholder keeps the folder in version control.

Your model must expose one of:
  - model.predict_proba(X)  →  sklearn-style (e.g. RandomForest, SVM, LogisticRegression)
  - model.predict(X)        →  Keras / TensorFlow model

Input X shape expected by app.py:
  - Default: (1, 224, 224, 3)  float32 array, normalized ImageNet stats
  - If your model expects a different shape or format, edit preprocess_image() in app.py

Output expected:
  - Array of probabilities, one per disease class, in the same order as DISEASE_CLASSES in app.py:
      ["Pneumonia", "Pleural Effusion", "Cardiomegaly", "Atelectasis",
       "Consolidation", "Pulmonary Edema", "Fractures", "Tuberculosis",
       "Nodules / Masses", "Normal"]
"""
