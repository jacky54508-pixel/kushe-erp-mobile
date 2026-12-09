# K64-F3.19｜公司權限與催款聯繫紀錄隔離設計（NOT DEPLOYED）

**狀態：候選分支／虛構模型／SQL 僅供 PG17 解析；F4 NO-GO。**

## 固定基準與不可碰觸範圍

- GitHub 正式 K63 `main`: `197c1561f4c8f0c3f4e665a0908be3f4482bba71`。
- 本次獨立分支從 K64-F3.16 `d094a5aa7a48acafae36ab82a2d39a4ee343dd1a` 建立。
- 正式 Supabase `kushe-erp-cloud`（`jimcybsztnwfzrnvexsp`）及舊測試 `kushe-auth-lab`（`ldktrfgzzzmklhsnfrol`）一律禁止 K64 測試。
- 新隔離專案 `kushe-k64-isolated-lab`（`crekxqasgshghjaltvyh`）**本階段也不執行 SQL**、不建表、不寫入、不建立 Auth 帳號或種子資料。
- 不修改 `main`、`beta`、任何正式 ERP 核心檔、原請款、應收、發票、銀行、薪資、抽成或 PDF。不合併、不部署、不加入正式頁面。

## 公司角色和功能權限：來源與限制

正式 `assets/js/auth-gate.js` 有 `owner / admin / accounting / employee` 四種角色，並以 `company_members`、`companies` 及 `erp_company_states` 核對有效公司身分。不能把 K64 原先的 `owner_user_id` 當作 `company_id`，也不能默認把原有 `receivables` 權限直接授予催款功能。

| 公司角色 | `contact:read` 可授權資格 | `contact:append` 可授權資格 | 預設 |
|---|---|---|---|
| owner | 可 | 可 | 皆拒絕 |
| admin | 可 | 可 | 皆拒絕 |
| accounting | 可 | 可 | 皆拒絕 |
| employee | 禁止 | 禁止 | 皆拒絕 |

有資格不等於有權限；必須另有 **同一 `company_id`、同一 `user_id`、指定單項功能**的有效授權。讀取與新增分開檢查，沒有自動授權 API。第一階段無正式授權資料表、沒有管理操作入口。其他所有角色、未定義角色、員工一律拒絕。

## 信任邊界與撤銷

- 請求須由受信任的 Supabase Auth/PostgREST 層驗證 JWT；資料庫直接 SQL 連線的 GUC 不能作為 JWT 證明。使用 `auth.uid()`、`auth.jwt()`、`aal2` 與 `session_id` 只是未來**在已驗證 API 上**的設計前提。
- DB 需重新核對 **剛好一筆有效公司 membership**、請求 `company_id` 相符、公司和功能均啟用、當前角色在可授權集合、明確 `contact:read` 或 `contact:append`、Session 在伺服器仍有效且未撤銷。
- Session 生效來源與正式 Auth `auth.sessions` 的一致性、裝置撤銷對已簽署 JWT 的即時影響都**未實測**。不得自行建立「永遠有效」的 Session 映射。也不能依靠前端自報角色或可編輯 `user_metadata`。
- 以公司為範圍的 transaction advisory lock 只是一種候選設計；授權變更、撤銷、讀取與追加**全部必須在真正 DB 執行時採用相同順序**。不得主張模擬測試能證明交易競爭安全。
- `SECURITY DEFINER` 在實際 PostgreSQL 中可能繞過 RLS，必須另外驗證函式擁有者、有效 GRANT、`search_path`、`pg_proc`、`pg_auth_members`、`pg_default_acl`、`pg_policies` 和 schema 暴露方式。在驗收前**沒有任何公開 EXECUTE 授權**。

## 僅供審閱 SQL 草稿

`.k64f319/K64_F319_REVIEW_ONLY_company_contact.sql` 在 `BEGIN` 後立即 `RAISE EXCEPTION 'K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION'`，結尾仍有 `ROLLBACK`。全文僅供語法解析，不是 migration；不得刪除阻擋後使用。只規劃虛構公司、員工、逐人權限、Session、`SYN-` 原單及 K64 sidecar 事件；不連 `erp_states`、不讀真實 ERP 資料。寫入／讀取／撤銷 RPC 僅為封閉且不公開的 stub，均會拒絕呼叫。

## 驗證界線

1. **離線測試：** 重跑上一階段凍結的 43 項虛構模型測試及新候選的結構、反向和 Session 拒絕檢查。
2. **PG17 CI：** 固定 SHA-256 解析審閱稿 SQL AST 及 4 個 PL/pgSQL 函式。解析器只能檢查語法，不能證明 RLS、權限、JWT 撤銷或資料庫交易。
3. **NO-GO：** `release-no-go` CI 工作無論語法成功與否都故意失敗。整體 CI 顯示 Failure 是預期，不能被視為部署授權。
4. **28 項真實資料庫情境：** 全部仍標示 `NOT_RUN`；未經 F4 另外明確授權不得執行。不得將正式公司任何真實資料複製到 sandbox。

完成本階段不會建立功能、不會開放使用、不會影響正式 K63。
