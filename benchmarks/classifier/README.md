# NeuroTable: review coverage and unseen categories

Run with Node 22+:

```sh
node benchmarks/classifier/review-coverage.mjs
node benchmarks/classifier/review-coverage.mjs categories_gold_standard_offers.json.gzip
```

The first command reads the shipped synthetic demo and tests the same defaults and exported INT8 model. The second uses the [WDC-25 offer-level download](https://webdatacommons.org/categorization/#download), not the cluster-aggregated or Amazon data. File SHA-256: `c69d2b94e034b9fdd4389561be642f20d9e3a92d4a5c2c278914db2b174a5367`. Dataset content is not included in this branch.

## Results

| Test | Top-1 | Accepted at 0.65 | Precision among accepted | Outside taxonomy accepted |
| --- | ---: | ---: | ---: | ---: |
| Synthetic demo holdout | 9/9 | 4/9 | 4/4 | 2/8 |
| Synthetic brand holdout | 10/11 | 8/11 | 8/8 | not measured |
| WDC-25 title-only, unseen product clusters | 303/607 | 139/607 (22.9%) | 135/139 (97.1%) | 9/537 |

The default 0.65 is a model score cutoff, not a probability that the result will be right. In the demo, the accepted outside-taxonomy products are a laptop (classified as a smartphone, 0.80315) and a USB-C mouse (classified as a cable, 0.69593). The four extra in-taxonomy controls are correctly accepted. Raising the cutoff to 0.80 still accepts the laptop and now sends all nine internal holdout cases to review. On this WDC split, 0.80 correctly accepts 96 of 97 selected rows but covers only 16.0% and still accepts two outside-taxonomy rows. Thresholds were specified before evaluation; do not use these test rows to choose a deployment threshold.

## WDC split and limits

Of 24,689 offers, 18,208 have usable product name/title fields after the category filter. Product-level fields only: no parent page titles, descriptions, brands, attributes, or labels as model inputs. Global normalized-title deduplication retains 3,778 distinct titles. Conflicting normalized-title labels, if present, are discarded. Hold out Camera and Photo and Office Products completely. Assign whole product clusters to a deterministic 80/20 split across the remaining 21 named categories. No training cluster or normalized title appears in either evaluation subset. Train the standard 20-epoch CPU model, 2,048 features, on 2,634 titles (1,263 clusters); test on 607 known-category titles (308 clusters), plus 537 titles from the held-out categories.

The most common training category yields only 14.3% top-1 on the known-category holdout; the model gets 49.9% top-1 and 45.5% macro F1 on that split. The exported JSON is 58,649 bytes. These numbers characterize this particular experiment, not customer data. WDC is English and combines phones and accessories; that reference cannot validate a Cyrillic catalog that needs those categories separated. Human review remains essential, including for accepted rows. Tune the threshold on a separate validation set for the catalog and decision cost.
