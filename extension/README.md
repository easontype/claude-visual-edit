# Claude Visual Edit — Chrome Extension

## Install (unpacked)

1. Open Chrome → `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select this `extension/` folder

## How it works

- Extension checks `127.0.0.1:47821` on every page load
- If a Claude Visual Edit session is running → overlay auto-injects
- No console paste needed — just open the page

## Session flow

```
1. claude-visual-edit.ps1 start -RepoPath <your-project>
2. Open target page in browser (overlay appears automatically)
3. Switch to INSPECT → click element → describe → Send to Claude
```
