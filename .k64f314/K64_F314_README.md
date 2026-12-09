# K64-F3.14｜GitHub Actions PostgreSQL 17 原生語法驗證 CI 候選稿

**狀態：完全離線準備，未提交／未推送 GitHub，未建立 PR，未執行 GitHub CI。**

## 與正式環境的隔離
- 基準：GitHub K63 `main` SHA `197c1561f4c8f0c3f4e665a0908be3f4482bba71`。
- 新分支提案：`codex/k64f314-pg17-native-grammar-gate`，必須由 K64-E Draft head SHA `0972dc677cc50d087162585e7028440690a2310e` 派生；**尚未建立**。
- PR 預定 base：`codex/k64e-test-project-provisioning-preflight`，不可合併 `main`。
- 僅有 `.k64f314/` 與一支 `.github/workflows/k64f314-pg17-offline-grammar.yml`，不得變更 `assets/`、正式 `index.html`、`supabase/migrations` 或任何 ERP 資料。
- 只允許 outbound HTTPS 官方 PyPI 索取 `pglast` v7.25 wheel 並驗證官方 metadata SHA-256；從不連線 Supabase，沒有 credentials 或 Secrets。

## 解析與阻擋如何區分
1. `source-and-scope`：嚴格核對新增檔清單、原始 SQL SHA256、F34/F38 的中止及回滾封套；本機可測。
2. `grammar`：GitHub Ubuntu 24.04 Python 3.12 臨時 venv；從 PyPI 安裝已驗證的 `pglast==7.25` Linux wheel，執行 PG17 SQL AST 和八個 PL/pgSQL 函式語法解析。**即使完成也不能據此認定 SQL 語意、RLS 或實際權限可運作。**
3. `release-blocked`：**刻意回傳失敗**，明確標示目前 RPC 仍接受未可信的 actor/session 參數及尚未通過 Auth/RLS/CAS 實證；即使 `grammar` 成功，整個 CI 仍保持紅燈防止誤合併。下一階段須獨立審查安全候選稿，不可直接移除這個阻擋。

## 本地已完成／尚未完成
- 本地可執行 `python3 .k64f314/local_self_test.py`、`python3 .k64f314/strict_scope.py`：僅驗證候選安全路徑、來源雜湊與拒絕機制。
- 這裡無法安裝 PG17 原生解析器，所以 **實際 GitHub Actions 語法解析尚未執行，也不是 PASS**。
- 使用者本輪「下一步」不是明確授權改 GitHub；必須另取得 `只在獨立候選分支新增 CI` 的明確授權後才能推送或建立 PR。

## 不得做的事
- 不得呼叫 Supabase `execute_sql`、`apply_migration`，不得建立／還原／刪除任何專案或資料。
- 不得修改或合併正式 `main`、正式 schema、實際請款、應收、銀行、薪資、抽成、發票、PDF。
- 不得在 workflow 中引入 Supabase Key、連線字串、資料庫密碼、正式備份。
- 不得將語法通過視為發版授權：K64-F4 依然 NO-GO。

## 安全說明
`pglast` 的 SQL AST 是語法解析，PL/pgSQL 是程序語法解析；兩者均不會在 PostgreSQL 資料庫中實際執行，也不會證明 function owner、RLS、grant、JWT/session 或 CAS 正確。解析器套件從 PyPI 取得，雜湊校驗證明下載與 PyPI metadata 一致，但仍須評估套件供應鏈風險。
