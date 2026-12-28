# 臺東縣金峰鄉嘉蘭國小有聲繪本網 — V3.0.0

這是可直接部署在 **GitHub Pages** 的完整靜態網站，不需要 Cloudflare、後端、API 金鑰或 npm 安裝。不是 Canvas 局部程式片段。

## 原網址的修復方式

`shuzizeo-maker/audio-books`（main 分支）使用完整 V3.0.0 靜態站點。後續更新請整份提交需要的檔案及資料夾，不要將局部程式貼進舊版；保留既有合法館藏。

1. 先備份現有 GitHub 儲存庫（或在 GitHub Desktop 複製/保留目前版本）。
2. 解壓縮完整發布套件，將解壓後的**檔案及資料夾**複製到 `audio-books` 儲存庫根目錄；覆蓋舊的 `index.html`。保留你已合法加入的 PDF 與既有 `books/` 檔案，不要刪除。
3. 確認根目錄包含 `index.html`、`style.css`、`app.mjs`、`core.mjs`、`school-logo.png`、`assets/`、`books/`、`demo/`、`vendor/`、`.nojekyll`。**不要只有上傳 ZIP 檔或 index.html**，也不要多包一層資料夾。
4. 由於 vendor 內有多個 PDF.js 字型及 CMap 小檔案，建議使用 GitHub Desktop 或本機 Git 一次提交完整資料夾。原 GitHub Pages 仍用 main / root 設定；等待 GitHub Pages 更新後重新整理網站。
5. 開啟原網址：<https://shuzizeo-maker.github.io/audio-books/>。先打開兩本標示「原創示範」的繪本，確認頁面顯示、注音、掃描辨識、全螢幕、語音及自動朗讀，再使用有權使用的正式繪本。

## 主要功能

- **首頁與書目**：童趣插畫、48px 校徽、完整校名、書名搜尋、分類及來源切換。五組主題色（森林綠、海洋藍、暖陽橘、星空紫、花漾粉），顯示與閱讀框依各本書變化。
- **PDF 閱讀**：PDF.js 5.7.284 原圖顯示、逐頁瀏覽、頁碼跳轉、鍵盤、手機滑動、圖片模式與全螢幕。原有 PDF 注音、插畫、版面不轉換或改寫。
- **掃描辨識**：Tesseract.js 7.0.0，採本機 WebAssembly 和隨網站一起部署的繁中/英文/繁中直排語言模型。文字型 PDF 使用文字層；無文字頁按朗讀時先辨識，也可手動 OCR。掃描模糊、直排、注音或複雜版面可能辨錯，請先核對。
- **注音**：可切換右側文字的自動注音。使用 pinyin-pro 與注音轉換，破音字及臺灣讀法請老師校正。可在編輯框寫入 `樂[ㄩㄝˋ]`，顯示校正注音；語音只朗讀正文，不朗讀注音符號或注音校正標記。PDF 底部單獨、位置吻合的頁碼不納入朗讀。
- **語音**：裝置的 Web Speech API，首選繁中語音與本機語音。可選語速、當頁朗讀、暫停/繼續/停止，以及自動逐頁；空白頁預設停下，避免直接略過未辨識的故事，亦可勾選略過無文字頁。不是產出 MP3；語音能否發聲取決於老師的瀏覽器與作業系統。若無可用繁中語音，先在 Windows 的語言/語音設定新增適當語音，並用 Edge 或 Chrome 測試。
- **本機書架**：上傳 PDF 後可選擇保留在這台裝置（IndexedDB），另可儲存本機文字修訂。未選擇保留時只做暫時閱讀。檔案不經網站伺服器上傳；選取網路語音時，作業系統的語音服務可能處理文字。

## 增加共用館藏（校內管理者）

GitHub Pages 是靜態網站，不會自動將老師上傳的 PDF 公開。只有你準備好分享權限的檔案，才應新增至公開儲存庫。

1. 將 PDF 放至 `books/`，可另放同名封面 PNG、JPG 或 WebP。
2. 在新版網站「教師館藏管理」填寫書名、檔案名稱、分類、主題及選填封面，下載新的 `catalog.json`。
3. 將這份 JSON 放回 GitHub 儲存庫的 `books/catalog.json`，與 PDF 一起提交。
4. 若館藏已經有資料，請保留舊的 JSON 條目；不要用空白範例覆蓋現有館藏。下載的新清單會保留目前載入的書。

例如：

```json
[
  {
    "id": "forest-story-01",
    "title": "我的故事書",
    "path": "books/我的故事書.pdf",
    "cover": "books/我的故事書.webp",
    "category": "自然生態",
    "theme": "forest",
    "description": "老師提供的合法分享繪本。"
  }
]
```

theme 支援 `forest`、`ocean`、`sunny`、`night`、`school`。封面可省略。

## 本機預覽（不需上傳）

請勿雙擊 HTML（file:// 會限制 PDF.js worker 與 JSON）。若 Windows 已安裝 Python，可在解壓縮後的根目錄開啟 PowerShell，輸入：

```powershell
py -m http.server 8000
```

然後在瀏覽器開啟 <http://localhost:8000/>。結束時在 PowerShell 按 Ctrl+C。

## 本次驗收範圍

- 14 項程式單元測試通過，包括朗讀文字排除注音、0 聲調輕聲、頁碼移除、注音校正、館藏路徑驗證、自動頁序、停止事件、防止錯誤時翻頁。
- 實際 Chromium：首頁和書目、48px 校徽、搜尋、書目 JSON 編輯、文字型 PDF 原圖及文字擷取、翻頁、注音開關及手動注音修正、全螢幕切換、森林/海洋不同主題均已測試。
- 實際繁中掃描 PDF OCR：成功辨識三段文字；示範中「落」曾誤辨為「洛」，經老師文字欄可修正。這不是保證任意掃描繪本或直排文字皆正確。
- 雲端測試瀏覽器沒有可用語音，實際有聲播放未驗收；合成失敗時會停在當頁，自動朗讀流程以測試語音事件驗證。請在學校 Windows 的實際 Edge／Chrome 試聽。
- 檔案上傳選擇器的雲端權限未通過，所以「實際使用者 PDF 上傳與本機書架保留」需要在使用者裝置再做一次驗收。原創 PDF 的網址載入及掃描辨識已實測，沒有上傳真實學生或已有著作權的學校繪本。
- 上述為部署前的驗收紀錄；GitHub Pages 正式發布後，仍需核對原網址及 Windows 實際朗讀、上傳與本機書架保存。

## 授權與提醒

保留原站標示「原創：萬城多學與 AI 協作｜CC BY-NC-SA 4.0」，其原創程式與介面沿用「姓名標示－非商業性－相同方式分享 4.0 國際」：<https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hant>。第三方元件遵循各自授權（見 vendor/NOTICE.txt）。示範繪本是原創功能測試，沒有夾帶正式館藏或學生資料。繪本著作權仍歸原作／繪者與出版社，請確認公開分享權利。

PDF.js：<https://mozilla.github.io/pdf.js/examples/>  
Tesseract.js：<https://github.com/naptha/tesseract.js>  
pinyin-pro：<https://github.com/zh-lx/pinyin-pro>
