# K51.10｜歷史介面診斷 9 項未通過的精準分類

基準正式 main：`53afe54dc22b7bfadf9124f18220bb9711704c28`（K50.2）。
執行證據：[GitHub Actions #47605787841](https://github.com/jacky54508-pixel/kushe-erp-mobile/actions/runs/47605787841)，候選 commit `001a2a973671166b9a469e76794484a62e8430e4`。

## 第一輪驗證結果
本輪使用原正式 DOM + 真 Chromium + 虛構 Store 及 localhost 限制，專用診斷 **28 checks PASS／0 FAIL**：
- 桌機 1440×900 與手機窄螢幕 320×640：分別開啟 **報價單**與**每日作業／抽成**空表單，直接按 Esc，四個情境的表單都正確關閉。
- 手機 320px 應收搜尋無結果：找到桌機表格中隱藏的 `td.billing-empty`，也找到可見的手機 `p.mobile-detail-item`；可見提示為「此篩選條件下沒有應收帳款。」。搜尋內容和輸入焦點持續保留。
- 未調用正式業務保存 API；隔離持久化前後比對與網路限制 PASS。

## 與 K51.9 舊探針失敗的關係
K51.9 361 PASS／9 FAIL，不可直接解讀為 9 個正式功能問題：
1. 舊探針執行額外 **Submit trial、Shift+Tab、Tab、手動重設焦點** 後才按 Esc，與 K51.10 的直接 Esc 不完全相同。應進一步比較事件順序、可見性與表單狀態；**已證明直接 Esc 可關，但尚未證明舊流程中的 Esc 失敗只是測試錯誤。**
2. 舊探針在 Esc 失敗後，以可能超出 viewport 的 close/cancel 按鈕直接呼叫 Playwright.click，兩種表單的桌機和 320px 手機均失敗。新診斷成功按 Esc，未驗證原失敗狀態下 close/cancel 的 click 可達性；**該部分尚待專項測試，不可宣告已修復**。
3. 應收提示採用手機版 `p.mobile-detail-item`，而舊探針只查 `[class*=empty],[role=status]`，漏掉真實可見的空結果文字。因此舊測試的「沒有提示」判斷為 **TEST-SELECTOR-OBSOLETE**。可見段落位於捲動內容中，並非任意時刻皆在視窗可見範圍；使用者可捲動檢視。

## 正式安全狀態
這次只新增 `.k51-10-tests/` 診斷與 `.github/workflows/k51-10-diagnostic.yml`；未更動正式 ERP JS/CSS/HTML、main、beta 或正式 Supabase，無真實資料讀寫。PR #136 保持 Draft，不合併、不發布。

## 下一個必要驗證
K51.11 若要精確解決剩餘關閉按鈕／Esc 疑點，應重播 K51.9 原始完整鍵盤順序並記錄在每一步的焦點、scrollTop、viewport、modal 幾何及關閉行為，再判定是否需要最小介面修正。
