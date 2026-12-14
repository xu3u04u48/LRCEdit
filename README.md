<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/branding/lrcraft-dark.svg">
    <img src="public/branding/lrcraft.svg" alt="LRCraft" width="320">
  </picture>
</p>

# LRCraft

**智慧歌詞編輯器**

精準對軸，打造每一句歌詞。

整合歌詞編輯、音訊同步、AI 智慧對軸、AI 翻譯及雙語校對的 Windows 桌面應用程式。

LRCraft 是一款專為 LRC 歌詞製作與編輯設計的 Windows 桌面應用程式，整合音訊播放、時間戳編輯、AI 智慧對軸、歌詞翻譯及雙語歌詞校對功能。

使用者可以透過直覺的編輯介面，精準調整歌詞與音樂之間的時間關係，並利用本地或線上 AI 模型輔助完成歌詞對軸與翻譯。

LRCraft 致力於提供高效率、精準且流暢的歌詞製作體驗，讓歌詞編輯、同步、翻譯與校對能夠在同一個工作環境中完成。

**Intelligent Lyrics Editor** · Craft Your Lyrics.

LRCraft is an intelligent lyrics editor for Windows, featuring precise timestamp editing, audio synchronization, AI-powered lyrics alignment, translation, and bilingual lyrics editing.

