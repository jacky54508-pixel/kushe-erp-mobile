# K64-E｜新獨立 Supabase 測試專案的安全建立關卡

**狀態：只讀盤點與隔離安全預檢。沒有建立專案、沒有執行 SQL、沒有修改任何舊專案。**

## 1. 目前即時確認的情況

在已連結的 Supabase 中，只有一個組織「酷舍企業有限公司」。既有專案：
- `kushe-erp-cloud`（id: jimcybsztnwfzrnvexsp），正式 ACTIVE_HEALTHY；**禁止用於任何 K64 測試／修改**。
- `kushe-auth-lab`（id: ldktrfgzzzmklhsnfrol），既有認證實驗室，INACTIVE；**禁止重啟或複用作 K64 測試**。

截至 K64-E 盤點時，沒有已授權的全新獨立 K64 測試專案；本 PR 只新增本文件、嚴格隔離 gate 及合成測試，沒有新增 migration、schema、Edge Function、正式頁面或任何資料。

## 2. 向使用者明確確認的新專案條件

1. **組織**：請使用者選擇要建立新測試專案的組織。目前只查到「酷舍企業有限公司」，但仍不能自行推斷使用者已授權該組織。
2. **提案名稱**：`kushe-k64-isolated-lab`，與所有現有專案不同。
3. **區域**：`ap-southeast-1`，與現有正式 ERP 區域相同，只為降低一般跨區複雜度；新專案仍應完全獨立。
4. **費用**：使用 Supabase 管理端的實際組織報價，向使用者明確列示貨幣、金額及計費週期；金額大於零時需要使用者明確同意後才建立。官方文件一般說明免費方案兩個運作中專案；付費方案新增專案可能增加 Compute 費，但**不能據此推斷這個組織的精確報價或方案**。
5. **建立動作**：除非取得上述同意，不得呼叫 create_project，也不得解除舊 auth-lab 的暫停。
6. **登入與 SQL**：新專案建立成功、project id 與 org id 比對、正式專案 ID denylist、狀態 ACTIVE_HEALTHY 後，**仍須另外明確批准只在新獨立專案建立測試 schema、RLS、RPC**。建立專案的授權不等於 SQL 寫入的授權。

## 3. 隔離測試環境的最小驗收矩陣（未執行）

- 不從正式 ERP 下載、複製、匯入任何真實資料；只能使用 `SYN-` 前綴的虛構單據與模擬公司資料。
- 真正 PostgreSQL 交易需經人工審查 SQL 後先在全新隔離專案建立；不能寫入正式 schema。
- 對 anon、authenticated、不同 tenant、viewer/editor、撤銷權限、失效 session 做 RLS/RPC 負面測試。用戶可控 `user_metadata` 不得授權寫入。
- 兩個實際連線同時提交相同 revision 的 append，必須只有一筆成功，另一筆 CAS_CONFLICT；事件冪等重送不能多出紀錄。
- INSERT 必須經受控函式，阻止直接 UPDATE/DELETE 和 `SECURITY DEFINER` 權限繞過；必要角色一律最小授權。
- 配對完整備份必須包含虛構 ERP 資料與 sidecar 所有事件、各自版本與雜湊，模擬損毀、跨帳號、還原至非空目的地拒絕。
- CI 全 PASS 後也**不授權**把測試程式、表或真實資料連入正式 ERP；正式上線須另一份獨立發版授權。

## 4. K64-E 候選的安全程式

`.k64e-tests/project_isolation_guard.cjs` 是 Node 純函式。它只檢查已授權組織、預期新專案、費用確認、身分及專案 denylist，並傳回**不可自動建專案、不可自動跑 SQL**的審查結果。真實專案的建立必須使用具備成本確認的外部管理流程；此 Node 程式本身完全沒有任何網路、資料庫、憑證或檔案寫入行為。

`.k64e-tests/project_isolation_guard_contract.cjs` 內所有 approval 狀態和新 project id 都是**虛構測試用 fixture**；不代表使用者已經同意、取得費用報價或獲得正式 SQL 授權。

## 5. 維持原 K64 隔離架構

K64-A PR #154、K64-B PR #155、K64-C PR #156、K64-D PR #157、K64-E 均為 Draft 分支；正式 main 保持 K63 `197c1561f4c8f0c3f4e665a0908be3f4482bba71`。不得合併部署，不得修改既有 ERP Store、Cloud Sync、請款、應收、發票、銀行、薪資、抽成、PDF 或任何真實資料。
