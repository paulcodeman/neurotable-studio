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
