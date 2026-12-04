# NeuroTable → WooCommerce category review

Use this example to test an offline catalog cleanup. NeuroTable suggests a category; a person decides what to import. **Do not import the full prediction report into a store.**

1. Export `ID`, `SKU`, `Name`, and `Categories` from the target store. Keep the original file and a store backup. The included [catalog.csv](catalog.csv) is fictional; its IDs are not valid for your store.
2. Train NeuroTable on labeled rows with one intended target per product, then score the candidate file by `Name`. Use a separate label column if products can have several WooCommerce categories. The browser produces a review CSV; a CLI can use the offline [PHP runtime](../../php/NeuroTable.php) for the same scoring.
3. Review **all** proposed changes. The default demo offers a sensible label for the phone case, but also suggests “смартфоны” for both the vacuum and the laptop. The laptop scores 0.803 and is not flagged at 0.65. A score is not approval.
4. Build a separate [update CSV](approved.example.csv) containing only `ID,Categories` and approved rows. Use IDs from this export, not another store. Write the **complete intended category list** and map to existing paths. For example, replace “Архив” with “Электроника > Чехлы” and retain “Распродажа”. Skip unresolved rows entirely; an empty mapped category cell is not a no-op.
5. On a disposable or staging copy, use **Products → Import → Update existing products**. Map only the two columns, check the importer report and re-export the changed IDs. Compare the assigned categories and other fields. Derive a [rollback CSV](restore.example.csv) for the same IDs from the original category values. Before restoring, check that no one has since changed the rows.

[WooCommerce CSV import/export guide](https://woocommerce.com/document/product-csv-importer-exporter/#update-existing-products)

## Repeat the importer smoke test

This runs the real WooCommerce importer in a fresh **local** WordPress Playground with SQLite, not on a hosted or production store. It creates fictional products and categories. Mount only the fixture directory and the extracted stock WooCommerce plugin. With Node.js 24, `@wp-playground/cli@3.1.67`, and WooCommerce 11.3.1 extracted into its own folder:

```sh
npx --yes --package @wp-playground/cli@3.1.67 wp-playground-cli run-blueprint \
  --wp 7.0.9 --php 8.3 --blueprint examples/woocommerce/blueprint.json \
  --mount "$PWD/examples/woocommerce:/fixtures" \
  --mount "/absolute/path/to/woocommerce:/wordpress/wp-content/plugins/woocommerce"
cat examples/woocommerce/result.txt
```

The smoke test writes `result.txt` into the mounted fixture folder. It intentionally tests the effect of a mapped blank on the disposable product, then restores its original categories. It checks category assignments, product names, SKUs (including leading zeros), regular prices and term count. This exercises the importer beneath the UI; it does not test a browser upload, third-party extensions or a production database.

Verified on WooCommerce 11.3.1, WordPress 7.0.9 and PHP 8.3.37 in Playground: one approved row updated, two omitted products unchanged, no new terms created, and rollback restored the original assignments. A mapped blank changed the control product's categories.
