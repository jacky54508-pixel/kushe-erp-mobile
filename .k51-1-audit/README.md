# K51.1｜K50.2 財務來源及同步安全唯讀稽核

## 安全界線
- 基準正式 main: `53afe54dc22b7bfadf9124f18220bb9711704c28`
- 本文件只在獨立 `codex/k51-1-finance-sync-readonly-audit` 候選分支新增，不修改 ERP 商業程式碼、main、beta、Supabase、真實資料及備份。
- 所有後續動態驗證僅使用獨立 localhost、合成資料、全新 IndexedDB 與禁止外部網路的測試環境。
- 目前僅完成原始碼初檢，未執行 K51.1 專屬動態回歸，以下判斷不得標記為端到端 PASS。

## 稽核依據與差異
前次 K37 稽核 PR #120（基準為較舊版本）提出成本/材料來源刪改後可能留下已開立進項發票的孤兒關聯，以及信任裝置切換後持久化疑慮。舊報告**不能**代表 K50.2 尚有同一缺陷。

K50.2 `assets/js/erp-store.js` 的原始碼已具備：
1. `payableSourceBlockers` 從 `payableDeletePreview` 檢查已付款、付款紀錄、銀行流水、發票號碼/狀態/紀錄及未知關聯。
2. `requirePayableSourceChange` 有阻擋來源刪改的例外；`deleteProjectCost`、`deleteMaterialUsage`、`saveProjectCost` 已呼叫此保護。
3. `payableForProjectCost` 和 `payableForUsage` 對不唯一或不完整的應付來源關聯採取停止修改。
4. 進項發票僅允許特定條件下修改成本備註，不應默許修改金額或刪除來源。
這些都屬靜態證據，尚未證明所有異常資料形態及跨裝置情境安全。

K50.2 `assets/js/cloud-sync.js` 已定義 `SYNCED`、`REMOTE_NEWER`、`LOCAL_NEWER`、`UNKNOWN_CONFLICT`、`RACE_BLOCKED`、`RESTORE_VERIFY_FAILED`、`DEVICE_TRUST_REQUIRED` 等分支；需要檢查各狀態在真 Chromium / IndexedDB 下是否符合禁止覆寫、回滾及裝置信任預期。

## 待跑的 K51.1 隔離驗證，不可冒稱 PASS
- FIN-01 已開立進項發票的成本刪除、取消應付、修改金額應阻擋，來源和已開發票不變
- FIN-02 材料使用有已開進項發票/付款時，刪除、改量、跨廠商重新指派不得破壞應付及庫存
- FIN-03 沒有付款/發票的合法新增與修改仍能使用；純備註修改不得改動帳務
- FIN-04 來源 ID 缺失、關聯不唯一、歷史單向關聯時應停止危險修改
- SYNC-01 信任/臨時裝置切換時，本機 IndexedDB、Emergency mirror 與雲端同步行為符合預期
- SYNC-02 本機/遠端較新及未知衝突，不得以舊版覆蓋新版
- SYNC-03 CAS 競態、還原驗證失敗及中途斷線，必須保留原始資料並顯示錯誤
- SYNC-04 重新載入、多分頁及手機/桌機虛構資料回歸
- GATE-01 比對來源 SHA 與測試分支差異；僅允許測試與報告檔案
- GATE-02 薪資、抽成、折讓、保留款、發票、銀行、庫存及 PDF 舊測試全數重跑

## 發布狀態
K51.1 現在是唯讀稽核準備階段，不是已修正缺陷，也不是正式發布。若發現缺陷，另行提交最小修正候選，完整 CI 與桌機/手機測試 PASS 且另獲明確授權後才可合併。
