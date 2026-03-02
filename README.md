# Figma Link Copier — Chrome Extension

Copy multiple Figma frame links at once. Built for efficient Figma MCP workflows in Cursor IDE.

## Problem

When using Figma MCP in Cursor, you need to provide frame URLs to the AI. Figma only lets you copy one link at a time via right-click → "Copy link to selection", which is tedious for multi-screen features.

## Solution

This Chrome extension connects to the Figma REST API (read-only) and lets you:

- See all frames on any page of a Figma file
- Select multiple frames with checkboxes
- Copy all their links to clipboard in one click
- Works with **view-only** access (no edit permission needed)

## Installation

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right corner)
3. Click **Load unpacked**
4. Select this project folder (`figma-extansion/`)
5. The extension icon will appear in your toolbar

## Setup

1. Click the extension icon → click the **⚙️ Settings** button
2. Enter your **Figma Personal Access Token**
   - Go to [Figma Settings → Personal Access Tokens](https://www.figma.com/developers/api#access-tokens)
   - Create a token with **File content (Read-only)** scope
3. Click **Save Token** — it will validate and confirm your connection

## Usage

1. Open any Figma file in your browser
2. Click the extension icon
3. Select a **page** from the dropdown
4. **Check the frames** you want links for (or use "Select All")
5. Choose a **format**:
   - **Plain URLs** — one URL per line
   - **Named URLs** — `Frame Name: https://...`
   - **Markdown** — `- [Frame Name](https://...)`
6. Click **Copy Links**
7. Paste into Cursor IDE chat for Figma MCP

## Output Examples

**Plain URLs:**
```
https://www.figma.com/design/abc123/MyApp?node-id=1-23
https://www.figma.com/design/abc123/MyApp?node-id=1-45
```

**Named URLs:**
```
Login Screen: https://www.figma.com/design/abc123/MyApp?node-id=1-23
Dashboard: https://www.figma.com/design/abc123/MyApp?node-id=1-45
```

**Markdown:**
```
- [Login Screen](https://www.figma.com/design/abc123/MyApp?node-id=1-23)
- [Dashboard](https://www.figma.com/design/abc123/MyApp?node-id=1-45)
```

## Security

- Your token is stored locally in Chrome's sync storage
- No data is sent to any third-party server
- Only the Figma REST API is called (read-only)
- No analytics, no tracking

## Tech Stack

- Chrome Extension Manifest V3
- Figma REST API (`/v1/files/:fileKey?depth=2`)
- Vanilla JS — no build step, no dependencies
