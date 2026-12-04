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
