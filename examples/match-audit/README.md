# Synthetic two-catalog audit

1. Open NeuroMatch, train on the built-in demo and leave the threshold at 80%.
2. Upload `catalog-a.csv` and `catalog-b.csv` in the same order. Download the candidate CSV.
3. Review the report using the known outcomes below. Keep the two source files. Their `pack` and `price` columns are reference data, not model inputs. In Excel, import identifiers as Text instead of opening the CSV directly.

| Source A | Expected source B | Manual reason |
| --- | --- | --- |
| 00017 | 01017 | Same phone, capacity, and exact SKU `00123`. |
| 00018 | 01018 | Same white mug, no SKU; 01019 is blue. |
| 00019 | None | A three-pack is not the single-unit listing 01021. |
| 00020 | None | 01020 is a case, not a phone; `AB-12` and `A-B12` are distinct source SKUs. |

The nonempty, exact SKU-only baseline finds one pair, 00017 → 01017. It misses the white mug and does not accidentally join the phone to the case. The model ranks candidates to inspect; **do not use its suggestions to overwrite catalog records**. This fixture is illustrative and does not measure customer catalog quality.

On the built-in model, the report proposes the correct phone at 0.92167 and ranks the correct mug first at 0.65454 (review). It returns no likely match for the three-pack and incorrectly proposes the case at 0.91717. Keeping both source SKUs visible makes that error easy to audit. This example does not change the default threshold or matching behavior.
