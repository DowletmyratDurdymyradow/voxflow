# VoxFlow

[Документация на русском](README.ru.md)

VoxFlow is an MIT-licensed Windows dictation workspace with a global **Ctrl + Win** shortcut, floating status HUD, personal dictionary, voice snippets and dictation history. The Russian-language interface supports dictation in Russian and English. It also has text-to-speech and optional Gemini modes.

## Install and dictate

1. Get `VoxFlow-Setup-v1.0.1.exe` and its SHA-256 from the maintainer or the [Releases page](../../releases) when a release is available. You can build the installer from source if no binary has been published.
2. Compare the provided SHA-256 with `Get-FileHash .\VoxFlow-Setup-v1.0.1.exe -Algorithm SHA256`. The unsigned installer may show a SmartScreen warning. Run only a verified copy from a source you trust.
3. Install on Windows 10 or 11 x64. The standard per-user install needs no administrator account and bundles Node.js. The default path is `%LocalAppData%\VoxFlow`.
4. Open VoxFlow, select «Быстрый стрим» and choose Russian or English. Click record and allow microphone access in Microsoft Edge.
5. Put the cursor in a regular text field. Press **Ctrl + Win**, speak, then press **Ctrl + Win** again. Keep the target window focused while processing. If Windows cannot paste, the result stays in the VoxFlow editor.

If microphone access is denied, open the microphone recovery window from the banner or tray. Check that Windows enables microphone access for desktop apps. If Edge reports a connection problem, check internet access and try selecting an explicit language.

Custom shortcuts apply inside the workspace. The installed global shortcut is Ctrl + Win. Insertion uses the Windows clipboard and Ctrl + V. Elevated windows, protected inputs and apps with their own paste bindings can reject it. In Fast mode the browser language option uses the language reported by Edge.

## Privacy and storage

- **Fast mode** uses Microsoft Edge online speech recognition without a VoxFlow account or Gemini API key. Local text processing applies dictionary spelling, snippets and basic cleanup. Browser speech and some text-to-speech voices may use Microsoft's online services.
- **Local data** lives in the dedicated Edge profile at `%LocalAppData%\VoxFlow\EdgeProfile`. Turn off new history entries from the Windows tab. Clear older records in the History tab. The editor and text-to-speech drafts are saved separately.
- **Port changes** can open a different browser origin. If the app had to move from port 3000 because it was busy, restart after freeing port 3000 to get back to the original storage.
- **Optional Gemini** requires your own `GEMINI_API_KEY` in `.env` beside the installed `VoxFlow.exe`. Create it from `.env.example`, restart from the tray, enable Gemini on the Windows tab and select a Gemini mode. Audio, text or dictionary hints go to Google depending on the operation. Availability and charges depend on your Google project. Demos and Fast mode keep their text processing local.

Hybrid mode uses Edge for speech and Gemini for text formatting. When Edge fails before it returns any text, Hybrid can start a fresh cloud recording from that point. Use Cloud audio when you want the whole recording transcribed by Gemini.

## Build and verify

Use Node.js 24 LTS or Node.js 22.12+ and the Windows x64 .NET Framework compiler. Run the following from the repository root.

```powershell
npm ci
npm run build:release
powershell -NoProfile -File scripts/smoke-installer.ps1 -Setup release/VoxFlow-Setup-v1.0.1.exe
```

The build uses the Node.js binary on PATH. If the official distribution installed via MSI lacks an adjacent `LICENSE` file, set `VOXFLOW_NODE_LICENSE` to the official license file for that Node.js version. For a browser-only development workspace, use `npm run dev` and open `http://127.0.0.1:3000`.

See [contribution and test instructions](CONTRIBUTING.md), [changes](CHANGELOG.md), and [security reporting](SECURITY.md). Uninstall from Windows **Settings → Apps → VoxFlow**. Uninstall preserves .env and the Edge profile for a future reinstall. Delete those retained items separately if you want to erase all local VoxFlow data.

[MIT license](LICENSE)
