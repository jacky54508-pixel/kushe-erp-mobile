# K52｜報價與每日作業表單關閉測試的動畫完成門禁

## 基準與版本
- 正式 K50.2 main：`53afe54dc22b7bfadf9124f18220bb9711704c28`
- K52 僅獨立候選 `codex/k52-dialog-close-candidate`；不得合併 main、修改 beta、部署正式站或操作正式資料。

## 觀察與修正
- K51.10 在直接按 Esc 後等待 180ms，四個情境可關閉。
- K51.11 重播完整 Tab 與 Shift+Tab 操作順序，但使用兩次 `requestAnimationFrame` 後立即判定 `is_visible()`；四個情境都報「未關閉」，並於關閉動畫期間再次嘗試點擊 `[data-cancel]` 造成「元素在 viewport 外／已脫離 DOM」。
- 正式 `assets/js/quotations.js` `closeLayer()` 使用 `setTimeout(..., 120)`，`assets/js/commissions.js` `closeDrawer()` 使用 `setTimeout(..., 180)`。兩次 RAF 的時間不保證超過 120 或 180ms。
- K52 候選曾測試在 `form-dialog-guard-k44.js` 更早攔截 Esc，但沒有解決舊測試的即時判定，**已完整還原**。使用 compare/main 對照，最終 PR 中無任何 ERP JS、CSS、HTML 的差異。
- 現行 K52 隔離測試只將原始操作流程的關閉觀測改為 **`wait_for(state='hidden', timeout=1500)`**，其餘資料持久化、不對外網路與合成來源驗證保留。

## 驗收標準
1. 兩種表單 × 桌機/320px 手機，共四個完整鍵盤操作情境，Esc 後都在合理完成時間內變為 hidden。
2. 原資料及所有本機保存層對比不變，沒有真實服務或正式資料。
3. CI PASS 且 PR diff 僅測試與 workflow，才可將 K51.11 的失敗分類為測試時序造成；其他正式 UI 易用性與雙裝置並發仍獨立審查。

## 發布決策
如果正式原碼下上述 K52 測試 PASS，**不需要發布 K52 功能版本**。保留測試報告並關閉本項假陽性，避免修改已穩定的帳務系統。PR 保持 Draft 作為證據。
