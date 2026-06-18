# Close Tabs AI

A Chrome extension that lets you close browser tabs using plain-English descriptions powered by the Gemini API.

## What it does

You type something like _"all news sites"_ or _"close everything except Gmail and Docs"_ and the extension figures out which of your open tabs match, shows them to you, and closes them on confirmation.

## The approach

The extension sends your open tab list (titles + URLs) to Gemini with a structured prompt and gets back a JSON array of matching URLs. No embeddings, no local model — just a single LLM call that understands fuzzy intent well enough to handle:

- **Comma-separated OR queries** — `"gmail, calendar"` matches either
- **Inverse mode** — `"close everything except YouTube"` returns all tabs that _aren't_ YouTube
- **Quantity exceptions** — `"all Google tabs except 2"` keeps the two most recently accessed ones
- **Debug mode** — Gemini returns a reason alongside each matched URL so you can see _why_ a tab was selected

## UX ideas that made it interesting

- Fully keyboard-driven: arrow keys navigate the result list, space toggles checkboxes, delete/backspace closes individual tabs, Tab jumps to the Close button
- Presets (Ctrl+S to save a query) and recent searches surfaced via a dropdown from the input field
- Tabs sorted by `lastAccessed` ascending — least recently used tabs float to the top, which are usually the ones you actually want to close
- Confirmation prompt only kicks in above 5 tabs, so small closes feel instant

## Setup

1. Go to `chrome://extensions`, enable Developer Mode, load unpacked from this directory
2. Click the extension icon (or Cmd+Shift+K), enter your [Gemini API key](https://aistudio.google.com/apikey)
