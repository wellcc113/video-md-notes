# Video MD Notes & Speed Controller

適用於 Microsoft Edge 與 Google Chrome（Manifest V3）的浮動 Markdown 影片筆記與播放器控制擴充功能（v5.2）。內建離線 KaTeX 數學公式渲染、LaTeX Suite 片段展開、影片時間戳雙向跳轉、懸浮註腳、Live Preview 表格、Ctrl 懸停雙鏈預覽，並可透過 Python Native Messaging 直接讀寫本機 Markdown 筆記。`manifest.json` 已固定公鑰，因此擴充功能 ID 固定為 `cnmkkblgkimogodlhbpfamgejgaoegco`。

## 系統需求

- Windows 10 / 11
- Microsoft Edge 或 Google Chrome（支援 Manifest V3）
- 選用（僅本機資料夾同步需要）：Python 3（需能透過 `py -3`、`python` 或 `python3` 找到）

## 專案結構

```text
video-md-notes/
├── README.md
├── .gitignore
├── extension/                    # 擴充功能核心（瀏覽器載入此資料夾）
│   ├── manifest.json
│   ├── background.js
│   ├── content.js
│   ├── style.css
│   ├── icon.png
│   └── vendor/
│       └── katex/                # 離線 KaTeX（JS、CSS 與 fonts/；MIT 授權）
└── vmd-native-host/              # 本機資料夾讀寫宿主程式（選用）
    ├── install.bat               # 雙擊安裝 Native Host
    ├── install_host.ps1           # 安裝／解除安裝 Native Host
    ├── vmd_native_host.bat        # Python 啟動器
    └── vmd_native_host.py         # Native Messaging 宿主
```

`vmd-native-host/com.vmd.notes_host.json` **不納入版本庫**；執行安裝腳本時才會在本機動態產生，並由 `.gitignore` 忽略。

## 安裝教學

### 1. 下載專案

```powershell
git clone https://github.com/wellcc113/video-md-notes.git
```

或點擊右上角 **Code -> Download ZIP**，解壓縮至方便維護的資料夾。

### 2. 載入擴充功能

- **Edge**：前往 `edge://extensions/` → 開啟「開發人員模式」→ 點「載入解壓縮的擴充功能」→ 選擇專案內的 **`extension`** 資料夾。
- **Chrome**：前往 `chrome://extensions/` → 開啟「開發人員模式」→ 點「載入未封裝項目」→ 選擇專案內的 **`extension`** 資料夾。

`extension/manifest.json` 的版本為 **5.2**，並含固定公鑰；在 Edge 與 Chrome 載入時，ID 都是 **`cnmkkblgkimogodlhbpfamgejgaoegco`**。重裝或換電腦後 ID 也不變。

### 3. 設定本機資料夾同步（選用）

若僅需暫存筆記與影片控制可略過；若要透過左側檔案樹直接讀寫本機 `.md` 檔：

1. 安裝 Python 3，並確認 `py -3`、`python` 或 `python3` 至少一個命令可在 PATH 找到可用的 Python 3。
2. 雙擊 `vmd-native-host\install.bat`。腳本會依專案目前位置設定 Native Host 路徑、自動掃描 Edge 與 Chrome 的使用者設定檔來偵測擴充功能 ID，並寫入兩個瀏覽器的 Native Messaging 註冊位置。
   - 偵測到一個 ID 時會直接使用；偵測到多個時會提示選擇一個、多個或全部。
   - 找不到 ID 時會提示手動貼上擴充功能 ID（也接受 `chrome-extension://.../` 網址）。
3. 回瀏覽器重新載入擴充功能，開啟筆記面板並點選「連結資料夾」。

### 更新與移除

