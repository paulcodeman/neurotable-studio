# NeuroTable Studio

A dependency-free browser prototype for supervised text classification. Upload or paste labeled CSV (comma, semicolon or tab), choose text and category columns, train on device, inspect a stratified holdout, predict new text or label a CSV in batch. The demo has 36 synthetic items and is not a production benchmark.

The classifier uses sparse hashed word and character features with a trained softmax layer, evaluated after per-class INT8 quantization. The JSON is data only and includes weights, label order, bias and scales. Unknown or uncertain examples can be marked for review; the softmax scores are not calibrated and cannot guarantee out-of-distribution detection. Exact normalized duplicate texts are removed before the holdout; related SKUs should be grouped for real evaluation. No model or CSV is uploaded. No remote embedding encoder or generator is included.

## Run locally

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
node --test
```

Open http://127.0.0.1:8000. This same static `dist/` directory works on GitHub Pages as a project site or a VPS. The pure JS runtime in `dist/model.mjs` also supports Node.js 20+ inference:

```sh
node predict.mjs neurotable-model.json "Чехол для iPhone 15"
```

Use one interface and a separate model/artifact per task. The first artifact covers text classification; generation and semantic embeddings are separate future modes, not unimplemented menus.
