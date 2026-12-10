# 酷舍 ERP｜K64-F4B 隔離資料庫實測候選包

**狀態：OFFLINE REVIEW ONLY／NO SQL／NO GitHub WRITE／NO-GO**

唯一後續可被**另外授權**使用的 Supabase 測試專案：`crekxqasgshghjaltvyh`。正式 K63 GitHub `main=197c1561f4c8f0c3f4e665a0908be3f4482bba71`；`beta=62669539053a15174081ba8670b18248195c6f8c`；K64 原候選 `dcb4ef84c7474a7b1665775912b2e513c8aa20fa` 均不可變。

## 內容與限制

- `01_SCHEMA_REVIEW_ONLY.sql`：全新隔離 schema 與 7 張虛構模型表，RLS ENABLE+FORCE 及 7 條全拒絕 Policy；沒有公開表權限。
- `02_RPC_REVIEW_ONLY.sql`：三個不開放、不提供功能的 `SECURITY INVOKER` RPC 拒絕樣板；未實作真正新增、讀取、撤銷。**不能把 stub 當作功能完成。**
- `03_FIXTURES_REVIEW_ONLY.sql`：兩家虛構公司、5 名虛構會員、3 個虛構 Session、2 筆 `SYN-` 原單；所有帳戶、功能、授權及來源均預設未啟用，並未建立 Supabase Auth 用戶。
- `04_28_LIVE_TESTS_NOT_RUN.csv`：原 F3.20 28 項完整案例，全部 NOT_RUN，不能冒稱已驗證。
- `05_F318_ORIGINAL_policy_model.py`：凍結的 F3.18 離線虛構權限測試（不等於 PostgreSQL 實測）。
- `06_ROLLBACK_AND_AUDIT_PLAN.md`：另行授權的回復、權限盤點、即停條件與證據規範。
- `F4B_STATIC_TEST.py` + `F4B_TEST_RESULT.json`：靜態範圍及離線模型測試，沒有 SQL 寫入。
- `SHA256_MANIFEST.json`：交付檔案雜湊核對。

## 關鍵安全設計

1. `company_id + user_id + 獨立 contact:read/append`，但 **owner/admin/accounting 只有受授權資格，預設無權；employee 永遠禁止**。
2. Auth JWT 身分、AAL2、真實 Session 撤銷與 `auth.sessions` 關係仍需獨立的安全設計與實測。任何 GUC／客戶自報都不能充當驗證證據。
3. 正式 ERP `company_members`、`erp_company_states` 不可拿到 sandbox 直接連線或複製；所有數據均為虛構。
4. **所有 SQL 檔案故意無法執行**：內含強制錯誤，完整檔案執行時會中止並回滾，沒有獲授權的可執行建置檔。
5. 使用本包完成 offline static checks **不等於** SQL 原生 PG17 解析或 RLS/RPC/API 功能 PASS。

## 下一個授權關口

在真的執行測試庫建表前，必須**另行明確授權**且完成對 SQL、Schema、owner、ACL、Data API exposed schemas、Auth、可執行回復方法的審核。正式 `main`、`beta`、真實 Supabase 均維持不變；K64-F4 NO-GO。
