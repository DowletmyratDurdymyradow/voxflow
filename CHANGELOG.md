# Changelog

## 1.0.1

- Made Gemini opt-in even when a key is present. Fast mode and demos use local text cleanup and never switch to the Gemini recorder.
- Improved blocked-microphone recovery and cancellation during permission prompts and transcription. Added time limits to cloud requests and made service failures visible without returning provider diagnostics.
- Restricted the local backend and Windows bridge to the workspace origin. The installer host starts and checks its own backend instance.
- Bound Windows paste to the window captured at the start of dictation. If the target changes or Windows blocks input, the transcript remains in the editor.
- Added offline text cleanup and dictionary casing for already-recognized text. Protected URLs, decimal numbers and paragraph breaks during cleanup.
- Added a history opt-out, separate from editor drafts. Fixed WAV export to include the WAV header.
- Protected unrelated folders during setup and uninstall. Uninstall leaves local settings and the Edge profile available for reinstall.
- Added a Windows installer smoke test, API regressions and Windows CI. The builder now includes Node.js licensing and produces versioned files.

## 1.0.0

- Initial local Windows installer with the tray host, Ctrl + Win, floating HUD, Edge speech recognition, dictionary, history and optional Gemini support.
