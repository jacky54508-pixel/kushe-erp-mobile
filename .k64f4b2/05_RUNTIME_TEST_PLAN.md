# K64-F4B.2｜28 項實測條件與真正限制

**目前狀態：28/28 NOT_RUN。** 這份文件不是資料庫權限驗收證據。

第一階段建置的 7 個表均為 FORCE RLS + RESTRICTIVE 全拒絕；直接 ACL 不授予 `anon`、`authenticated`、`service_role`。即使管理者未來錯誤地授予 SQL SELECT，也不能把這視為新增功能授權。

## 逐段准入

- **0｜讀取環境：** 使用已通過的 F4A 結果及 `00_PREFLIGHT_CATALOG_SELECT_ONLY.sql`，外部 connector 精確核對 `project_id=crekxqasgshghjaltvyh`，以及 `main`/`beta`/候選 SHA；取得單獨授權方可執行。
- **1｜建置預設拒絕：** 經單獨授權後才能執行 `01_BOOTSTRAP_DENY_ALL.sql`；成功後查目錄與有效 ACL。不能把 `postgres` 的 `BYPASSRLS` 權限視為一般 API 存取成功。
- **2｜拒絕型 RPC 樣板：** 經另一筆授權後才能執行 `02_RPC_STUBS_DENIED.sql`，明確核對沒有任何 `PUBLIC`、`anon`、`authenticated`、`service_role` 的有效 EXECUTE。此時完全沒有可用的聯繫紀錄新增功能。
- **3｜全部停用的虛構資料：** 再次取得授權才能由測試庫管理者執行 `03_DISABLED_SYNTHETIC_FIXTURES.sql`。此檔只建立虛構公司、會員、Session 占位資料和 SYN 原單，**不建立任何真正的 Supabase Auth 帳號／Token**。
- **4｜Auth/JWT/實際 RPC：** 需另行設計可靠的 Supabase Auth `auth.sessions` 驗證與私有權限界線，在可信的 PostgREST API 入口測試。測試用 `test_sessions` 不等於 Auth Session。不能透過直接 SQL 設定 JWT GUC 當作真實登入驗證。
- **5｜CAS/冪等/撤銷：** 需在隔離 DB 另行批准可工作的 RPC 和有限測試權限後，使用兩條獨立連線測試鎖、撤銷、CAS、相同事件重送等；不得拿 mock 結果當作 PostgreSQL PASS。
- **6｜回復：** 依獨立核准的清理清單逐項驗證後才可清除完全歸屬 K64 的測試物件，禁止 `DROP ... CASCADE` 或任何正式庫操作。

## 必守的公司角色規則

`owner`、`admin`、`accounting` 只有**可被授予資格**，還需相同 `company_id`/`user_id` 和 `contact:read`／`contact:append` 的明確授權；`employee` 第一階段無權；任何權限或 Session 撤銷必須使後續請求拒絕。

## 重要風險

Supabase Data API 的暴露設定及 `SECURITY DEFINER` owner bypass RLS，不能靠 SQL 註解或原生語法檢查證明安全；在有完整 API/DB 權限實測前，F4 依舊 **NO-GO**。
