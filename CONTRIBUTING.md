# Contributing to VoxFlow

Use a short branch and describe the user problem and how you verified the change. English and Russian reports are welcome. Keep Windows installer changes testable without a personal microphone recording or a Gemini key.

## Local checks

1. Install Node.js 24 LTS on Windows x64.
2. Run `npm ci`, `npm test` and `npm run lint`.
3. For frontend changes, use `npm run dev` and open `http://127.0.0.1:3000`.
4. For Windows changes, run `npm run build:release` and then `powershell -NoProfile -File scripts/smoke-installer.ps1 -Setup release/VoxFlow-Setup-v1.0.1.exe`.

The smoke check exercises the real installer in an isolated temporary directory and serves the built workspace with the bundled Node.js binary. It does not touch Windows shortcuts, installed-app registration or the usual user profile. Run the following in a disposable Windows account or VM for interactive release checks.

- Install and upgrade over an existing version. Check shortcuts, restart, and verify dictionary and history persist.
- Allow the microphone, then try the Russian and English languages in Microsoft Edge. Repeat after denying access and after restoring it.
- Try Ctrl + Win in both key orders, toggle, hold and cancel. Run it from an ordinary Notepad window and verify the HUD. Switch foreground windows mid-dictation and check that the new window receives no paste.
- Disconnect the network temporarily. Check recovery after reconnecting and verify Fast mode never calls a Gemini endpoint.
- Exit via the tray, restart, and uninstall. Check cleanup and that any existing user-data choices are explained.
- Test Gemini only when intentionally using a test key, a project with understood billing, and synthetic content. Record which model and mode were tested.

For bug reports, use synthetic text and include Windows and Edge versions, VoxFlow version, mode, steps and expected result. Remove tokens, profile content, audio, transcript text and clipboard data. Use the security disclosure instructions for sensitive issues.
