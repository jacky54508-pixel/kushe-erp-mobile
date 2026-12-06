# K51.5｜裝置信任、同步衝突與備份還原隔離驗證

## 執行範圍
- 最新正式 K50.2 main 基準：`53afe54dc22b7bfadf9124f18220bb9711704c28`。
- 只允許 `.k51-*` 稽核／測試及對應 GitHub workflow，禁止調整正式資產、Supabase、GitHub main/beta 或真實 ERP 帳務資料。
- 所有資料以獨立 Chromium、localhost 與虛構使用者／工程／帳務建立，沒有正式雲端帳號。
- 測試結果失敗必須保留，不得跳過或將 BLOCKED 改為 PASS。

## 已完成之 K51.4
- 432 項真 Chromium 合成同步測試 PASS。
- 69 項財務來源防護與 68 項 cloud CAS／折讓合成契約 PASS。
- K40 的桌機『更多』選單必須先展開，再編輯未請款明細。

## 本次驗證門禁
1. Device：重新執行 K38 正式 Store＋CloudSync＋Settings 的信任裝置切換、未同步拒絕、在途 writer、帳號切換、錯誤還原及本機持久化防護。
2. Recovery：重新執行 K38 包裝後的 K24 原始還原／中斷／rollback／commit token 檢查，保留舊測試斷言；若測試不再相容，標記 BLOCKED 並分析。
3. Cloud：重跑目前 K51.4 的合成 Store 編輯與雲端同步契約；任何失敗不得發布。
4. Source：git diff 僅限稽核和 CI，正式主程式無任何修改。

## 限制
不同瀏覽器 context 或 VM 模擬可以覆蓋衝突邏輯與持久化機制，但**不等於**真正電腦／手機在正式 Supabase 上同時編輯的端到端測試；也未用正式完整備份進行還原演練。實際資料完整性仍須依照正式 ERP 實際驗收，不可從合成測試推論。

## 發布
K51.5 僅稽核，PR #136 維持 Draft；不得合併或發布。
