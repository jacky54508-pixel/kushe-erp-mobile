# K35｜整套 ERP 介面正式化候選

使用者要求：整套介面採正式企業 ERP 風格，既有資料不得變更。

## 範圍

以正式 main `4ab01f819b3d84b6cf478ed46e29c5a638b394b9` 為基準，只新增兩份螢幕樣式及入口載入連結。完整保留原有 HTML、60 個 JavaScript 檔、35 個原始樣式檔、列印模板、資料結構、帳務計算、登入與同步程式。

涵蓋首頁總覽、客戶／案場、報價單、請款單、待請款施工、應收帳款、應付帳款、銀行帳戶、發票、材料、員工、出勤／業績、薪資、報表、設定，以及共用導覽、登入畫面與操作表單。

介面採深藍導覽、白色工作區、清楚灰線、統一表頭、主次按鈕、金額字級與手機換行。應收 K34 的三層列表、四張財務卡、沖銷／保留款雙狀態及所有既有操作保留。

## 安全檢查

- `source_guard.py` 逐檔比對 260 份正式 Git blob，入口頁僅允許兩個新增 CSS 載入連結。
- 新 CSS 全部在 `@media screen` 內；不引入外部資源、不改列印規則。
- 自動測試只使用獨立 localhost、全新瀏覽器 context 及合成資料。正式 ERP、正式 Supabase、真實備份與登入憑證都不使用。
- 全模組測試只執行導覽、查看、搜尋、展開以及表單開啟／取消，並逐次比對業務儲存內容和緊急鏡像。
- 原 K34 測試沿用既有收款、折讓、保留款、發票、銀行、薪資等合成回歸情境；P35/P36 測試原檔保留。

## 執行

```bash
python .p41-k35-tests/source_guard.py
python .p41-k35-tests/interface_acceptance.py --output /tmp/k35-interface
python .p41-k34-tests/acceptance.py --output /tmp/k35-accounting
python .p41-k35-tests/legacy_regression.py
```

需安裝 Playwright 及 Chromium。`--baseline` 模式排除新樣式，用於對照既有正式介面。合成畫面與結果輸出至指定目錄，不寫入專案業務資料。

## 候選與發布

候選分支為 `codex/k35-enterprise-interface`。專屬 CI 僅有 `contents: read`，沒有部署 job、Pages 寫入權限、正式環境或資料服務憑證。既有 Pages 工作流程仍只由 main／beta 觸發，K35 不修改它。

本候選須完成測試及介面審閱後，再依使用者的正式發布授權處理。測試結果與限制會記錄在 PR；候選完成不等於已部署正式版。
