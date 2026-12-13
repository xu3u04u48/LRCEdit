# LRCraft 品牌素材

![LRCraft 亮色、深色與小尺寸圖示](branding-preview.png)

文字標誌以碧藍色呈現 LRC，並讓 Craft 共用字母 C。細線從 C 延伸至字尾，下方保留一層陰影。獨立圖示以左方時間戳括號、歌詞橫線和目前播放定位點組成。

- 向量來源是 [獨立圖示](../public/branding/lrcraft-icon.svg) 與 [文字標誌](../public/branding/lrcraft-wordmark.svg)
- 主介面、關於和啟動淡入淡出使用 [亮底組合標誌](../public/branding/lrcraft.svg)，另提供 [深底組合標誌](../public/branding/lrcraft-dark.svg)
- Windows 應用程式、安裝程式和捷徑共用 [ICO](../electron/assets/lrcraft.ico)，含 16、24、32、48、64、128、256 px
- 提供 [64 px PNG](../public/branding/lrcraft-64.png) 與 [256 px PNG](../public/branding/lrcraft-256.png)

修改兩份 SVG 來源後，可重新產出組合標誌、PNG、ICO 與預覽圖。匯出工具只安裝至本機打包輸出目錄。

~~~powershell
npm install --prefix release/lrcraft-art --no-save --no-package-lock @resvg/resvg-js@2.6.2
node scripts/create-brand.mjs
~~~
