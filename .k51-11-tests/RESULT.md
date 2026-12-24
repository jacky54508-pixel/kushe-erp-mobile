# K51.11｜原始鍵盤操作重播結果（2026-12-06）

## 確認版本與安全界線
正式 K50.2 main `53afe54dc22b7bfadf9124f18220bb9711704c28`；隔離測試分支只新增 K51 稽核檔案，正式 JS、CSS、HTML、main、beta、Supabase 及真實資料不動。

## 兩個相互對照的證據
- K51.10 [run 47605787841](https://github.com/jacky54508-pixel/kushe-erp-mobile/actions/runs/47605787841)：開啟空白報價與每日施工表單，**直接按 Esc，桌機及 320px 手機 4/4 均可關閉**。
- K51.11 [run 47606194346](https://github.com/jacky54508-pixel/kushe-erp-mobile/actions/runs/47606194346)：重播 K51.9 的原始順序：開表單→Submit trial（無送出）→將焦點移到首項後 Shift+Tab→末項後 Tab→再移到首項→Esc。**四個情境 Esc 均未關閉**。
- 隨後原表單內的 `[data-cancel]`「取消」按鈕雖被 Playwright 判定 visible，但在桌機和 320px 手機，`scroll_into_view_if_needed` 與 `click(trial=True)` 仍因視窗外、位置不穩定或元素重建而逾時：四個情境均重現。
- K51.11 診斷框架 28 checks PASS / 0 FAIL 僅表示診斷完成、儲存前後不變、無外部網路。**不表示 UI 的 Esc 與取消按鈕行為 PASS。**
- K51.10/K51.11 手機應收無結果提示是可見 `p.mobile-detail-item`，舊測試漏找；此項可歸類 `TEST-SELECTOR-OBSOLETE`。

## 結論
**已可重現**：原完整鍵盤／焦點操作後，報價單與每日作業空表單的 Esc 不關閉，以及試點取消按鈕不易點擊，於桌機/320px 手機均成立；仍待確定根因是焦點鎖、視窗捲動、渲染重建或測試刻意 focus 的特殊路徑，不能直接宣稱所有正常操作都出錯。

## 後續修正候選原則
K52 若要改善，僅能從最新 main 建立另一獨立候選分支；先確定根因及最小修復範圍，再以真 Chromium/桌機/手機測試原完整順序和直接 Esc、取消、儲存、取消不寫帳、PDF/薪資/發票/銀行回歸。main、beta、正式 Supabase 與所有真實資料仍不得修改；未獲明確授權不得合併或發布。
