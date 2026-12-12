# Gemini 免費翻譯

狀態：`IMPLEMENTED`。統一使用「AI翻譯」視窗，分頁名稱為「本地翻譯」「線上翻譯」；本地保留 Qwen3 4B／8B／14B、忠實翻譯及歌詞潤飾＋原文校對，線上為 Gemini 全曲單次翻譯。未新增套件、OpenAI 依賴、轉錄、FFmpeg、SRT 支援或時間軸對齊變更。

## 使用與 Key 設定

1. 到 [Google AI Studio API Key](https://aistudio.google.com/apikey) 建立自己的專案及 API Key。請在 [專案頁面](https://aistudio.google.com/projects) 確認是未連結計費的 Free Tier 專案，不要按啟用計費或升級。
2. 若專案顯示 Verification needed，先依 [免費專案驗證](https://aistudio.google.com/docs/verification) 完成手機驗證。本工具會區分 `FREE_TIER_VERIFICATION_REQUIRED`，不引導改用付費方案。
3. 完整重開更新後的 LRCEdit，點「AI翻譯」→「線上翻譯」，在密碼欄位貼上自己的 API Key，按「儲存 Key」。依使用者要求存入此應用程式 renderer 的 localStorage，下次開啟自動讀取。這是未加密的本機儲存，適合自己的電腦，請勿在共用電腦保存。不要把值貼到歌詞、聊天、程式碼或命令歷史。
4. 可按「清除 Key」移除本地儲存。優先使用已儲存的 Key；沒有時仍支援主程序的 `GEMINI_API_KEY` 環境變數。尚未儲存的修改不會拿來翻譯；成功儲存後立即生效。若用環境變數，啟動程式須取得新環境。輸入欄位會遮蔽 Key，狀態／錯誤不顯示完整值；開啟視窗、儲存 Key 或切換分頁不會呼叫 Gemini API。
5. 預設目標為台灣繁體中文。確認 Key 來自未連結計費的 Free Tier 專案及文字傳送提示後，按「整首一次翻譯」，不需要逐行勾選。也可勾選所需行並按「翻譯選取」，整份選取內容仍只送一次。標籤與空白段落不送出，也不會造成拆批。
6. 等完整結果通過 ID／快照核對後，先顯示「翻譯預覽」，此時文件、原有譯文與未儲存狀態都不因產生預覽而改變。校對預覽後按「套用雙語歌詞」才更新，並關閉視窗；「放棄預覽」或直接關閉不寫入。套用前會再次核對文件 revision 與原行快照，文件已變更就拒絕舊結果。
7. 等待期間顯示狀態與耗時，不虛構逐行百分比。失敗、取消、截斷或任一 ID 不符時，不產生可套用結果，原有譯文保留。「重試這次翻譯」沿用上次範圍，整份重送，不包含新勾選行；暫時性 HTTP 錯誤也只有限次重試同一份內容，不拆批。「翻譯尚未完成行」是目前目標語言下所有未完成行的新作業；已關閉作業的重試計畫與未套用預覽不另存檔。
8. 套用後再用原有儲存／另存新檔。每次套用可用 Ctrl Z 復原、Ctrl Shift Z 重做，不自動儲存或覆寫來源檔。兩分頁切換保留各自設定與預覽；模型準備或翻譯中停用切換，關閉會先依目前分頁取消並清理作業。

## Gemini 翻譯提示詞

線上分頁另有 [四行跨行比較 · 獨立實驗](GEMINI_COMPARISON.md)，只產生比較報告，不套用至歌詞。使用者已提供一次 16 秒的真實結果，但該次跨行語意驗收未通過；正式翻譯未切換至實驗流程。

獨立實驗的「指定第 3、4 行：完整中文片段」已有使用者提供的 7 秒結果，分配未拆開動詞與受詞。新增 **「自動分組＋完整中文片段」**：只給同四行原文，不提供指定分組或人工依存，先顯示模型分組與片段，確認後本機整段分回原行。新自動模式尚未真實驗收，正式翻譯不變，詳見四行比較文件。

後續自動片段的 7 秒真實結果仍把四行各自分組，跨行語法未通過核對。現新增 **「多候選分組＋語法核對」**：先比較全部 8 個連續分組的助詞依附與動作方向，確認後才產生完整中文片段，再確認後本機分配。評分與語法都是模型提出，新候選模式未取得真實結果，不宣稱已改善品質，也未切換正式翻譯流程。

線上分頁可展開「翻譯提示詞 · 可編輯」。預設採使用者先前確認的翻譯品質部分：台灣繁中、忠實完整但自然有情緒、先理解全曲與跨行脈絡、人物與動作方向、隱喻／文化／口語／歧義，以及不明人稱保持省略。保持逐行時間對應，不加入重排、拼音、背景查證、作品解析或聊天標題等不同功能。

本次翻譯直接使用目前文字框內容。按「儲存提示詞」會保存至 localStorage 的 `lrc-editor.gemini-translation-prompt`；按「還原預設規則」會恢復並儲存預設，下次自動載入。最多 20,000 字元；清空時仍保留程式固定的語言、全曲上下文及輸出契約。

提示詞會實際送入 Gemini 的 `systemInstruction`，不是只在介面顯示。固定 JSON／ID 契約優先於衝突的偏好，原始歌詞仍只作為資料。修改提示詞後需重新翻譯，既有預覽不會自動改寫。mock 僅驗證文字確實送入與資料安全，**不代表語意、人稱或文學品質已通過真實模型驗收**。

指定模型為 `gemini-3.5-flash-lite`，官方列有 Free Tier，但額度與專案資格由 Google 決定。[官方模型說明](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

程式不建立 billing account、不啟用付費服務，也不因免費額度耗盡而更換模型或供應商。REST 無法單憑 Key 強制 Free Tier；若使用者提供已連結計費專案的 Key，Google 仍可能按該專案計費，因此本工具不宣稱任何 Key 都保證零費用。[官方計費說明](https://aistudio.google.com/docs/billing)

免費方案送出的內容可能用於改善 Google 產品。只有明確開始翻譯才傳送所選原文；Qwen 入口繼續完全離線。[官方模型的資料使用說明](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite#pricing)

## 資料與回填

- 原本行資料只有 `id / raw / ending`；新增可選 `translation: { source, text, target }`，不更改 `raw`。原始文字、同列多時間軸、精度、換行、標籤、順序與列數保持原樣；本專案是 LRC，沒有字幕結束時間欄位。
- 既有「精簡重複歌詞」會保留譯文不同的行；原文與有效譯文均相同才沿用原本合併行為，以免遺失已產生的譯文。不變更時間軸計算或對齊邏輯。
- 所有選定歌詞放在同一個 items 陣列，不設 30 行拆批，也不因空白、標籤或未選取行而切成其他請求。不把未選取行當作上下文上傳。單行原文最多 2,000 個 UTF-16 code units、整次最多 200,000，單行譯文最多 4,000；超限明確拒絕，絕不自動拆批。輸出上限 65,536 tokens，截斷時不部分套用。只送穩定 numeric id 及原文 text，不送時間軸、檔名或媒體。
- 依最新使用者要求，Key 可由線上分頁輸入並存在 localStorage（鍵名 `lrc-editor.gemini-api-key`）。開始翻譯時，已儲存的 Key 隨受信任 IPC 傳給主程序，再以 `x-goog-api-key` header 傳給固定 endpoint；未提供時沿用環境變數。主程序不另外持久化 Key，不寫入歌詞／editor JSON、提示詞、日誌、錯誤或安裝檔。HTTP 不跟隨轉址，不提供自訂供應商或付費 fallback。
- 使用 JSON MIME 與 `responseJsonSchema`。只有單一 candidate、`finishReason: STOP`、有效 JSON 及完全相同、無重複的 ID 集合可產生預覽；明確套用時依 id 而非回傳順序回填。空譯文、錯誤 Unicode、多行、時間標籤注入、截斷及封鎖均拒絕整次結果。[GenerateContent 參考](https://aistudio.google.com/api-reference/generate-content)
- 送出前核對原行快照，回傳後再次核對文件 revision、行 ID、位置、原始內容、換行及原譯文。編輯、刪行、改時間或切換文件時，不能把舊回應套到新內容。
- 儲存沿用原有 LRC 編碼與同一行「原文 (譯文)」表示法，不增加歌詞列。軟體 `data/audio-links/*.lrc.editor.json` 保存原文／譯文結構與既有音訊位置；重開時只在匯出文字完全吻合時還原。若設定損毀、遺失或 LRC 被外部修改，不用舊設定覆寫文字；LRC 中的雙語文字仍可獨立使用。編輯原文後舊譯文會失效，需重新翻譯。
- 設定檔最多 8 MiB。儲存設定失敗會回報警告並保留未儲存狀態，不宣稱完整儲存成功。原有 LRC 10 MiB 限制及編碼規則不變。
- 單次 HTTP 60 秒逾時，最多三次嘗試。只對暫時性網路、逾時、408、5xx 或短期限流有限退避；每日／零額度及長期限流直接停止，持續限流也停止。Key、權限、免費驗證、額度、封鎖及 JSON 問題各有固定錯誤訊息，不暴露 API 原始錯誤或 Key。[退避建議](https://aistudio.google.com/docs/troubleshooting#retry-strategy)

## 驗證記錄

`TEST_PASS` 僅適用以下 mock／資料測試，不代表真實 API、翻譯品質或桌面操作通過。

- 歷史記錄（片段改版前）：`npm run test:gemini` 使用 Node 內建 test runner、Node 原生 type stripping 及假的 HTTP Response；當時 39 個測試通過，無真 Key、無網路翻譯請求。本次片段改版依限制未新增、修改或執行測試，舊指定模式 mock 仍是舊回應契約，不能視為本版通過證據。
- 涵蓋超過 30 行／跨空白／不連續選取仍單次請求、過長直接拒絕而不拆批、日文→繁體中文回填、亂序、缺漏／重複／未知 ID、空譯文、多行、時間軸注入、不完整 Unicode、錯誤 JSON／candidate、安全封鎖、輸出截斷、Key／權限／驗證／額度、網路／5xx／429 退避、逾時、整次取消零回填、整次失敗後整份重試、舊文件拒絕回填、不同譯文不被精簡合併，以及 UTF-8／UTF-16 匯出與 metadata 還原後原文／時間精度／行序／數量相同。
- 靜態檢查：Node CJS 語法與 `npm run build`（TypeScript＋Vite）。
- 新增 Key 儲存／重讀／清除與格式拒絕的 storage 替身測試，以及瀏覽器 Key 優先序、header 傳遞及狀態／錯誤不洩漏 Key 的 HTTP mock 測試。
- 預覽測試確認產生結果不提交文件、明確套用才更新譯文、套用前過期檢查，以及取消／錯誤不產生結果；提示詞測試確認預設／保存／還原、長度限制與真實 request body 的 systemInstruction 傳遞。
- 代理未使用真 Key 或自行呼叫 Gemini API。使用者已自行執行四行比較並提供一輪真實結果，詳見上述獨立實驗記錄；正式全曲翻譯品質仍未驗收。代理未啟動應用程式、Preview、瀏覽器自動化或子代理；未實測真實 localStorage 跨重啟持久化、Free Tier 額度、Google 驗證流程、桌面取消／復原／存檔及畫面縮放。

## 人工驗收（MANUAL_TEST_REQUIRED）

1. 使用上述未連結計費的 Free Tier 專案，完整重開程式，在線上分頁貼上 Key 並按「儲存 Key」。關閉／重開分頁與程式，應自動載入已遮蔽的 Key；按「清除 Key」後重開應不再載入。若有環境變數則會明示使用備援；兩者皆無時不能開始翻譯。若需要驗證，先完成驗證而不是升級。
2. 另存一份超過 30 行且含空白段落及歌曲標籤的 LRC，記錄原文字、順序、各列全部時間軸、精度、行數及未儲存狀態。開啟「AI翻譯」→「線上翻譯」，展開提示詞並檢查預設規則，再按「整首一次翻譯」。完成後應顯示預覽且尚未修改文件；關閉或放棄預覽，原文與譯文都不變。
3. 翻譯中取消，確認整次不寫入且原有譯文保留；按「重試這次翻譯」，確認沿用上次整份範圍。mock 已驗證失敗零回填，真實環境不需刻意耗盡免費額度。
4. 再次翻譯，校對預覽後按「套用雙語歌詞」。此時才應更新文件並可復原／重做，原文與時間軸不變。選 3～5 句重翻及套用，確認只更新選取行。儲存至新的 LRC，檢查原文後括號譯文，標籤、空白段落、時間軸及行數一致；重開同檔應恢復原文／譯文欄位與音訊位置。
5. 更換目標語言及選取範圍重翻，確認只改範圍內譯文。移除副本設定檔或在外部改動副本 LRC，確認不套入不匹配的 metadata。
6. 切換回「本地翻譯」，確認 Qwen 設定與預覽保留，4B／8B／14B 和兩種流程皆在；分頁可用滑鼠或左右方向鍵、Home／End 切換，載入／翻譯中不允許切換。真實 Qwen 推論需另行人工執行，本次未執行。
7. 修改提示詞並儲存，重開線上分頁應保留；還原預設後再次重開應載入預設。以相同歌詞和原本提示詞比較實際譯文，檢查動作方向、人稱與跨行對應，不能用 mock 通過推定品質改善。

## 修改檔案

- `electron/gemini.cjs`：固定 REST、憑證讀取、驗證、取消、有限重試與安全錯誤。
- `electron/main.cjs`、`electron/preload.cjs`、`src/desktop.d.ts`：受信任 IPC、狀態、固定官方說明連結及譯文儲存介面。
- `src/lib/gemini.ts`、`src/lib/lrc.ts`：譯文欄位、全曲單次規劃、快照、完整結果一次提交、匯出與匹配還原。
- `src/lib/gemini-key.ts`：localStorage Key 讀取、儲存、清除及格式核對。
- `src/lib/gemini-prompt.ts`：先前翻譯規則的可適用預設、提示詞讀取／儲存與限制；`src/lib/gemini.ts` 另提供只產生預覽、套用時再次核對的介面。
- `src/hooks/useDocument.ts`：譯文的 dirty／復原紀錄與同步 revision。
- `src/components/TranslationWorkspace.tsx`、`src/components/TranslationFrame.tsx`、`src/components/TranslationDialog.tsx`、`src/components/GeminiDialog.tsx`、`src/App.tsx`、`src/styles.css`：統一入口與兩分頁、原有 Qwen 表單、線上單次翻譯、取消及狀態保存。`src/components/LyricsTable.tsx` 繼續顯示獨立譯文。
- `electron/session.cjs`：沿用原設定位置，保存譯文結構。
- `tests/gemini.test.mjs`、`package.json`、`tsconfig.json`：無新增套件的 mock 測試及 TS 測試載入。
- 本文件、`docs/AI_TRANSLATION.md`、`docs/superpowers/plans/2026-12-07-gemini-translation.md`：使用說明、範圍、驗收及限制。

初次整合備份位於 `.diagnostics/gemini-integration/`；本次全曲與分頁修改前備份位於 `.diagnostics/gemini-whole-song-tabs/`，計畫見 [全曲與分頁](superpowers/plans/2026-12-07-gemini-whole-song-tabs.md)。Qwen 的 `electron/translation*.cjs`、模型、提示詞與兩種流程均不變，Qwen 視窗只改共用外層包裝。

Key 改用瀏覽器本地儲存前的備份：`.diagnostics/gemini-key-storage/`；見 [Key 儲存計畫](superpowers/plans/2026-12-07-gemini-key-storage.md)。

本次預覽與提示詞修改前備份：`.diagnostics/gemini-preview-prompt/`；見 [預覽與提示詞計畫](superpowers/plans/2026-12-07-gemini-preview-prompt.md)。
