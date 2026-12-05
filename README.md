# Neuro Lab · NeuroTable Studio

[Open Neuro Lab](https://paulcodeman.github.io/neurotable-studio/lab/) ·
[NeuroTable](https://paulcodeman.github.io/neurotable-studio/) ·
[NeuroMatch](https://paulcodeman.github.io/neurotable-studio/match/)

The public studio groups tools by task. Each tool has its own model format and
runtime. The existing project homepage is preserved for compatibility.

## Source layout and migration

- `dist/match/` and `php/match/`: NeuroMatch application and PHP runtime.
- `projects/neurofont-studio/`: imported NeuroFont source at
  [9b3ec4d](https://github.com/paulcodeman/neurofont-studio/tree/9b3ec4d0b5f70297d5cfb0a21fbf2ea2c36a6ca2).
- `projects/neuropack-studio/`: imported NeuroPack source at
  [cb695e2](https://github.com/paulcodeman/neuropack-studio/tree/cb695e2fecc9731342928a730112093512e4dd41).
  Its original GPL license is included in that directory.

The original repositories keep their complete history, issues and existing
Pages URLs. Use the copies here for new Lab work; do not assume the standalone
repositories are mirrors. GitHub Actions builds both projects and publishes
them inside the Lab. To reproduce locally:

```sh
for project in neurofont-studio neuropack-studio; do
  (cd "projects/$project" && npm ci && npm test && npm run build) || exit
done
mkdir -p dist/neurofont dist/neuropack
cp -a projects/neurofont-studio/dist/. dist/neurofont/
cp -a projects/neuropack-studio/dist/. dist/neuropack/
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

## NeuroMatch: compare two catalogs

Train on CSV columns `left,right,same` (0 or 1). Optional `left_sku,right_sku`
and `group` columns supply comparable product identifiers and independent
validation groups. Then enter one pair or upload two catalog CSVs
(`title`, optional `id,sku`, up to 250 rows each). Export the best candidate
and its review status for each row in the first catalog. Nothing is merged.
Supply SKUs only if the two catalogs share an identifier namespace. Held-out
metrics are omitted if groups are missing, share normalized titles or do not
support valid train and test splits. Similar SKU variants may still require
manual grouping.

For PHP, retain the two-file layout under `php/`. Use the separate
`neuromatch-model.json` exported from the matching demo:

```php
require_once __DIR__ . '/php/match/NeuroMatch.php';
$model = \NeuroTable\MatchModel::fromFile(__DIR__ . '/../models/neuromatch-model.json');
$result = $model->compare('Acme X20 128 ГБ', 'Смартфон Acme X20 128 ГБ');
```

For batch ranking, use the same model with `matchCatalogs()`:

```php
$rows = $model->matchCatalogs(
    [['id' => '0001', 'title' => 'Acme X20 128 ГБ']],
    [['id' => 'a-17', 'title' => 'Смартфон Acme X20 128 ГБ']],
);
// Each row has left_id, right_id, score and status.
```

Supply 1–250 rows per side, with unique nonempty string IDs and optional
string SKUs. The matcher prepares each row once. It picks the best right
row in input order and sends close candidates to review if the score gap
to the runner-up is below 0.08. Empty titles on the right are skipped;
unscorable left rows return null scores and candidates. Never rank
separate right-hand chunks and treat their independent statuses as final.
Use the complete right catalog (within the limit) for each left batch.

The pair score is uncalibrated. Inspect results before changing a catalog,
including similar offers with different sizes. The sandboxed demo data
illustrate the workflow, not real-world accuracy.

## NeuroTable: classify catalog rows

A dependency-free browser prototype for supervised text classification. Upload or paste labeled CSV (comma, semicolon or tab), choose text and category columns, train on device, inspect a stratified holdout, predict new text or label a CSV in batch. The demo has 36 synthetic items and is not a production benchmark.

The classifier uses sparse hashed word and character features with a trained softmax layer, evaluated after per-class INT8 quantization. The JSON is data only and includes weights, label order, bias and scales. Unknown or uncertain examples can be marked for review; the softmax scores are not calibrated and cannot guarantee out-of-distribution detection. Exact normalized duplicate texts are removed before the holdout; related SKUs should be grouped for real evaluation. No model or CSV is uploaded. No remote embedding encoder or generator is included.

## Run locally

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
node --test model.test.mjs tests/*.test.mjs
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
