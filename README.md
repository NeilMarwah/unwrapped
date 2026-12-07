# Unwrapped

Your year with AI, wrapped. A Spotify-Wrapped-style story built from your ChatGPT, Claude, Gemini and AI Studio exports.

- **Private by design:** exports are parsed in your browser. Only trimmed snippets go to the model you pick, using your own OpenRouter key (stored in your browser only).
- **Cheap:** about $0.04 for a heavy year of chats (hard cap $0.20). No key? Free mode builds a stats-only version.
- **Two cuts:** Quick (~4 min) and Deep (~8 min). Slides adapt to what is actually interesting about you.

## Get your exports
- **ChatGPT:** Settings → Data controls → Export data
- **Claude:** Settings → Privacy → Export data
- **Gemini:** takeout.google.com → My Activity → Gemini Apps (JSON or HTML)
- **AI Studio:** Google Drive → "Google AI Studio" folder → Download

## Run locally
```bash
python3 -m http.server 8000 --bind 127.0.0.1
```
Open http://localhost:8000 (add `?demo=1` for the demo).

## Tests
```bash
npm install && npm test
```

How it works: see [ARCHITECTURE.md](ARCHITECTURE.md).
