# 数据暂存收件箱

这里放**可能有用但尚未整理、口径不明、来源待确认**的文件。放在这里的文件：

- 不参与 `scripts/curate-data.mjs` 的解析；
- 不进入 `data/curated/`、`data/manifest.json` 或任何引擎/UI 数据路径；
- 默认被 `.gitignore` 忽略，只有本说明受版本控制；整理定稿后迁入 `res/` 并生成到 `data/curated/` 提交。

可选做法：确定需要后，把原始文件归档到 `res/`（保持原样），在 `scripts/curate-data.mjs` 增加映射和校验，再重建 curated。若确认只是废弃资料，再由人工在不影响原始资料的前提下清理。

请勿把“已验证且参与规范化”的数据放在这里当正式输入；正式原始资料统一放 `res/`，正式规范化结果统一生成到 `data/curated/`。
