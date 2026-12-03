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

## Run the exported model as a local HTTP service

```sh
node serve.mjs neurotable-model.json
curl -s http://127.0.0.1:8080/health
curl -s http://127.0.0.1:8080/predict \
  -H 'Content-Type: application/json' \
  -d '{"text":"Чехол для iPhone 15","threshold":0.65}'
```

The service loads the same INT8 JSON once and returns the top categories and a
manual-review flag. It only listens on loopback by design. On a VPS, keep it
behind an authenticated reverse proxy or an SSH tunnel; do not expose it directly.
Node.js 20+ only, no GPU, Python, npm dependencies or third-party API.

## Use an exported model in an existing PHP site

Copy [`php/NeuroTable.php`](php/NeuroTable.php) into your project. Download the
model from Studio and keep it outside the public web root. No Composer install,
Node.js process, network access, or GPU is needed at inference time. Requires
64-bit PHP 8.2+ with `intl` and `mbstring`.

```php
require_once __DIR__ . '/lib/NeuroTable.php';

$model = \NeuroTable\Model::fromFile(__DIR__ . '/../models/neurotable-model.json');
$result = $model->classify('Чехол для iPhone 15', 0.65);

if (!$result['needs_review']) {
    $category = $result['category'];
    // Look up your internal category ID before writing a catalog row.
}
```

For CSV imports, load the model once outside the row loop. `classify()` gives
the proposed category, score, top three results, and a manual-review flag;
`predict()` returns the ranked results directly. Blank text requires review.
The library validates the JSON format and accepts local, trusted model paths.
Do not pass a path submitted by a site visitor.

PHP/JavaScript cross-check: `node tests/php-parity.mjs` (set `PHP_BIN` if needed).
It trains a model using the same JavaScript as Studio and checks PHP's
categories, ordering, review flags and scores against it, including Russian and
mixed-language examples. The Composer manifest is in `php/` for local path
repositories; no Packagist release is needed for the single-file install.

Use one interface and a separate model/artifact per task. The first artifact covers text classification; generation and semantic embeddings are separate future modes, not unimplemented menus.
