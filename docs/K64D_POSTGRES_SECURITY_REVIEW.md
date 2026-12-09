# K64-D｜服務端聯繫紀錄資料庫／RLS／RPC 安全審查方案

**安全狀態：設計與合成測試候選，不可在任一現有 Supabase 專案執行 DDL/DML。**
基準：K64-C Draft PR #156 (0c24b29d4995107ac94588d42e36c3e5fc0668c5)。
堆疊順序 K64-A #154 → K64-B #155 → K64-C #156 → 本 K64-D。
正式 main 仍為 K63 (197c1561f4c8f0c3f4e665a0908be3f4482bba71)。

## 唯讀盤點結果

Supabase 專案：
- kushe-erp-cloud (`jimcybsztnwfzrnvexsp`)：ACTIVE_HEALTHY，**正式**，完全禁止變更。
- kushe-auth-lab (`ldktrfgzzzmklhsnfrol`)：INACTIVE，既有隔離認證研究專案；**不擅自啟用、寫表或更換用途**。

在已確認專案中沒有可安全立刻執行 K64-D SQL 的獨立 *active* 資料庫。此階段 GitHub 只存放協議設計與虛構權限模型測試，不建立表、RPC、RLS，不觸及任何真實帳務、催款或客戶資料。

正式 ERP 同步：
- Cloud Sync 使用 public.erp_states，一個 user_id 對應整份 data JSON、sync_version、updated_at、last_writer_mode、last_base_sync_version。
- ERP Store 使用 IndexedDB 與 Emergency mirror、事務 journal，業務 revision 與雲端 sync_version 必須分開。
- K64 聯繫紀錄不應被寫入 erp_states.data 或原有業務 writer。

## 建議 sidecar schema（僅供設計審查）

選定與正式 ERP 完全隔離的新測試 Supabase project 後，再另行經使用者明確授權創建：

1. 私有 schema `k64_private` 的 `contact_heads` 表，每個 owner_user_id 一列，revision bigint 非負、不可直接由客戶端改。
2. 私有 schema `k64_private` 的 `contact_events`：owner_user_id、server_sequence、event_id (UUID)、source_ref（五重 ID）、occurred_at、channel、contact_person、outcome、memo、promise_date、next_followup_date、created_by、created_at_server、payload_hash（冪等用）；不得 UPDATE／DELETE。
3. 嚴格的受限服務端 `append_contact(expected_revision, event_id, source, payload)` RPC。角色及 owner 必須由可信任服務端查出（不可用使用者可修改的 user_metadata），created_by、server_time、sequence 不接受前端指定。每次事務內鎖住 owner revision；同一 event_id＋完全相同 payload 重送可回原結果，payload 不同拒絕，過期 revision 拒絕，跨 owner 拒絕。
4. 原單來源必須在 **同一 owner 的正式 ERP 業務快照**中以 receivable ID＋billing ID 唯一對應。若原請款已撤銷、來源有重複／不一致，停在待核對，不跨單自動改掛。
5. RLS：私有表仍啟用；只准受信任的最小權限角色／RPC 服務操作。未經允許的 anon、authenticated 不可直接 INSERT/UPDATE/DELETE。真正展示需要另設只回傳授權 owner 聯繫的受控讀取 RPC，不直接暴露私有 schema。
6. SECURITY DEFINER 風險：只有在證明不能使用 SECURITY INVOKER 時才准採用，需固定 search_path、明確 REVOKE PUBLIC EXECUTE、審查 definer 擁有的最小權限與 session/role 判斷，正式上線前用 Supabase Advisor 再檢查。
7. 多用戶權限設計尚未確定；**不應假設有「editor」角色就能代表其他人的 user_id 新增聯繫**。若正式帳號權限及公司共用資料政策尚未核對，禁用寫入。

## 安全測試矩陣（未在真實 SQL 執行）

| 檢查 | 必要行為 |
|---|---|
| 同 owner 可信任 editor | 原單有效、revision 正確時只追加一次聯繫 |
| 同 owner viewer | 只能查詢；不得寫入 |
| 跨 owner | SELECT、RPC 均拒絕，不洩漏其他公司紀錄 |
| anonymous、無 session | 拒絕讀寫 |
| 撤銷權限或裝置 | 原 token 再使用立即失敗 |
| 雙裝置同 revision 同時追加 | 只允許一筆成功，另一筆 CAS_CONFLICT，手動同步後才可繼續 |
| 相同 event_id 相同 payload | 冪等回傳既有結果，不增加序號 |
| 相同 event_id 不同 payload | 拒絕，不覆寫 |
| 修改既有 event 或直接 table write | 一律拒絕 |
| 來源 ID 缺漏、已撤銷原單、不同案場 | 拒絕，不靠案場或建商名稱模糊連結 |
| 承諾付款日 | 只能保留聯繫資訊，不能寫入原 AR dueDate 或銀行 |
| 配對備份 | ERP、sidecar revision 及 SHA256 前後核對，來源 ID 完整，任一漂移停止 |
| 復原 | 必須同 owner、空白 sidecar、ERP 快照未變、人工明確授權，失敗不改任何資料 |

## 本階段測試與正式上線界線

新增 .k64d-tests 的**虛構多租戶權限模擬器**與契約測試，以及僅供審閱、**不可執行的 SQL 設計草稿**。這些測試只驗證語意與安全約束，**不能代替 PostgreSQL、RLS、SQL transaction 或真實 Supabase Auth 測試**。

真正開始隔離 SQL 實驗前必須：
- 使用者明確同意另建**完全獨立**的測試 Supabase project（或另行同意重新啟用、改動認證實驗室，並先確認沒有需保護的既有資料）；
- 只在獨立專案以 SQL migration/RPC/RLS 演練，正式專案 id 必須納入拒絕清單；
- 測試成功後整理 CI 和差異、完整新備份、雙機同步與正式發布另行授權。

**此 PR 不含任何已執行的 SQL、不修改既有 main/beta/正式 Supabase 或任何業務資料。**
