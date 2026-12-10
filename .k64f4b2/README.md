# 酷舍 ERP｜K64-F4B.2 隔離資料庫最低可執行候選套件

**狀態：已準備 SQL 檔案，**但 **未授權執行／未推送 GitHub／未驗證 SQL 原生 PG17 語法／未授權建表或測試帳號／K64-F4 NO-GO**。

本包是從已經通過 PG17 解析的 K64-F4B.1E 審閱設計**重新編寫**的 SQL 候選，**不是把舊稿的 `RAISE EXCEPTION` 或 `ROLLBACK` 刪除後直接執行**。因此需要重新進行原生 PG17 AST、權限與資料庫實測，不能引用舊 CI 充當本包 PASS。

## 嚴格隔離對象

唯一未來可能另外授權的測試專案：`kushe-k64-isolated-lab`，ID `crekxqasgshghjaltvyh`，PostgreSQL 17。**禁止** 正式 `jimcybsztnwfzrnvexsp`、舊實驗室 `ldktrfgzzzmklhsnfrol`。

SQL 不能驗證 Supabase 專案 ID；執行工具必須在送出前取得實際 project ID、名稱、地域及狀態，而且在每段開始前再驗一次。禁止將公司真實請款、應收、發票、銀行、薪資、抽成及任何備份導入測試庫。

## 各份文件

- `00_PREFLIGHT_CATALOG_SELECT_ONLY.sql`：查原始環境，不查業務列；尚未獲准執行。
- `01_BOOTSTRAP_DENY_ALL.sql`：**可執行 SQL 候選**（尚未授權），建立唯一新 schema、7 張表、7 條 FORCE RLS deny policies，還有不可更新/刪除事件的 trigger；0 個公開 RPC。
- `02_RPC_STUBS_DENIED.sql`：**可執行 SQL 候選**（尚未授權），3 個 `SECURITY INVOKER`、只會拒絕呼叫的私有 RPC；無 public schema 暴露、無 API EXECUTE 授權。
- `03_DISABLED_SYNTHETIC_FIXTURES.sql`：**可執行 SQL 候選**（尚未授權），兩家虛構公司、5 個虛構會員、3 個虛構 Session 占位及 2 筆 `SYN-` 原單；所有開關都預設 false，0 個真實 Auth 使用者。
- `04_VERIFY_CATALOG_SELECT_ONLY.sql`：只核對 schema、有效 USAGE、RLS、policy 數量等，尚未執行。
- `05_RUNTIME_TEST_PLAN.md`：測試與授權依賴。
- `06_CLEANUP_REVIEW_ONLY.md`：僅供未來另外核准清理時審閱，不附可直接執行的 DROP SQL。
- `07_28_CASES_NOT_RUN.json`：保留 28/28 未執行的真實 Auth/RLS/RPC/CAS 測試案例。
- `08_GATE_POLICY.json`：各階段都標 `authorized=false`，記錄禁止操作與唯一測試專案。
- `F4B2_VERIFY_OFFLINE.py`：離線靜態檢查與反向測試，不連接 GitHub、PostgreSQL 或 Supabase。
- `SHA256_MANIFEST.json`：檔案 SHA-256 固定清單。

## 重要的未完成部分

本套件**只準備「預設拒絕」的最小資料庫底座，不提供可供前端操作的真正催款 RPC**。真正可工作的新增、讀取、Session 撤銷、二裝置 CAS／冪等及 Auth JWT 驗證尚未完成，也**不會**因建立拒絕型 RPC 就自動放行。

`postgres` 和 `service_role` 的 `BYPASSRLS`、Function PUBLIC 預設 EXECUTE、Data API 暴露設定都必須另行驗證；不能以 SQL 註解、函式 signature 或 YAML 單獨保證安全。

下一步：先將候選在隔離 GitHub CI 執行 PostgreSQL 17 語法解析（需另外明確授權），確認政策、函式及所有 SQL 內容均符合，再依不同階段逐一取得 sandbox SQL 授權。**不得合併/部署 main；正式 K63 資料不動。**
