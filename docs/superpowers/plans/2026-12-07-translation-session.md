# 翻譯作業共用模型 Implementation Plan

> 由目前代理依 executing-plans 連續實作。使用者明確禁止測試、Preview 與子代理，技能內相關步驟不適用；只做靜態檢閱、語法／型別／建置檢查。

**Goal:** 一個翻譯作業只載入一次 Qwen，批次與三階段共用同一模型程序。

**Architecture:** 沿用已安裝的 llama.cpp b7336，從 CLI 改為每個作業啟動一個受隨機金鑰保護、只綁定 127.0.0.1 的 llama-server。以原生 HTTP completion 傳入原本 ChatML 提示詞與 JSON schema，不使用 chat endpoint、不加入歷史、不變更取樣參數。作業結束、取消或失敗均停止程序，退出應用程式也會中止引擎。

**Tech Stack:** Electron、Node 內建 child_process/http/net/timers，無新增相依套件。

## 使用者確認的範圍

- 保留 Qwen3 4B／8B／14B、忠實翻譯、歌詞潤飾＋原文校對。
- 不改提示詞、schema、來源行核對、取樣值、context、GPU 層數或歌詞與時間軸。
- 完全離線推論，不下載／執行模型、不啟動 Preview、不新增／執行測試、不使用子代理。
- 現有逐秒狀態與耗時顯示繼續使用。

## Tasks

- [x] 新增 electron/translation-session.cjs：單程序啟停、隨機本機 port／金鑰、啟動就緒確認、受限本機 HTTP／SSE、輸出大小及截斷檢查、取消與退出清理。
- [x] 修改 electron/translation.cjs：辨識既有 CPU／GPU 安裝內的 server、每作業只啟動一次、各 generate 共用 session、finally 停止；安裝 manifest 相容舊 CLI 路徑。
- [x] 更新進度型別與前端的模型載入階段及能力檢查，維持既有兩種流程。
- [x] 更新 docs/AI_TRANSLATION.md，靜態核對提示詞／schema／取樣設定與修改前備份一致；執行語法與建置檢查，記錄未驗證項目。

## 檢閱重點

- 檔案缺少 server 或 DLL 時明確回報，不靜默退回逐次重載。
- 引擎尚未就緒、port 被占用、啟動失敗、串流中斷及 grammar／CUDA 錯誤不得套用部分歌詞。
- 初始化中、生成中、批次間、關閉對話框及退出軟體時，都能停止唯一的程序。
- 不讓舊批次內容自動成為下一批的歷史，固定 seed 與取樣值；每次 complete 指定 cache_prompt=false。
- 本機請求不經 HTTP proxy、不跟隨重導、不接受使用者指定目的地，只使用程式產生的 loopback port；金鑰不放在命令列或進度訊息中。
- 串流逐 UTF-8 字元解碼，要求完整停止標記並拒絕被截斷或不合法的結果；仍由既有來源 ID／原文檢查決定是否可套用。

## 依據

以 llama.cpp b7336 的 tools/server/README.md 確認 --offline、--no-webui、--no-slots、--api-key-file、單一 slot、/health、/v1/models、/completion、json_schema、stream、stop_type 與 cache_prompt。讀取說明屬靜態查閱，不啟動任何引擎。

Ruling: 額外保留 b7336 CLI 的 -f 尾端換行與字串跳脫處理 — 官方 common/arg.cpp 與 common/common.cpp 顯示舊 CLI 會在讀檔後移除最後一個 LF，再處理跳脫字元；原生 completion 不會自動套用此步驟。傳輸層模擬相同行為，原有提示詞組裝及三階段指令字串不變。跳脫後無法以 UTF-8 傳輸的內容明確拒絕，不靜默取代字元。

## 驗證限制

實際 33 行耗時、模型每作業載入次數、CPU／CUDA 推論、取消與程序回收仍需使用者另行人工確認。本次不宣稱速度提升比例或品質改善，不將建置結果當成功能測試通過。

## 已取得的證據

- `node --check electron/translation.cjs`、`node --check electron/translation-session.cjs` 無語法錯誤。
- `npm run build` 通過 TypeScript 型別檢查與 Vite 正式建置；沒有啟動 Electron、引擎或 Preview。
- 與 `.diagnostics/translation-session/translation.before.cjs` 靜態比對：模型／流程定義、提示詞組裝、來源行驗證均一致；從輸出 contract 到整個批次三階段邏輯，只移除 generate 不再需要的 command 參數，其餘字串與 schema 相同。
- 新流程不在 generate 中 spawn 模型；唯一 startSession 位於整個翻譯作業開始，finally 會等待 close。此為程式碼檢閱，並非實際程序次數測試。
- 狀態為 IMPLEMENTED 與 MANUAL_TEST_REQUIRED，尚未通過使用者驗收。
