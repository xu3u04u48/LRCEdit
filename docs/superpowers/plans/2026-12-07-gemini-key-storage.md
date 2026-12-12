# Gemini Key 瀏覽器本地儲存

依使用者明確要求，將 API Key 存入 LRC Editor renderer 的 localStorage；這項偏好取代前版只使用環境變數的限制。線上分頁提供密碼輸入、儲存、清除，下次開啟自動載入。未儲存的輸入不拿來翻譯，儲存變更後立即生效。

優先使用瀏覽器儲存的 Key；沒有時仍支援 GEMINI_API_KEY。只在翻譯 IPC 中將目前使用的 Key 傳入主程序，再以 header 呼叫既有固定 endpoint，不把 Key 放進提示詞、歌詞、編輯 JSON、日誌或錯誤。明示 localStorage 為本機未加密儲存。

沿用已授權的 Gemini mock 測試，先覆蓋儲存／重新讀取／清除、Key 優先序與錯誤不洩漏，再實作並建置。保留分頁、全曲單次翻譯、逐行核對及 Qwen，不啟動真 API、Preview 或子代理。

修改前備份：`.diagnostics/gemini-key-storage/`。真實瀏覽器持久化與 API 仍待人工驗證。
