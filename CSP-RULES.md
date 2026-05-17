# CSP 規則 — 開發這個 Extension 不能踩的地方

## 根本原因

瀏覽器的 Content Security Policy (CSP) 有兩層，各自獨立：

| 層級 | CSP 來源 | 管轄範圍 |
|---|---|---|
| **頁面 CSP** | 目標網站的 HTTP header | 頁面裡的 script 執行方式 |
| **Extension CSP** | Chrome MV3 內建規則 | extension 自己的 HTML 頁面（popup、options 等） |

這個 extension 踩過的雷，全部記在這裡。

---

## 雷 1：popup.html 不能有 inline script

**錯誤訊息：**
```
Executing inline script violates the following Content Security Policy directive 'script-src 'self''
```

**原因：** Chrome MV3 extension 的 popup 頁面預設 CSP 是 `script-src 'self'`，不允許任何 inline `<script>` 標籤。

**永遠不能這樣寫：**
```html
<!-- popup.html -->
<script>
  document.getElementById('foo').textContent = 'bar'; // ❌ 違反 MV3 CSP
</script>
```

**正確做法：永遠用外部 JS 檔：**
```html
<!-- popup.html -->
<script src="popup.js"></script>  <!-- ✅ -->
```

---

## 雷 2：content script 不能用 eval 或動態執行字串

**錯誤訊息：**
```
EvalError: Evaluating a string as JavaScript violates the following Content Security Policy directive
```

**原因：** 不管是頁面 CSP 還是 extension CSP，`eval()`、`new Function(string)` 都需要 `unsafe-eval`，現代 app 幾乎都擋掉了。

**永遠不能這樣寫：**
```javascript
// content-script.js
const js = await fetch(url).then(r => r.text());
eval(js);          // ❌
new Function(js)() // ❌
```

**正確做法：所有 overlay 邏輯直接打包在 content-script.js 裡，不從外部 fetch 再執行。**

---

## 雷 3：content script 不能用 `<script src>` 注入外部 JS

**原因：** 就算 content script 本身能跑，它建立的 `<script src="http://...">` 標籤仍受頁面 CSP 管轄。頁面 CSP 如果只有 `script-src 'self'`，任何 localhost 的 script 都會被擋。

**永遠不能這樣寫：**
```javascript
// content-script.js
const s = document.createElement('script');
s.src = 'http://127.0.0.1:48820/inject.js'; // ❌ 被頁面 CSP 擋
document.head.appendChild(s);
```

**正確做法：**  
manifest 加 `"world": "MAIN"` + 所有邏輯打包在 content-script.js，不建立 script 標籤。

---

## 正確架構（現行版本）

```
manifest.json
  content_scripts:
    - js: [content-script.js]
      world: MAIN          ← 跑在頁面主 JS 環境，Chrome 直接注入，繞過頁面 CSP
      run_at: document_idle
```

```
extension/
  content-script.js   ← 所有 overlay UI 邏輯都在這，不 eval，不建 script 標籤
  popup.html          ← 只有 HTML + <style>，沒有 inline <script>
  popup.js            ← popup 的邏輯在獨立 JS 檔
  manifest.json
```

**`world: "MAIN"` 的含義：**
- ✅ 跑在頁面的 JS context（能讀 React fiber、`window.__NEXT_DATA__` 等）
- ✅ Chrome 直接注入，不走頁面的 script-src 白名單
- ❌ 不能用 `chrome.*` API（那是 ISOLATED world 才有的）

---

## 新增功能時的檢查清單

- [ ] 沒有 `eval()` 或 `new Function(string)`
- [ ] 沒有動態建立 `<script src="...">` 標籤
- [ ] popup.html / options.html 裡沒有 inline `<script>` 區塊，全部移到 `.js` 檔
- [ ] content-script.js 的所有邏輯是靜態打包的，不從外部 fetch 再執行
- [ ] manifest 的 `host_permissions` 只列實際需要的 port
