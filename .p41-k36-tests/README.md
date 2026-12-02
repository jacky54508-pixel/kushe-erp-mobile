# K36｜案場既有紀錄集中查閱候選

使用者於 K35 正式驗收結案後要求接續前次改善順序。本階段新增案場歷程，集中呈現已保存的施工、原請款、合併文件、議價／折讓、收款、支票及保留款請領條件；同步更新設定頁過時的臨時裝置說明。

## 原始資料與操作保護

- 正式基準為 `dbbca1022fa13261016cabd54a58a534d8901934`；`BASELINE.json` 凍結 270 個原始 Git blob。
- 案場歷程只讀取目前已載入的 snapshot，不建立、回填、改寫或刪除紀錄。
- 原有 Store、同步、權限、收付款、薪資抽成、發票及 PDF 程式全部保留；案場頁僅增加新頁籤及渲染入口，原六頁籤仍在。
- 設定頁只改說明文字，不更改裝置信任、安全模式或任何登入／儲存流程。
- 保留款條件確認不等同工程驗收；一般施工不推測為追加工程。
- 依來源 ID 判定案場歸屬，跨案場合併文件不將全額歸到單一案場；不合計不同種類事件為新的帳務餘額。
- 缺少日期或金額時清楚標示，不補成今天或零元；歧義與重複來源保留可讀提示。
- 新樣式只作用於螢幕；原列印模板未變更。

## 驗收

```bash
python .p41-k36-tests/source_guard.py
node .p41-k36-tests/model_test.cjs --output /tmp/k36-model/RESULT.json
python .p41-k36-tests/interface_acceptance.py --output /tmp/k36-interface
python .p41-k35-tests/interface_acceptance.py --output /tmp/k36-original-interface
python .p41-k34-tests/acceptance.py --output /tmp/k36-accounting
python .p41-k35-tests/legacy_regression.py
```

測試只使用隔離 localhost、全新瀏覽器與合成資料，外部請求阻擋。核對新歷程的來源歸屬、篩選、明細、原頁籤、返回與設定文案；操作前後核對 IndexedDB、鏡像與既有財務資料。原有全介面、財務及權限測試保留原檔。

## 候選與正式發布

候選分支 `codex/k36-project-history` 的 CI 只有 `contents: read`，不包含部署、正式資料服務憑證或資料庫操作。正式 main、beta、既有 Pages 流程均不修改。候選經驗收與畫面檢視後，正式發布須另依使用者授權處理。

本階段不新增工程驗收表單或附件上傳，不把既有請領條件當作正式驗收證明，也不新增共同收款分配或固定月結日期算法。