- **更新**：執行 `git pull` 後，於擴充功能頁面點擊「重新載入」。本機生成的 `vmd-native-host\com.vmd.notes_host.json` 受 `.gitignore` 忽略，不會被 `git pull` 覆蓋。
- **搬移專案**：搬移整個專案資料夾後，重新執行一次 `vmd-native-host\install.bat`，即可用新位置更新本機 Native Host 路徑。
- **移除 Native Host**：在專案根目錄執行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\vmd-native-host\install_host.ps1 -Uninstall`。此參數會移除 Edge 與 Chrome 的 Native Messaging 登錄項目；不會刪除本機生成的 `com.vmd.notes_host.json` 或使用者家目錄中的資料夾同步設定。再於瀏覽器擴充功能頁面移除擴充功能。

## 快捷鍵與功能速查

### 影片控制（支援全螢幕與 iframe）

| 快捷鍵 | 功能 |
| :--- | :--- |
| `Alt + C` / `Alt + Space` | 播放 / 暫停 |
| `Alt + W` / `Alt + S` | 倍速 +0.20 / -0.20（可於設定調整） |
| `Alt + R` / `Alt + E` | 重設 1.00 / 切換自訂倍速（預設 1.80） |
| `Alt + ←` / `Alt + →` | 回退 / 前進 3 秒 |
| `Alt + A` / `Alt + D` | 回退 / 前進 30 秒 |
| `Alt + 3` / `Alt + Shift + 3` | 設定 / 跳回記憶標記 |

### 筆記面板、時間戳、註腳與編輯

| 操作 / 快捷鍵 | 功能 |
| :--- | :--- |
| `Alt + X` | 顯示或隱藏筆記面板（瀏覽器工具列按鈕也可切換） |
| `Ctrl + ←` / `Ctrl + →` | 面板開啟時，切換左側檔案樹 / 右側標題大綱 |
| `Alt + H` / `Ctrl + H` | 開啟尋找與取代（支援大小寫切換與正規表達式；瀏覽器可能攔截 `Ctrl + H`） |
| `Alt + Q` / `Alt + Shift + Q` | 插入行內 / 清單時間戳連結 |
| `Ctrl + 點擊連結` | 影片時間戳跳轉；一般允許的網址以新分頁開啟；雙鏈開啟本機筆記並可定位標題 |
| `Ctrl + 懸停雙鏈` | 顯示本機筆記唯讀預覽，可在預覽中捲動或點「開啟筆記」 |
| `Ctrl + Q` | 插入遞增註腳 `[^N]`、在底部建立 `[^N]:` 定義並開啟懸浮編輯框 |
| `Ctrl + B` / `Ctrl + I` / `Ctrl + E` / `Ctrl + /` / `Ctrl + K` | 粗體 / 斜體 / 行內碼 / 隱藏註解 / Markdown 連結 |
| ``Alt + ` `` / `Alt + ↑` / `Alt + ↓` | 切換無序清單 / 上下移動行 |
| `Tab` / `Shift + Tab` | 展開公式模板、跳轉佔位符或增減縮排 |
| `Ctrl + Z` / `Ctrl + Y` | 復原 / 重做 |

檔案樹與標題大綱標題列的箭頭按鈕可各自一鍵展開或收闔全部節點；大綱也可用節點箭頭單獨折疊子標題。

### Live Preview 表格與 LaTeX Suite

- **表格**：輸入 `| 欄1 | 欄2 |` 後按 `Enter`，或在一行輸入 `/table` / `/表格` 後按 `Space` 或 `Enter` 建立。支援 `Tab` / `Shift + Tab` 跳格（最後一格按 `Tab` 會新增列）、`Enter` 移至下一列（必要時新增列）、`Shift + Enter` 在儲存格內換行；點擊欄列控制柄或在儲存格按右鍵，可設定對齊及新增／刪除欄列。
- **LaTeX Suite**：點擊面板右上角「幫助」可搜尋完整片段表，包含自動展開與按 `Tab` 展開的公式模板。

## 常見問題

1. **大量 `KaTeX doesn't work in quirks mode` 黃色警告**：已於 `manifest.json` 將 `katex.min.js` 與 CSS 限制僅在頂層視窗載入（`"all_frames": false`），清除既有錯誤紀錄後重新載入擴充功能即可。
2. **Native Host 連線失敗**：確認 Python 3 可透過 `py -3`、`python` 或 `python3` 執行，並重新執行 `vmd-native-host\install.bat`；若擴充功能 ID 無法自動偵測，請依提示手動輸入。
3. **`Ctrl + H` 無反應**：瀏覽器可能攔截該快捷鍵，請改用 `Alt + H`。

## 授權

本專案整合之 KaTeX（`extension/vendor/katex/`）依 MIT License 授權。