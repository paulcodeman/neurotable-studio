# NeuroMatch without SKU

Reproduce the title-only evaluation with Node 22+ and the pairwise 50% corner-case archive from [WDC Products](https://webdatacommons.org/largescaleproductcorpus/wdc-products/index.html). The dataset is not included in this repository. Do not select thresholds on the test data.

```sh
unzip 50pair.zip wdcproducts50cc50rnd000un_train_small.json.gz wdcproducts50cc50rnd100un_gs.json.gz
node benchmarks/match-wdc.mjs wdcproducts50cc50rnd000un_train_small.json.gz wdcproducts50cc50rnd100un_gs.json.gz
```

Archive SHA-256 used: `57fca0c66bd1d7a09298dfb5df4ed6428251487517e9cfbce209aad99388359d`. Only titles enter the model and baselines; no SKU, brands, descriptions, labels from the test split, or cluster IDs are used as model inputs. The script checks cluster separation before training. The 2,500 training and 4,500 test pairs use the published splits.

At the demo's default threshold of 0.80, 162 of 296 proposed matches were true (54.7% precision, 32.4% recall), with 2,745 of 4,500 pairs sent to review (61.0%). Token Jaccard at the same numeric threshold returned 15 of 22 true matches (68.2% precision, 3.0% recall). Scores from different methods are not calibrated and equal cutoffs do not imply equal coverage. The exact normalized-title baseline proposed no matches on this split.

Among 490 left offers with both a labeled positive and a labeled negative candidate, the model placed only true candidates at the top for 356 (72.7%), versus 302 (61.6%) for Jaccard, plus 11 mixed ties for Jaccard. This is a ranking check over labeled pairs, not a reconstruction of full catalogs or a test of the browser's candidate gap rule. This dataset does not establish accuracy on Russian-language or customer data. Use the model to prioritize manual review, not for automatic merges.

Running the actual batch matcher over those 490 candidate pools, including its 0.08 top-two gap check, returned 139 correct and 29 wrong matches, with 322 routed to review. Every pool in this subset contains a true match; this is not a measurement for queries with no counterpart.

## If there is no true counterpart in the candidate pool

At the same default threshold and gap rule:

| Candidate pool | Pools | False match | Review | Different |
| --- | ---: | ---: | ---: | ---: |
| All labeled candidates negative | 493 | 38 (7.7%) | 413 | 42 |
| Mixed pool, with all true candidates deliberately removed | 490 | 40 (8.2%) | 418 | 32 |

The first row means no positive among the published labeled candidates, not that no counterpart exists anywhere. The second row isolates what happens if a known counterpart is missing from the shortlist. Neither row measures the prevalence of unmatched products in a live catalog.

## SKU punctuation case

```sh
node benchmarks/match-sku-collision.mjs
PHP_BIN="$(command -v php)" node benchmarks/match-sku-collision.mjs
```

Using the shipped demo's training CSV, a query phone with SKU `AB-12` scores 0.922 against the correct phone and 0.917 against a case with SKU `A-B12`. The current normalization gives both pairs the same SKU feature. The catalog matcher sends the result to review when both candidates are present, but proposes a match when only the case is present. Changing the case SKU to the non-colliding `AB-13` drops its score to 0.506 and sends it to review. The optional PHP check verifies all three **pair** scores and statuses; PHP does not apply the catalog gap rule. This is a crafted example, not a frequency estimate. Preserve the threshold pending validation with both legitimate formatting variants and distinct SKUs that normalize to the same value.

## Built-in training data: model codes versus numeric units

Run `node benchmarks/match-training-blind-spots.mjs` to reproduce this diagnostic with the shipped demo data and its actual split (24 training / 8 validation). No network or third-party dataset is needed.

All 32 built-in examples share a model code within each pair, including all 16 negatives. Hence the no-shared-code feature sees no variation and starts and stays at zero. Adding 16 hand-written pairs across eight new synthetic families does give that feature a nonzero weight, but it does not fix both independent probes:

| Query | Model | Known counterpart | Different candidate | Top-ranked |
|---|---|---:|---:|---|
| Pavo X57 printer | Shipped | .2510 | .2960 | Different |
| Pavo X57 printer | Augmented | .5067 | .1196 | Counterpart |
| Vector 12 V / 2 A power supply | Shipped | .4815 | .3687 | Counterpart |
| Vector 12 V / 2 A power supply | Augmented | .4946 | .5490 | Different |

All four decisions were **review** under the shipped catalog logic at 0.80. In the voltage example, the wrong 24 V candidate still matches the number 2 for amperage; an untyped set of numbers does not flag the disagreement. These two synthetic probes diagnose feature behavior, not real catalog accuracy. The augmented model is not used by the demo and the WDC evidence above is unchanged.

## Package sizes in Russian titles

```sh
node benchmarks/match-pack-size.mjs
PHP_BIN="$(command -v php)" node benchmarks/match-pack-size.mjs
```

This small diagnostic uses two independently listed packages of Heinz tomato ketchup: [350 g, EAN 4601674008642](https://rskrf.ru/goods/ketchup-tomatnyy-heinz-624d10/) and [1000 g, EAN 4601674008864](https://ogo1.ru/market/sousy/304500/). The test builds simplified Russian titles; it does not redistribute the listings. EAN values identify the ground truth only and do not enter the features or training. The model comes from the unchanged built-in training CSV.

- **No package size:** both candidates score 0.407; input order decides which is listed first and both orders go to review. A lone correct or incorrect candidate also scores 0.407 and goes to review. This fixture does not produce a false match at the default cutoff.
- **Package size in the title:** a 350 g query ranks its actual counterpart first regardless of order (0.704, review). With only the wrong package in the pool, it is marked different (0.078 for `1000 г`, 0.066 for `1 кг`).
- **Equivalent units for the same package:** `1000 г` versus `1000 г` scores 0.704 (review), but `1000 г` versus `1 кг` scores 0.066 (different). The optional PHP check verifies all eight pair comparisons; the catalog statuses are from JavaScript.

This is a targeted check, not an accuracy estimate on Russian catalogs. For a pilot, retain packaging data or a comparable validated GTIN when it is available. If weights are given as a separate structured field, investigate unit conversion for that field before relying on title text alone. No model or default threshold changed.

### Volume: two sellers, same GTIN

The same diagnostic also compares four observed water titles from two sellers. The barcodes provide expected matches only; no SKU or GTIN is passed to the model.

| Size | GTIN | Seller listings |
| --- | --- | --- |
| 0.5 L | 4603934000786 | [Samson](https://www.samsonopt.ru/zakaz/index.php?CODE=620035&ID=83519), [Napitki Mira](https://www.napitkimira.com/catalog/vody/voda_pitevaya_svyatoy_istochnik_negaz_0_5l/) |
| 1.5 L | 4603934000779 | [Samson](https://www.samsonopt.ru/zakaz/index.php?CODE=621290&ID=83519), [Napitki Mira](https://www.napitkimira.com/catalog/vody/voda_pitevaya_svyatoy_istochnik_negaz_1_5l/) |

- **Observed titles:** both actual counterparts rank first and go to review (~0.415); crossed sizes are different (~0.065).
- **Rewrite one seller's titles in mL:** both true pairs become different (~0.066–0.068), whichever seller is converted. Converting only Samson creates ties; converting only Napitki Mira ranks the wrong size first for the 0.5 L query.
- **Rewrite both sellers in mL:** true counterparts return to first and review (~0.611); crossed sizes remain different (~0.073). The observed and both-ML ranks hold when candidate order is reversed.

These are two positive controls with controlled spelling changes, not a general title normalizer or a Russian-market accuracy estimate. The optional PHP check now covers 24 total **pair** comparisons across the Heinz and water probes. The model and threshold are unchanged.

### Pack count: a bottle code on a case

```sh
node benchmarks/match-pack-count.mjs
PHP_BIN="$(command -v php)" node benchmarks/match-pack-count.mjs
```

[Vodovoz](https://vodovoz.ru/catalog/voda_svyatoy_istochnik/1599/) lists 12 bottles
of 0.5 L under generic barcode `4603934000786`. [Samson](https://www.samsonopt.ru/zakaz/index.php?CODE=620035&ID=83519)
lists the individual bottle with the same code. [Barista-LTD](https://www.barista-ltd.ru/magazin/voda-svyatoy-istochnik-negaz-500ml-pet.html)
distinguishes that bottle code from the 12-pack code `4603934001189` used by
[Global Foods](https://globalfoods.ru/goods/57341/). The test simulates inserting
those codes into the SKU column; no supplier exports or purchases were tested.
It uses only product descriptors and a deliberately mixed candidate pool.

| Fixture | Shipped, threshold 0.80 | Experimental pack-count guard |
| --- | --- | --- |
| Observed codes, both candidates | Wrong bottle: .902, likely match | Bottle excluded; real case: .065, different |
| Observed code, only wrong bottle | Wrong bottle: .902, likely match | No compatible candidate, review |
| No codes, both candidates | Wrong bottle: .460, review | Bottle excluded; real case: .065, different |
| Supply the separately identified case code on the query | Wrong bottle: .460, review | Real case: .428, review |

The guard uses manually verified fixture counts, not a title parser. It excludes
known unequal counts before the existing ranking/gap calculation. Unknown count
is not treated as one: it stays in the candidate pool and cannot produce a likely
match. Synthetic controls retain a high-scoring equal-count pair, keep an unknown
candidate in the gap calculation, and distinguish two packs with equal total
volume but different counts (12 × 0.5 L and 6 × 1 L). The optional PHP check
compares 19 raw pair scores, statuses and evidence to JavaScript; the guard
itself only runs in this benchmark. This fixture eliminates a false suggestion but
does not make the model find the real case with the original codes. No general
accuracy, recall or production behavior is inferred.

### CSV column mapping and packaging evidence

Run `node benchmarks/match-pack-import.mjs` (Node.js 18+). This reproduces the
water case through the shipped demo's CSV upload, matching and download
handlers, using DOM stubs. The stock and shipping fields illustrate the
[YML meanings](https://yandex.ru/support/marketplace/ru/assortment/auto/yml-file):
`count` is available stock and `box-count` counts shipping pieces. Neither
defines the unit being sold. The
[Market product guide](https://www.yandex.ru/support/marketplace/ru/assortment/operations/multiple-items)
also distinguishes packages per sale from units per package.

- Shipped CSV path: placing the generic barcode in `sku` still reports the
  wrong bottle as a likely match (.90195). Using separate barcode and count
  columns leaves them out of scoring and review export. The wrong bottle then
  scores .45974 and stays in review.
- A benchmark-only explicit mapping for two synthetic CSV layouts preserves
  row IDs, seller-local SKU, package name, both quantity levels, and separate
  item/pack barcodes through the review CSV. These identifiers are evidence
  for review, not score inputs. Sharing an unrelated seller-local SKU can
  otherwise move a clearly different pair into review.
- One bottle with 12 in stock is not a 12-pack shipped as one box. Missing
  pack quantities remain unknown. A control distinguishes two jars of 60
  capsules from one jar of 120. Equal pack counts are not proof of identity:
  the original correctly sized case still scores .065, different.

This is not a production schema, YML parser, spreadsheet import test, or a
claim that supplier exports include these fields. Before implementing a real
adapter, inspect an authorized redacted export and confirm which columns
describe the sellable unit and the scope of each identifier.

### Barcode lists, padding and supplier-local identifiers

Run the synthetic fixture with Node.js. The optional switch checks seven raw
decisions against the PHP runtime (requires the same PHP extensions as the
existing parity checks):

    node benchmarks/match-barcode-lists.mjs
    node benchmarks/match-barcode-lists.mjs --php

[Market's barcode field](https://yandex.ru/support/marketplace/ru/assortment/create/main-fields/general#barcode)
allows comma-separated values, specifies the pack barcode for a pack, and
distinguishes generated codes from manufacturer codes. This fixture uses
explicitly mapped synthetic metadata, not a seller export or proof of assignment.

| Input passed to the shipped SKU feature | Decision at threshold 0.80 |
| --- | --- |
| Correct bottle pair, identical literal code | .43915, review |
| Correct pair, list versus one code, reversed lists, or EAN-13 versus its zero-padded GTIN | .06754, different |
| Wrong 1.5 L row, same restricted-circulation code entered as SKU | .47595, review |
| Wrong row, no SKU | .07750, different |

The diagnostic checks unordered set intersection only between confirmed
manufacturer fields at the same sellable level. It retains raw code lists,
scope, source, symbology and row IDs in the review CSV fixture. It keeps a valid
carton identifier distinct from the item, rejects a bad check digit, excludes
the fixture's restricted-circulation prefix, and leaves an untyped eight-digit
value unresolved rather than assuming it is GTIN-8. See
[GS1 zero-padding](https://ref.gs1.org/standards/digital-link/uri-syntax/)
and [restricted-circulation guidance](https://ref.gs1.org/guidelines/2d-in-retail/).
A valid checksum alone proves neither provenance nor identity. This is not a
general GTIN validator or a production ranking strategy. Dropping local codes
still leaves the wrong size first by title in this pool. No model, threshold
or UI changes are made.
