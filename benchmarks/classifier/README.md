# Category-tag leakage in classifier evaluations

```sh
node benchmarks/classifier/category-tag-leakage.mjs
PHP_BIN="$(command -v php)" node benchmarks/classifier/category-tag-leakage.mjs
```

[Ru-ProductTaxonomy](https://huggingface.co/datasets/IvanTatarkin/ru-product-taxonomy)
displays source category tags inside the text field; the dataset card says
source tags are mapped to its labels. To benchmark a model that only receives
product names, train and evaluate using the actual available input, not this
tag-containing field. Even a product-family split cannot remove target clues
present in every row.

This offline example uses invented Cyrillic product titles, not downloaded
dataset rows. It holds out entire product families and uses the same 24
training and 24 test rows across modes. Numeric variants in the test set are
also unseen in training. In the tag control the only other input is a number
that is shared across categories, to give the trainer distinct examples.

| Inputs | Correct | Macro F1 | Accepted at 0.65 | Accepted at 0.80 |
| --- | ---: | ---: | ---: | ---: |
| NeuroTable INT8, title only | 16/24 | .556 | 0/24 | 0/24 |
| NeuroTable INT8, title plus label-derived tags | 24/24 | 1.000 | 24/24 | 24/24 |
| NeuroTable INT8, label-derived tags control | 24/24 | 1.000 | 24/24 | 24/24 |
| Title-only nearest neighbor, character trigram Jaccard | 12/24 | .389 | n/a | n/a |

The script counts wrong accepted labels as well as coverage. Zero accepted
errors at zero coverage does not give a precision estimate. These scores are
not calibrated probabilities, and the synthetic scores are not an estimate
of accuracy on real catalogs. The optional PHP step checks 144 classifications
for scores, ordering and review status against JavaScript using the same
exported INT8 models. It does not publish models.

A real benchmark needs verified attribution/use terms, input fields without
category tags, product-family or normalized-variant groups, and a dry run of
language and class coverage. Report coverage and the number of incorrect
accepted labels alongside macro F1 on the same held-out split. Compare clean
and contaminated input only to audit the benchmark, not to pick a model.
