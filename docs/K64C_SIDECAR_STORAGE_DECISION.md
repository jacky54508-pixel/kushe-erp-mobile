# K64-C｜催款紀錄正式儲存架構設計（隔離、唯讀研究）

**狀態：設計候選／不可發布／沒有正式資料寫入。**

基準：K64-B PR #155 頭版 d82df004ade0e0cb070aeb21b0c4361260f9dc02。
本 PR 疊在 K64-B 候選之上，沒有修改正式 K63 main (197c1561f4c8f0c3f4e665a0908be3f4482bba71)。

## 1. 對現有系統的唯讀事實核對

截至本次盤點，Supabase public.erp_states 含：
- user_id (uuid, NOT NULL)
- data (jsonb, NOT NULL)
- updated_at (timestamptz, NOT NULL)
- sync_version (bigint, NOT NULL)
- last_writer_mode (text, nullable)
- last_base_sync_version (bigint, nullable)

現有 assets/js/cloud-sync.js 透過 /rest/v1/erp_states 按 user_id 取得整份 data，對本機與雲端 JSON 做快照指紋與 CAS 版本核對；內含 20 MiB 的還原快照大小上限、可信任設備與復原的多項保護。assets/js/erp-store.js 使用 IndexedDB KuSheERP25_Core34_DB / erp / main、Emergency mirror 與帶 journal 的本地快照交易。正式業務快照的 meta.businessSnapshotRevision 序號與雲端 sync_version 不是同一個版本欄位，禁止互換。

截至查核時未看到專用的 collection_contact_events／collection_followups 表或獨立催款紀錄集合。不能把現有請款 note 或 audit 當成「已催款」證明。

**架構選擇：推薦獨立 sidecar 催款事件集合，不把 K64 events 直接塞回 erp_states.data。** 這是「設計提案」，沒有執行 Supabase migration。原因：舊版 ERP 上傳完整 JSON 時可能丟掉它不認識的欄位；如新事件直接共用既有業務 snapshot CAS，會增加請款／銀行／薪資／抽成的版本衝突及覆寫風險。

## 2. 擬議的正式儲存契約（尚未部署）

需經獨立授權後，再審查 SQL/RPC/RLS 版本：

- sidecar account contact revision：以 auth.uid() 綁定 owner_user_id（uuid），每個使用者僅一條單調遞增 revision。
- append-only event：event_id 唯一，高熵、冪等；owner_user_id、server_sequence、created_at_server 由**伺服器**產生／核實，不相信瀏覽器填寫。origin 同時必須包含 receivable_id、billing_id、customer_id、project_id、source_no 五重 ID，單據仍需在**同一 user_id 的 erp_states.data** 中能夠被唯一核實且匹配，不能用建商/案場名稱猜測。
- user-entered occurred_at、channel、contact_person、outcome、memo、promise_date、next_followup_date 需做長度、列舉、時區及日期驗證。承諾付款日**不得**寫入 ar.dueDate，不得將聯絡結果解讀為已入帳。
- 由 server-side RPC 以交易方式鎖定 account revision 行，確認 expected_revision、登入身分及許可、原單指紋、事件唯一性，再**原子追加** event 與 revision；競爭寫入只允許一邊成功，另一邊回 CAS_CONFLICT 並要求人工刷新。重送相同 event_id、相同 payload 可回傳已存在結果，event_id 相同但 payload 不同必須拒絕；不可自動改寫事件。
- 不可依賴前端 trusted-device UI 作為唯一授權；必須透過伺服器已驗證的身份／角色及設備策略。若目前帳號模型沒有足夠角色來源，fail closed 不開放新增。
- 僅授權可見本人資料（SELECT），撤銷 direct INSERT/UPDATE/DELETE；受限 RPC 單獨執行 append。RLS SELECT 依 auth.uid()；RPC 如使用 SECURITY DEFINER，必須固定 search_path、限制 EXECUTE、確認 session、設定審計與不可直接竄改歷史。
- 個別更正應新增 correction_event 指向原 event_id，不能 UPDATE/DELETE 已存在 contact。更正設計須獨立驗收，不混入第一版。

## 3. 與既有 ERP 安全隔離

- ERP erp_states.data、sync_version、meta.businessSnapshotRevision、銀行流水、請款、應收、PDF 的**任何寫入 API 都不受 K64 催款事件影響**。
- K64-C 候選不可新增 Supabase SQL migration、Edge Function、Store writer、Cloud Sync writer 或正式 HTML script 入口；本階段只描述協定並做合成模擬。
- 不把任一個裝置的本地模擬紀錄顯示成雲端已同步。登入、裝置安全及離線狀態未經服務端核對時，停在草稿或唯讀。
- K64-A/B 的 Node 記憶體權威、token、角色、CAS 都是**假的**，通過測試不代表正式 RLS/權限/備份通過。

## 4. 「完整安全備份」一致性設計

現有 ERP JSON 安全備份仍保留**原樣**，不能以 sidecar 假備份取代，也不能自動覆蓋舊 JSON。額外產生受控的 *配對備份包*：
- 正式 ERP 的完整安全備份 JSON（原樣）；
- 停止寫入或以可信快照機制取得的 sidecar events 原始完整流；
- pairing manifest，含同一 owner ID、ERP businessSnapshotRevision (sequence/id)、ERP sync_version、ERP JSON SHA256、sidecar revision、sidecar SHA256、建立時刻、schema 版本與各分類筆數。
- 取得配對前後，再重讀 ERP snapshot 版本、sidecar revision 與內容指紋；**任何漂移、帳號改變、版本不匹配、sidecar 漏筆或 hash 不一致，整包失敗**。兩個獨立讀取並不天然具備資料庫原子快照；未證明一致性前不可宣稱可恢復。
- 注意 SHA256 可用於意外損毀偵測，但不是防止惡意者「改資料後重算雜湊」的簽章。正式版要考慮簽章/受信任伺服器的審計封存。
- 還原前必須由使用者額外明確授權，確認目的 account 與來源一致、完整安全備份指紋一致、舊事件 ID 不被複製/覆寫、禁止把 backup 的 ERP JSON 自動覆蓋線上正常帳務。真正跨表恢復須另外經交易／維護模式驗證。

## 5. 部署順序與回退策略

1. **此階段**：只在 K64-C 隔離候選測試上述「兩筆來源綁定、配對快照兩階段、過期讀取/原單漂移拒絕」協定，資料皆 SYN-。
2. 未來經另行授權，先建隔離 Supabase project / schema；RLS、append-only server RPC、跨帳號、惡意重送與備份恢復皆 PASS。正式表未獲授權不得建立。
3. 未來另外核可時，以 feature flag 預設關閉的新介面做電腦/手機測試，不修改業務 writer；失敗時關閉 UI、保留既有事件，**不可盲目回滾/刪除任何紀錄**。
4. 發布前完整新備份、兩端 SYNCED、PR 嚴格差異、所有 ERP CI PASS、另行明確同意；發布後驗收兩端新增/查詢/離線衝突/權限/銀行薪資抽成等原有功能。

## 6. 非目標

不建立真實聯繫、不修改正式 Supabase、不寄出訊息或催款、不自動判定建商違約、不代替銀行收款證據。所有模擬成功結果均標為 SYNTHETIC_ONLY。
