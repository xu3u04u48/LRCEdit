# LRCEdit 品牌圖示

圖示以碧藍圓角底、三條白色歌詞行和時間軸構成，薄荷綠圓點標出目前的歌詞行，下方為白色 `LRCEdit` 字樣。原始圖示使用 imagegen 生成，圓角外保留透明背景。

## 檔案

- `public/branding/lrc-editor.png`：透明背景原始 PNG。
- `public/branding/lrc-editor-256.png`：介面 Logo。
- `public/branding/lrc-editor-64.png`：favicon。
- `electron/assets/lrc-editor.ico`：Windows 圖示，含 16、24、32、48、64、128、256 px。
- `scripts/create-icons.ps1`：從原始 PNG 產生上述小尺寸 PNG 與 ICO，保留透明度。

主畫面標誌、favicon、Electron 視窗與 Windows 打包設定共用這組資產。替換原始 PNG 後，執行 `scripts/create-icons.ps1` 重新產生各尺寸圖示。
啟動時在視窗中央淡入一個 Logo，再隨啟動畫面淡出，約一秒接回編輯畫面。啟動畫面的 HTML 預設隱藏，載入樣式後才顯示。系統啟用減少動態效果時會直接顯示編輯畫面。

介面主色為 `#007FA8`。主要按鈕搭配白字，播放行用淺碧藍色 `#CCEFFC` 高光，選取行使用更淺的底色和碧藍色左側邊線。

