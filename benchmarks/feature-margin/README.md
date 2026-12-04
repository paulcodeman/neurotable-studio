# What moved a NeuroTable prediction?

Reproduce with Node.js 24 from the repository root:

```sh
node benchmarks/feature-margin/explain.mjs
```

This offline experiment uses the 36 fictional titles bundled with the demo, its default 20 epochs, 2,048 buckets and 25% holdout, and its serialized INT8 model. It does not change the app, model format, or threshold.

The script tests an exact identity: the top class logit minus the runner-up logit equals the bias difference plus the sum of input-bucket contributions. Each contribution is the normalized bucket input times the difference in the two dequantized weights. It checks the traced input against the real feature extractor and compares the sum with the log ratio of the two softmax scores. The sum agreed within 6e-15 across 43 nonempty inputs; punctuation alone gave no prediction.

| Input | Top label | Score | Runner-up |
|---|---|---:|---|
| Чехол для iPhone 15 | аксессуары | 0.87822 | смартфоны |
| Ноутбук Apple MacBook Air 13 256 ГБ | смартфоны | 0.80315 | кабели |
| Ноутбук MacBook Air 13 | смартфоны | 0.50838 | аксессуары |

The laptop isn't a supported category. `гб` and `apple` hit buckets that favored the smartphone decision over cables. The whole-word feature for `ноутбук` hit bucket 598, which had seen only the bigram `провод для` in the 27 training rows. This explains why a displayed word cannot be treated as the source of the weight. The shorter input is a separate prediction: normalization and the runner-up both changed, so its score difference is not a sum of removed contributions.

**Limitations.** The decomposition explains a specific pair of class scores, not confidence that the class is correct. Features can share buckets. An existing model export has no training strings; the training collision is verifiable here only because the fixture and split are known. This is a diagnostic of one toy classifier, not a catalog accuracy benchmark.
