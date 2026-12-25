# VoxFlow

VoxFlow is a dictation workspace for Windows using React/TypeScript, a local Express server, and optional Gemini.

## Features

- Dictation without keys via Microsoft Edge Web Speech
- Global `Ctrl+Win` shortcut and insert via the Windows host
- Floating HUD
- Filler-word cleanup
- Dictionary and dictation history
- Text-to-speech

## Web Workbench

Install dependencies and run the web workbench:

```bash
npm ci
npm run dev
```

Copy `.env.example` to `.env` for optional `GEMINI_API_KEY` configuration.

The global shortcut and system-wide text insertion are available through the Windows host.

## Native Launch

See [README.ru.md](README.ru.md) and [electron/README-WINDOWS.md](electron/README-WINDOWS.md) for native launch and release instructions.

[Документация на русском](README.ru.md)
