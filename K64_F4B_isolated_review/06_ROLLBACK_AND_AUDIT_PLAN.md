# K64-F4B｜隔離測試回復與稽核方案（尚未授權執行）

## 原則
- **唯一未來可申請執行的專案：** `crekxqasgshghjaltvyh`（kushe-k64-isolated-lab），ap-southeast-1。所有工具呼叫都要顯式填入 project ID；SQL 內的註解不能作為專案身分驗證。
- **絕對禁止接觸：** 正式 `jimcybsztnwfzrnvexsp`、舊 Lab `ldktrfgzzzmklhsnfrol`；不可匯入任何真實 ERP、員工、銀行、薪資、發票、請款或應收資料。
- SQL 審閱檔均以 `BEGIN; DO ... RAISE EXCEPTION` 開頭並以 `ROLLBACK` 結束；**不是可執行 Migration，不能移除阻擋後整包套用**。另行授權的實際建置檔必須從頭審核並簽定 SHA-256。

## F4B → F4C 的逐階段准入條件
1. 事前重新列舉 `pg_namespace` / `pg_class` / `pg_proc` / `pg_policies` / `pg_roles`，確認零 K64F4B 物件；若存在任何同名物件立即停止，**不得先刪除**。
2. 確認 Supabase Data API 的 exposed schemas **沒有** `k64f4b_private`，並檢查 `public`、`anon`、`authenticated`、`service_role` 的有效 `USAGE`/`EXECUTE`/DML 權限。
3. 確認實際 PostgreSQL owner、`BYPASSRLS`、`rolinherit`、`pg_auth_members`、`pg_default_acl` 與 `SECURITY DEFINER` 規則，限制測試 API 身分；`service_role` 絕不出現在瀏覽器。
4. 對新的真正 SQL 建置檔執行 PG17 native SQL + PL/pgSQL AST 驗證，以及隔離權限審查、人工逐項批准；**先預設全拒絕，再單獨批准測試用真實 RPC**。
5. 建立供測試專用的 Auth 帳號前須獨立明確授權，不得以任意 `test_sessions` 取代可信 `auth.sessions`，不得使用偽造 GUC 當作已驗證 JWT。
6. 對表格與函式進行最小權限驗證後，逐步使用虛構 `SYN-` 案件驗收 28 項，包含二連線 CAS、即時 Session 撤銷及禁止跨公司。
7. **任一 FAIL 立刻停止**，留下 schema/角色/時間戳、API/DB 錯誤與前後狀態（但遮蔽 JWT/token），不得自動修復、繼續測試或自行清理。

## 回復政策（需另行授權）
- 未提交的 PostgreSQL DDL 應保持同一 transaction，任何失敗需 `ROLLBACK`；觀察工具回傳與 transaction status，不能假設已回復。
- 對已提交的 sandbox-only 物件，先比對當時建立的精確清單、owner、實際 grant 和綁定 SHA；建立審核過的反向拆除腳本。**不使用未經核對的 `DROP ... CASCADE`；不刪除 Supabase 系統表或 Auth 用戶。**
- 測試 evidence 與清理日誌要保存到本地授權場所，不將 token、DB 密碼、真實公司資料存進 GitHub 或交付 ZIP。
- F4C 完成也不自動合併 main／beta、部署正式 ERP 或修改正式 Supabase。

## 当前結論
**本階段沒有執行 SQL、沒有建立測試物件，無需回滾。K64-F4 / 正式發布皆 NO-GO。**
