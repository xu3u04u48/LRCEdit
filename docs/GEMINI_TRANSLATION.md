# Gemini 免費翻譯

狀態為 `IMPLEMENTED`。「AI翻譯」視窗的「本地翻譯」提供 Qwen3 4B／8B／14B、忠實翻譯和歌詞潤飾＋原文校對。「線上翻譯」使用 Gemini，在單次全曲請求中完成翻譯與逐行對齊。

## 使用與 Key 設定

1. 到 [Google AI Studio API Key](https://aistudio.google.com/apikey) 建立自己的專案及 API Key。請在 [專案頁面](https://aistudio.google.com/projects) 確認是未連結計費的 Free Tier 專案，不要按啟用計費或升級。
2. 若專案顯示 Verification needed，先依 [免費專案驗證](https://aistudio.google.com/docs/verification) 完成手機驗證。本工具會區分 `FREE_TIER_VERIFICATION_REQUIRED`，不引導改用付費方案。
3. 完整重開更新後的 LRCEdit，點「AI翻譯」→「線上翻譯」，在密碼欄位貼上自己的 API Key，按「儲存 Key」。依使用者要求存入此應用程式 renderer 的 localStorage，下次開啟自動讀取。這是未加密的本機儲存，適合自己的電腦，請勿在共用電腦保存。不要把值貼到歌詞、聊天、程式碼或命令歷史。
4. 可按「清除 Key」移除本地儲存。優先使用已儲存的 Key；沒有時仍支援主程序的 `GEMINI_API_KEY` 環境變數。尚未儲存的修改不會拿來翻譯；成功儲存後立即生效。若用環境變數，啟動程式須取得新環境。輸入欄位會遮蔽 Key，狀態／錯誤不顯示完整值；開啟視窗、儲存 Key 或切換分頁不會呼叫 Gemini API。
5. 預設目標為台灣繁體中文。確認 Key 來自未連結計費的 Free Tier 專案及文字傳送提示後，按「翻譯整首歌詞」。同一次請求送出所有有文字的歌詞，由 Gemini 直接回傳各行的譯文。標籤與空白段落不送出。
6. 完整結果通過 ID 和原行快照核對後，會顯示「翻譯預覽」。預覽移除沒有時間戳的空白行，保留有時間戳的空白段落。可按「套用雙語歌詞」或「覆蓋為譯文」更新編輯器。套用前會再次核對文件版本與原行內容。
7. 等待期間顯示狀態與耗時。失敗、取消、截斷或任一 ID 不符時，原有歌詞與譯文會保留。按「重新翻譯整首」才會送出新請求。
8. 套用後再用原有儲存／另存新檔。每次套用可用 Ctrl Z 復原、Ctrl Shift Z 重做，不自動儲存或覆寫來源檔。兩分頁共用目標語言與套用方式，切換時保留各自的模型設定與預覽。模型準備或翻譯中停用切換，關閉會先依目前分頁取消並清理作業。

重翻已經分欄的雙語歌詞時，Gemini 與 Qwen 都會使用原文，選擇「原文 (譯文)」並按「取代舊譯文」後更新同一行的譯文。若舊檔的行尾括號仍顯示在原文內，可在翻譯前勾選「將行尾括號內容視為舊譯文」，並在來源歌詞列表核對括號分離結果。

當目標語言是日文以外的語言，Gemini 若原樣回傳多個不同的日文句子，且占可比對句子至少一半，程式會攔下本輪結果並保留舊譯文。短句和專名仍可在預覽時核對。

## Gemini 翻譯提示詞

早期的 [四行跨行比較 · 獨立實驗](GEMINI_COMPARISON.md) 記錄了模型在同一組樣本的跨行表現。使用者曾提供一次 16 秒的真實結果，該次跨行語意驗收未通過。

獨立實驗的「指定第 3、4 行：完整中文片段」已有使用者提供的 7 秒結果，分配未拆開動詞與受詞。新增 **「自動分組＋完整中文片段」**：只給同四行原文，不提供指定分組或人工依存，先顯示模型分組與片段，確認後本機整段分回原行。新自動模式尚未真實驗收，正式翻譯不變，詳見四行比較文件。

後續自動片段的 7 秒真實結果仍把四行各自分組，跨行語法未通過核對。現新增 **「多候選分組＋語法核對」**：先比較全部 8 個連續分組的助詞依附與動作方向，確認後才產生完整中文片段，再確認後本機分配。評分與語法都是模型提出，新候選模式未取得真實結果，不宣稱已改善品質，也未切換正式翻譯流程。

線上分頁可展開「翻譯提示詞 · 可編輯」。預設採使用者先前確認的翻譯品質部分：台灣繁中、忠實完整但自然有情緒、先理解全曲與跨行脈絡、人物與動作方向、隱喻／文化／口語／歧義，以及不明人稱保持省略。保持逐行時間對應，不加入重排、拼音、背景查證、作品解析或聊天標題等不同功能。

本次翻譯直接使用目前文字框內容。按「儲存提示詞」會保存至 localStorage 的 `lrc-editor.gemini-translation-prompt`；按「還原預設規則」會恢復並儲存預設，下次自動載入。最多 20,000 字元；清空時仍保留程式固定的語言、全曲上下文及輸出契約。

提示詞會實際送入 Gemini 的 `systemInstruction`，不是只在介面顯示。固定 JSON／ID 契約優先於衝突的偏好，原始歌詞仍只作為資料。修改提示詞後需重新翻譯，既有預覽不會自動改寫。mock 僅驗證文字確實送入與資料安全，**不代表語意、人稱或文學品質已通過真實模型驗收**。

指定模型為 `gemini-3.5-flash-lite`，官方列有 Free Tier，但額度與專案資格由 Google 決定。[官方模型說明](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

程式不建立 billing account、不啟用付費服務，也不因免費額度耗盡而更換模型或供應商。REST 無法單憑 Key 強制 Free Tier；若使用者提供已連結計費專案的 Key，Google 仍可能按該專案計費，因此本工具不宣稱任何 Key 都保證零費用。[官方計費說明](https://aistudio.google.com/docs/billing)

免費方案送出的內容可能用於改善 Google 產品。只有明確開始翻譯才傳送所選原文；Qwen 入口繼續完全離線。[官方模型的資料使用說明](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite#pricing)

## 資料與回填

- 雙語套用會在 `id / raw / ending` 的行資料加入 `translation: { source, text, target }`。套用時移除無時間戳的空白行，保留其餘行的時間戳、精度、標籤與順序。
- 既有「精簡重複歌詞」會保留譯文不同的行；原文與有效譯文均相同才沿用原本合併行為，以免遺失已產生的譯文。不變更時間軸計算或對齊邏輯。
- 整首有文字的歌詞放在同一個 items 陣列，以穩定的數字 ID 和原文送出，時間軸、檔名和媒體留在本機。單行原文最多 2,000 個 UTF-16 code units，整次最多 200,000，單行譯文最多 4,000。程式依回傳 ID 對回原行，產生預覽前移除譯文標點。
- 依最新使用者要求，Key 可由線上分頁輸入並存在 localStorage（鍵名 `lrc-editor.gemini-api-key`）。開始翻譯時，已儲存的 Key 隨受信任 IPC 傳給主程序，再以 `x-goog-api-key` header 傳給固定 endpoint；未提供時沿用環境變數。主程序不另外持久化 Key，不寫入歌詞／editor JSON、提示詞、日誌、錯誤或安裝檔。HTTP 不跟隨轉址，不提供自訂供應商或付費 fallback。
- 使用 JSON MIME 與 `responseJsonSchema`。只有單一 candidate、`finishReason: STOP`、有效 JSON 及完全相同、無重複的 ID 集合可產生預覽；明確套用時依 id 而非回傳順序回填。空譯文、錯誤 Unicode、多行、時間標籤注入、截斷及封鎖均拒絕整次結果。[GenerateContent 參考](https://aistudio.google.com/api-reference/generate-content)
- 送出前核對原行快照，回傳後再次核對文件 revision、行 ID、位置、原始內容、換行及原譯文。編輯、刪行、改時間或切換文件時，不能把舊回應套到新內容。
- 儲存沿用原有 LRC 編碼及同一行「原文 (譯文)」格式。`data/audio-links/*.lrc.editor.json` 保存原文／譯文結構與音訊位置，開檔時優先還原與檔中文字完全吻合的紀錄。缺少紀錄的舊檔若有多行明顯的日文原文和中文括號譯文，可在開檔時回復分欄；其他行可選取後按「分離譯文」。雙擊雙語行會在時間軸顯示原文與譯文的獨立欄位，可分別修改。
- 設定檔最多 8 MiB。儲存設定失敗會回報警告並保留未儲存狀態，不宣稱完整儲存成功。原有 LRC 10 MiB 限制及編碼規則不變。
- 正式全曲流程只送一次 HTTP 請求，逾時上限為 60 秒。網路或服務失敗後需手動重新翻譯。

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
2. 另存一份超過 30 行且含有時間戳空白段落、無時間戳空白行及歌曲標籤的 LRC。在「AI翻譯 → 線上翻譯」按「翻譯整首歌詞」，核對預覽中只移除了無時間戳的空白行。關閉或放棄預覽後，編輯器仍保留原內容。
3. 翻譯中取消，確認原有譯文保留。按「重新翻譯整首」才會重新送出目前的整首歌詞。
4. 校對預覽後按「套用雙語歌詞」，檢查歌詞原文、有效譯文、原時間戳及有時間戳的空白段落，並能用復原回復整次操作。另存為 LRC 後，可重開檢查原文／譯文欄位與音訊位置。
5. 更換目標語言再翻譯，確認預覽使用新的語言。若翻譯後文件已變更，舊預覽應無法套用。
6. 切換回「本地翻譯」，確認 Qwen 設定與預覽保留，4B／8B／14B 和兩種流程皆在；分頁可用滑鼠或左右方向鍵、Home／End 切換，載入／翻譯中不允許切換。真實 Qwen 推論需另行人工執行，本次未執行。
7. 修改提示詞並儲存，重開線上分頁應保留；還原預設後再次重開應載入預設。以相同歌詞和原本提示詞比較實際譯文，檢查動作方向、人稱與跨行對應，不能用 mock 通過推定品質改善。

## 修改檔案

- `electron/gemini.cjs` 提供固定 REST、憑證讀取、全曲單次請求、驗證和取消。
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
