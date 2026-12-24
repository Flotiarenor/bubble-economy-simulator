# Generated canonical data

本目录的实际 CSV 由 `npm run data:curate` 从本地 `res/` 生成，并全部提交到仓库，保证统一口径的数据和代码一起检出、可复现。

生成文件清单、行数、SHA-256、日期范围和来源记录见 [`data/manifest.json`](../manifest.json)；统一口径与质量注意事项见 [`data/README.md`](../README.md)。

不要手改本目录生成文件；改 `scripts/curate-data.mjs` 后重跑。
