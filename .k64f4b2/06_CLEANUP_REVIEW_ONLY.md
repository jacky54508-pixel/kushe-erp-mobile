# K64-F4B.2｜隔離資料庫回復／清理審查稿

**此文件不授權清理；不得直接貼進 SQL Editor 執行。** 完成每階段後記錄 schema/role/policy/privilege 的前後快照、SHA、操作者與時間。若 SQL 交易在 COMMIT 前出錯，確認事務確已回滾，不可只相信 UI 提示。

僅允許未來獨立核准的 `crekxqasgshghjaltvyh`。不得對 `jimcybsztnwfzrnvexsp` 或 `ldktrfgzzzmklhsnfrol` 清理；不得觸及 `auth`、`public`、`storage`、`realtime`、任何 K63 ERP 物件。

### 復原前置查核

1. 外部驗證測試 project ID、GitHub 候選 SHA、13 檔 F4B.1E 基準與本候選檔案雜湊。
2. 用唯讀查詢核對 **唯一** 新增 schema `k64f4b2_private` 的 owner、7 張表、7 條 deny policies、唯一自有 trigger 與 1 或 4 個函式（依階段），確認沒有新增外部依賴或被其他程式使用。
3. 核對無公開 `EXECUTE`、無非預期 grants、無任何真實公司資料或 Auth 帳號。
4. 若 catalog 與建置清單不吻合立即停止，不猜測、不使用通配符刪除。

### 僅供人工審閱的拆除順序（非本輪可執行檔）

- 先核對並逐一移除 3 個**確實存在且歸屬 K64** 的 RPC；再移除 `reject_event_mutation()` 的 trigger 與函式。
- 先刪除 `contact_events`，再依 FK 順序刪除 `contact_heads`、`test_sources`、`test_sessions`、`test_contact_grants`、`test_company_members`、`test_companies`；每張表先確認名字、owner 和 FK 範圍。
- 刪除 schema 時只允許明確 `RESTRICT`，**禁止 CASCADE**。遇到任何非預期依賴立即停止。
- 驗證 schema 消失、沒有 K64 角色、沒有新增 Migration/外部 schema 變更，保留審核證據。

此回復操作需要**另一個明確授權**，不是 F4B.2 或下一個 schema 建置授權的一部分。
