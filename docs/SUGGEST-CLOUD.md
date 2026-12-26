# 主動推薦雲端（已移除）

「主動推薦」功能只存在於 1.3.0：側欄與外掛設定中的開關、租約中的 `suggest` 欄位、`cloud_capabilities` 的提議規則。1.3.1 已全部移除，不會主動提議，也不會自動送出。

現在只在本人明確要求時派工，用一般語句即可，例如「叫雲端 agent 幫我…」、「丟到雲端跑」、「have a cloud agent do this」。派工只送出一次，不再二次確認；只有任務或服務真的不清楚時才問。沒有指定服務時，依 Codex、Claude、Antigravity 的順序使用第一個已啟用的服務。

1.3.1 的測試結果與過程記錄在 [verification-log.md](verification-log.md) 的 2026-12-26 1.3.1 條目中。
