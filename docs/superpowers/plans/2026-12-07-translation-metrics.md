# 14B 本機效能資訊

狀態：IMPLEMENTED；僅靜態檢閱，尚待實際翻譯確認讀值與生命週期。

使用者指定：顯示 14B 的生成速度、GPU 使用率及顯存用量，保留 4B／8B／14B 與兩種流程，不改提示詞，完全離線；不新增或執行測試、Preview 或子代理。

實作：

1. 14B 啟用 llama.cpp b7336 原生串流 `timings_per_token`，讀取實際 `predicted_n`、`predicted_ms` 與 `predicted_per_second`。既有每秒心跳傳送本次生成速度、累計 token 與按生成時間加權的作業平均；不以字元數估算，不將載入或提示詞處理列入生成速度。
2. GPU 模式從 Windows 系統位置尋找 `nvidia-smi.exe`，每次查詢結束後隔 2 秒再讀取全卡使用率及 used／total MiB。查詢隱藏視窗、不使用 shell、有逾時與輸出上限，無重疊查詢；取消或結束會停止並回收查詢程序。失敗不影響翻譯，不以 0 假裝取得資料。
3. 在既有進度區呈現 14B 效能、讀值時間與過期提示。完成／失敗／取消後保留已取得統計。CPU 模式明示未使用 GPU 推論。多張顯卡逐一顯示，並說明整張顯卡包含其他程式用量。
4. 不變更 prompts、schema、取樣、批次、模型運算分配、翻譯步驟、歌詞或時間軸；4B／8B 不啟用新增採樣。

修改前六個既有檔案備份位於 `.diagnostics/translation-metrics/`。新增正式模組 `electron/translation-metrics.cjs`，沿用既有 IPC，無新增套件或下載。

靜態依據：[b7336 server README](https://github.com/ggml-org/llama.cpp/blob/b7336/tools/server/README.md)、同版本 `server-task.cpp` 與 `server-context.cpp` 的串流 timing 欄位與速度計算。GPU 為 nvidia-smi 標準 query-gpu 欄位。

驗證範圍：Node 語法、TypeScript／Vite 建置、人工差異核對；不啟動引擎、程式或模型，不執行測試或 Preview。實際 token/s、GPU／顯存讀值、取消及完成回收仍為 MANUAL_TEST_REQUIRED，不能據此宣稱已加速。
