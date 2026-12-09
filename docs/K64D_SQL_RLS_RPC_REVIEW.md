# K64-D｜Sidecar PostgreSQL / Supabase RLS 與 RPC 審查草案

**此文件的 SQL 只供審閱，不可執行、不可當作 migration。** 沒有核可的全新測試資料庫，禁止對現有 `kushe-erp-cloud` 或已停用的 `kushe-auth-lab` 施行任何 DDL／DML。

## 1. 僅供討論的 SQL 形狀

下面是 SQL **設計草圖**，沒有完整可用的身分驗證 RPC、授權角色與一致性備份能力，因此不能直接部署。

```sql
-- DESIGN ONLY: DO NOT EXECUTE
-- A new, separately authorized TEST project and its checked identity policy
-- are prerequisites; nothing in this file is applied automatically.
CREATE SCHEMA k64_private;
REVOKE ALL ON SCHEMA k64_private FROM PUBLIC, anon, authenticated;

CREATE TABLE k64_private.contact_heads (
  owner_user_id uuid PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE k64_private.contact_events (
  owner_user_id uuid NOT NULL REFERENCES k64_private.contact_heads(owner_user_id),
  event_id uuid NOT NULL,
  server_sequence bigint NOT NULL CHECK (server_sequence > 0),
  receivable_id text NOT NULL,
  billing_id text NOT NULL,
  customer_id text NOT NULL,
  project_id text NOT NULL,
  source_no text NOT NULL,
  occurred_at timestamptz NOT NULL,
  created_at_server timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  channel text NOT NULL,
  outcome text NOT NULL,
  contact_person text NOT NULL,
  memo text NOT NULL DEFAULT '',
  promise_date date,
  next_follow_up_date date,
  payload_hash text NOT NULL,
  PRIMARY KEY (owner_user_id, event_id),
  UNIQUE (owner_user_id, server_sequence)
);
CREATE INDEX contact_events_owner_seq_idx
  ON k64_private.contact_events(owner_user_id, server_sequence DESC);
ALTER TABLE k64_private.contact_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.contact_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON k64_private.contact_heads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON k64_private.contact_events FROM PUBLIC, anon, authenticated;
-- No direct client INSERT/UPDATE/DELETE GRANT.
-- An owner-scoped, reviewed SELECT or narrow read RPC is still required.
```

不可直接採取「讓 authenticated 全表 INSERT，再靠 RLS」的做法，因為需要集中核對 event_id 冪等、ERP 原單五重 ID、append-only server sequence、owner revision CAS 與建立者時間。必要時採用最小權限的 SECURITY DEFINER RPC，但須明確審查執行者身分、`REVOKE EXECUTE FROM PUBLIC`、`search_path`、RLS/privileged role 範圍及所有異常路徑，不能僅依 `TO authenticated` 判斷權限足夠。

## 2. 僅供討論的伺服器交易流程（非 SQL 函式實作）

```text
require_verified_session()
  → actor_id := trusted auth.uid()
  → authorize account owner and explicit writer role from server-controlled grants
  → confirm device/session policy (not from user_metadata)
  → validate expected_revision, event_id and strict contact payload
  → SELECT contact_heads WHERE owner_user_id = owner FOR UPDATE
  → if existing (owner,event_id):
       same original source + same canonical request hash? return existing event
       different bytes or different original? reject as idempotency violation
  → verify current revision == expected_revision, otherwise CAS_CONFLICT
  → verify exactly one original AR + billing tied to same owner in erp_states.data;
    source_no, customer_id and project_id must match; ambiguous source => reject
  → server computes created_by, created_at_server, sequence := revision + 1
  → INSERT one contact_event (never UPDATE old events)
  → UPDATE contact_heads revision := sequence
  → COMMIT one transaction or rollback entirely
```

**重要問題待審：** 目前正式 ERP 的資料所有權與登入者/員工權限是否真的一人一帳號？若多人同一公司共同操作，owner/account/team 的正式授權主檔尚待釐清。不得自行套用「登入者即所有者」政策造成無法共用或跨人看到不該看的資料。

## 3. 待做的真正 PostgreSQL 測試

- 真實 SQL RLS 行為與 `SET ROLE authenticated`（模擬 auth.uid() 必須與實際 Supabase Auth 分開標註），以及 anon、其他 owner、viewer/editor、撤銷角色、裝置變更。
- 同時兩個 DB session 對同一 owner revision 執行 append：僅一方成功；另一方 CAS 衝突，既有事件不能遺失。
- event_id 高熵、相同 payload 重送/不同 payload 拒絕；created_by 和 created_at 只相信 DB 層。
- 證明直接 UPDATE/DELETE 被拒絕、沒有透過任意 `SECURITY DEFINER` 逃逸權限。
- 核對曾折讓/合併/撤銷的來源仍能對到原 ID，不能把承諾付款日回寫原請款。
- 從原 ERP 安全備份＋sidecar 完整事件流做**真正可還原**的配對驗證與故障注入；兩份資料不具備原子快照時不能宣稱完整安全恢復。
- 執行 Supabase security advisors，人工檢查授權、RLS、search_path、API exposed schema、PUBLIC grant 與版本更新。

**完成以上測試也不代表可發布**，必須由使用者對「僅隔離測試專案的建立／啟用」和往後「正式資料表與真實寫入」分別給明確授權。