[下載 LRCraft](https://github.com/xu3u04u48/LRCEdit/releases/latest) · [版本說明](https://github.com/xu3u04u48/LRCEdit/releases) · [品牌素材](docs/branding.md)

## 下載與更新

支援 Windows 10／11 x64。首個 LRCraft 版本沿用 `LRCEdit.Setup.<版本>.exe` 檔名，讓 LRCEdit 的既有更新器能辨識安裝檔。執行後會安裝 LRCraft。

LRCraft 原名 LRCEdit。v0.1.14 重發版的更新器優先查詢 `xu3u04u48/LRCraft`，新網址尚無正式版時會查詢 `xu3u04u48/LRCEdit`。GitHub 倉庫改名前後均可檢查更新，升級沿用原有安裝識別、草稿與設定路徑。

已安裝首次發布的 v0.1.14 時，請手動下載並安裝重發版。同一版號的安裝檔無法透過內建更新互相替換。

安裝版啟動時會檢查更新，也能從「工具 → 檢查更新」手動查詢。發現新版時會顯示版本說明。下載並驗證完成後，按「關閉並安裝」才會開始更新。

## 快速開始

1. 按「開啟歌詞」載入 `.lrc` 或 `.txt`，也可以用「貼上歌詞」建立新檔。
2. 開啟本機音訊，或從檔案總管拖入音訊檔。播放器會顯示可讀取的歌曲資訊和封面。
3. 播放音訊，在每句開始時按 `S` 或 `↓` 標記時間。也可以用「AI智慧對軸」分析既有歌詞與音訊，再預覽結果。
4. 點時間戳可直接修改或以 0.01 秒微調，點行尾的播放鍵可從該句試聽。完成後按「儲存」或「另存新檔」。

### 循環試聽

選取有時間戳的歌詞，按「循環本句」反覆播放。要循環一整段，先選起點並按「設定循環段落」，再選終點按「循環至此行」。選定終點前，往上或往下選另一行即可「改設起點」，按 `Esc` 可取消選取。

選取至少兩行有時間戳的歌詞後，可直接按「設定循環段落」，從第一個有時間戳的選取行循環到最後一個有時間戳的選取行播完。中間未選取的行也在同一段循環內。

循環會播到終點行之後的下一個較晚時間戳。若沒有下一個時間戳，則播到音訊結尾。按「結束循環」會暫停在目前位置。

### AI 智慧對軸

使用本機 Whisper 模型比對音訊和已載入的歌詞，為匹配到的行更新時間戳。確認預覽後才套用，原文、行序及中繼標籤會保留。可選 CPU 或 NVIDIA GPU，缺少模型、引擎或 FFmpeg 時可在對軸視窗下載。 [設定與對軸限制](docs/AI_RECOGNITION.md)

## AI 翻譯與雙語校對

開啟歌詞後按「AI翻譯」。本地和線上分頁共用目標語言與套用方式，預設翻成台灣繁體中文。

| 方式 | 運作方式 |
| --- | --- |
| 本地翻譯 | 提供 Qwen3 4B／8B／14B、Gemma 4 12B 和 Qwen4 35B A3B，可選「忠實翻譯」或「歌詞潤飾」。下載模型與引擎後可離線使用。Qwen4 使用 NVIDIA GPU 與 Atomic Engine CUDA 13。 [本地翻譯更新說明](docs/releases/v0.1.16.md) |
| 線上翻譯 | 自備 Google AI Studio Free Tier 專案的 Gemini API Key。每輪一次送出整首原文並取得逐行譯文，音訊與時間戳留在本機。可用模型和免費額度以 AI Studio 顯示為準。 [Gemini 翻譯說明](docs/GEMINI_TRANSLATION.md) |

選「原文 (譯文)」會輸出同一行的雙語歌詞，例如 `[00:12.40]風が吹く (風吹過)`。有舊譯文時，預覽後按「取代舊譯文」即可替換，原文與時間戳會保留。也可以選「以譯文取代原文」輸出單語歌詞。

- **分開校對**　雙擊雙語行，時間軸上會顯示原文和譯文兩個輸入框。
- **讀取舊檔**　開檔時會優先還原已儲存的譯文欄位。若行尾括號仍混在原文，可選取該行按「分離譯文」。
- **整批移除**　「刪除全部譯文」會清除目前文件中已分欄的譯文，保留原文與時間戳。可按 `Ctrl+Z` 整批復原。

套用翻譯只會更新編輯區，按「儲存」才寫入檔案。Google 可能使用免費方案送出的內容來改善產品，詳情可在送出前查看程式中的資料使用提示。 [取得 Gemini API Key](https://aistudio.google.com/apikey)

## 檔案與草稿

- **歌詞格式**　開啟 `.lrc`／`.txt`，支援同一行多個時間戳、最多三位小數、`[offset:...]` 及歌曲資訊標籤。讀取與定位以逐行時間戳為準。
- **編碼與換行**　支援 UTF-8（含有或無 BOM）及帶 BOM 的 UTF-16 LE／BE。儲存預設沿用原編碼和換行，可在「工具」選擇儲存編碼。
- **本機草稿**　編輯期間會備份未儲存的歌詞、譯文與時間軸。關閉時可選「保留草稿」，重開後可恢復編輯。復原草稿後，仍由你決定何時寫回原檔。
- **音訊連結與譯文欄位**　另存於程式資料夾下的 `data/audio-links/`。LRC 檔本身保留可在其他軟體閱讀的雙語文字。LRCraft 獨立編輯譯文時會優先使用與存檔內容吻合的本機設定。

## 常用快捷鍵

| 快捷鍵 | 操作 |
| --- | --- |
| `Space` | 播放／暫停 |
| `←`／`→` | 倒退／前進 0.5 秒 |
| `Shift+←`／`Shift+→` | 倒退／前進 5 秒 |
| `S`／`↓` | 標記選取行的第一個時間戳 |
| `W`／`↑` | 返回上一句重新標記 |
| `Enter` | 插入帶時間戳的空白段落 |
| `Shift`＋點選／`Shift+↑`／`Shift+↓` | 選取連續歌詞行 |
| `Ctrl`＋點選 | 加入或取消選取單行 |
| `Ctrl+A`／`Esc` | 選取全部歌詞行／回到單行選取 |
| `Delete` | 刪除編輯焦點所在行 |
| `R`／`X` | 開啟歌曲資訊／確認清除選取行的時間軸 |
| `Ctrl+N`／`Ctrl+O` | 新增／開啟歌詞 |
| `Ctrl+S`／`Ctrl+Shift+S` | 儲存／另存新檔 |
| `Ctrl+Z`／`Ctrl+Shift+Z` | 復原／重做 |

## 從原始碼執行

使用 Electron、React、TypeScript 與 Vite。開發環境需 Node.js 22.12.0 以上及 npm。

```powershell
npm ci
npm run setup:desktop
npm run dev
```

也可執行 `npm run build` 後用 `npm start` 開啟桌面程式。Windows x64 本機安裝檔可用 `npm run dist -- --publish never` 建立，輸出至 `release/`。 [Windows 發行工作流程](.github/workflows/release.yml)
