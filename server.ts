import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { pcmToWav } from './src/utils/wav';

const serverDir =
  typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ quiet: true });
const PORT = Number(process.env.PORT || 3000);
const DICTATION_MODEL = 'gemini-3.6-flash';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

function geminiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key !== 'MY_GEMINI_API_KEY' ? key : undefined;
}

function createGeminiClient(tts = false): GoogleGenAI | null {
  const apiKey = geminiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 45000, ...(tts && { apiVersion: 'v1beta' }) },
  });
}

function buildPolishSystemInstruction(
  style: string,
  language: string,
  dictionary: string[],
): string {
  const styleRule: Record<string, string> = {
    clean:
      'Transform raw voice dictation into crisp, natural, well-punctuated prose. Remove hesitation fillers ("ээ", "эээ", "ну", "типа", "короче", "как бы", "um", "uh", "like", "you know"), fix self-corrections (keep only the corrected final intent), and keep the original meaning and tone.',
    chat:
      'Format as a concise, natural instant-messenger message (Telegram/Slack style). Remove fillers and self-corrections, keep sentences tight and friendly, avoid overly stiff phrasing.',
    email:
      'Format as a clear, polite business email body with logical paragraph breaks. Remove speech fillers and self-corrections.',
    list:
      'Convert the spoken items or tasks into a clean bulleted or numbered Markdown list. Remove speech fillers and keep each point concise and actionable.',
    raw: 'Return the text with only minimal punctuation cleanup while preserving all words.',
  };

  const dictRule =
    dictionary.length > 0
      ? `\nCustom dictionary terms (preserve exact spelling and casing when relevant): ${dictionary.join(', ')}.`
      : '';

  const langRule =
    language && language !== 'auto'
      ? `\nPrimary dictation language code: ${language}. Keep the response in the speaker's language; do NOT translate.`
      : '\nKeep the exact language spoken by the user; do NOT translate.';

  return [
    'You are VoxFlow, a voice dictation editor.',
    styleRule[style] || styleRule.clean,
    dictRule,
    langRule,
    'Return ONLY the final formatted text. Do not add explanations, quotes, markdown fences, or commentary.',
  ].join('\n');
}

function providerError(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) return 'Gemini отклонил доступ. Проверьте ключ, проект и регион.';
  if (status === 429) return 'Исчерпана квота Gemini. Проверьте лимиты своего проекта.';
  if (status === 404) return 'Модель Gemini недоступна для вашего проекта.';
  if (status === 400) return 'Gemini отклонил параметры запроса. Проверьте формат аудио и настройки.';
  return 'Gemini не ответил. Проверьте интернет-соединение и повторите запрос.';
}

const AUDIO_MIME_TYPES = new Set([
  'audio/wav', 'audio/mp3', 'audio/aiff', 'audio/aac', 'audio/ogg', 'audio/flac',
  'audio/mpeg', 'audio/m4a', 'audio/l16', 'audio/opus', 'audio/webm',
]);
const MISSING_KEY = { error: 'Ключ Gemini не задан. Используйте быстрый стрим Edge или добавьте свой ключ.' };

async function polishTextWithGemini(
  ai: GoogleGenAI,
  rawText: string,
  style: string,
  language: string,
  dictionary: string[],
): Promise<string> {
  if (!rawText.trim()) return '';
  if (style === 'raw') return rawText.trim();

  const response = await ai.models.generateContent({
    model: DICTATION_MODEL,
    contents: rawText,
    config: {
      systemInstruction: buildPolishSystemInstruction(style, language, dictionary),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return (response.text ?? rawText).trim();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const port = req.socket.localPort;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const host = req.get('host');
    const origin = req.get('origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');

    if (!host || !hosts.includes(host) || (origin && origin !== `http://${host}`)) {
      return res.status(403).json({ error: 'VoxFlow accepts requests from its local workspace.' });
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      app: 'voxflow',
      geminiConfigured: Boolean(geminiKey()),
      instance: process.env.VOXFLOW_INSTANCE,
    });
  });

  const cloud = express.Router();
  cloud.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).end();
    if (req.get('X-VoxFlow-Cloud') !== '1' || !req.is('application/json')) {
      return res.status(403).json({ error: 'Запрос Gemini требует явного выбора облачного действия.' });
    }
    next();
  });
  cloud.use(express.json({ limit: '23mb' }));

  cloud.post('/transcribe', async (req, res) => {
    const { audioBase64, mimeType = 'audio/webm', language = 'auto', style = 'clean', dictionary = [] } = req.body ?? {};
    const cleanMime = String(mimeType).toLowerCase().split(';')[0].trim()
      .replace(/^audio\/(mp4|x-m4a)$/, 'audio/m4a')
      .replace(/^audio\/x-wav$/, 'audio/wav');
    if (typeof audioBase64 !== 'string' || audioBase64.length === 0 ||
        audioBase64.length > Math.ceil(16 * 1024 * 1024 / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64) || audioBase64.length % 4 !== 0 ||
        !AUDIO_MIME_TYPES.has(cleanMime)) {
      return res.status(400).json({ error: 'Нужен поддерживаемый аудиофайл размером до 16 МБ.' });
    }
    const ai = createGeminiClient();
    if (!ai) return res.status(503).json(MISSING_KEY);

    const terms = Array.isArray(dictionary) ? dictionary.filter((term): term is string => typeof term === 'string').slice(0, 40) : [];
    try {
      const response = await ai.models.generateContent({
        model: DICTATION_MODEL,
        contents: {
          parts: [
            { inlineData: { mimeType: cleanMime, data: audioBase64 } },
            { text: `Transcribe only spoken words. Language hint: ${String(language).slice(0, 25)}. Vocabulary: ${terms.join(', ').slice(0, 2000)}. No timestamps or explanations. Return empty text if nobody speaks.` },
          ],
        },
      });
      const rawText = (response.text ?? '').trim();
      if (!rawText || style === 'raw') return res.json({ rawText, formattedText: rawText });
      try {
        const formattedText = await polishTextWithGemini(ai, rawText, String(style), String(language), terms);
        return res.json({ rawText, formattedText: formattedText || rawText });
      } catch {
        return res.json({ rawText, formattedText: rawText, usedFallback: true });
      }
    } catch (error) {
      return res.status(502).json({ error: providerError(error) });
    }
  });

  cloud.post('/polish', async (req, res) => {
    const { rawText, style = 'clean', language = 'auto', dictionary = [] } = req.body ?? {};
    if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 100000) {
      return res.status(400).json({ error: 'Введите текст для обработки (до 100 000 символов).' });
    }
    const ai = createGeminiClient();
    if (!ai) return res.status(503).json(MISSING_KEY);
    try {
      const terms = Array.isArray(dictionary) ? dictionary.filter((term): term is string => typeof term === 'string').slice(0, 40) : [];
      const formattedText = await polishTextWithGemini(ai, rawText, String(style), String(language), terms);
      return res.json({ formattedText });
    } catch (error) {
      return res.status(502).json({ error: providerError(error) });
    }
  });

  function ttsRequest(body: unknown) {
    const { text, voiceName = 'Kore', styleHint = '' } = (body ?? {}) as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim() || text.length > 12000) return null;
    return {
      model: TTS_MODEL,
      contents: [{ role: 'user', parts: [{ text: text.trim(), speechMetadata: {
        style: typeof styleHint === 'string' ? styleHint.slice(0, 300) : '',
      } }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: String(voiceName) } } },
      },
    };
  }

  cloud.post('/tts/stream', async (req, res) => {
    const params = ttsRequest(req.body);
    if (!params) return res.status(400).json({ error: 'Введите текст для озвучивания (до 12 000 символов).' });
    const ai = createGeminiClient(true);
    if (!ai) return res.status(503).json(MISSING_KEY);

    try {
      const stream = await ai.models.generateContentStream(params);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      let received = false;
      for await (const chunk of stream) {
        if (res.destroyed) return;
        const data = chunk.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData?.data;
        if (data) {
          received = true;
          res.write(`${JSON.stringify({ pcmBase64: data })}\n`);
        }
      }
      if (!received) throw new Error('Empty Gemini audio response');
      res.end(`${JSON.stringify({ done: true })}\n`);
    } catch (error) {
      if (!res.headersSent) return res.status(502).json({ error: providerError(error) });
      res.end(`${JSON.stringify({ error: providerError(error) })}\n`);
    }
  });

  cloud.post('/tts', async (req, res) => {
    const params = ttsRequest(req.body);
    if (!params) return res.status(400).json({ error: 'Введите текст для озвучивания (до 12 000 символов).' });
    const ai = createGeminiClient(true);
    if (!ai) return res.status(503).json(MISSING_KEY);
    try {
      const response = await ai.models.generateContent(params);
      const data = response.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData?.data;
      if (!data) return res.status(502).json({ error: 'Gemini вернул пустой звук.' });
      return res.json({ wavBase64: pcmToWav(Buffer.from(data, 'base64')).toString('base64'), mimeType: 'audio/wav' });
    } catch (error) {
      return res.status(502).json({ error: providerError(error) });
    }
  });

  app.use('/api', (req, res, next) => {
    if (['/transcribe', '/polish', '/tts', '/tts/stream'].includes(req.path)) return cloud(req, res, next);
    next();
  });
  const jsonError: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const oversized = (error as { type?: string })?.type === 'entity.too.large';
    res.status(oversized ? 413 : 400).json({ error: oversized ? 'Файл слишком большой.' : 'Некорректный JSON.' });
  };
  app.use('/api', jsonError);

  // Windows Desktop Native Tray Launcher (.ps1) with WH_KEYBOARD_LL Ctrl + Win global hook & auto-paste
  app.get('/api/windows/launcher.ps1', (req, res) => {
    const origin = 'http://' + req.get('host');
    const targetUrl = origin + '/?desktop=1';

    const psContent = `# VoxFlow Windows Desktop Agent (Ctrl + Win Global Hook + Auto-Paste)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$TargetUrl = "${targetUrl}"
$BridgePort = 38421
$AllowedOrigin = ([uri]$TargetUrl).GetLeftPart([System.UriPartial]::Authority)

Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class VoxFlowWinHook {
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYUP = 0x0105;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;
    private const int VK_CONTROL = 0x11;
    private const int VK_LCONTROL = 0xA2;
    private const int VK_RCONTROL = 0xA3;

    private static LowLevelKeyboardProc _proc = HookCallback;
    private static IntPtr _hookID = IntPtr.Zero;
    private static bool _chordActive = false;
    private static bool _suppressWinUp = false;
    public static ConcurrentQueue<string> Events = new ConcurrentQueue<string>();

    public static void Install() {
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            _hookID = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, GetModuleHandle(curModule.ModuleName), 0);
        }
    }

    public static void Uninstall() {
        if (_hookID != IntPtr.Zero) {
            UnhookWindowsHookEx(_hookID);
            _hookID = IntPtr.Zero;
        }
    }

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int vkCode = Marshal.ReadInt32(lParam);
            bool isDown = (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN);
            bool isUp = (wParam == (IntPtr)WM_KEYUP || wParam == (IntPtr)WM_SYSKEYUP);
            bool ctrlDown = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
            bool winDown = ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0) || ((GetAsyncKeyState(VK_RWIN) & 0x8000) != 0);
            bool winKey = (vkCode == VK_LWIN || vkCode == VK_RWIN);
            bool ctrlKey = (vkCode == VK_LCONTROL || vkCode == VK_RCONTROL || vkCode == VK_CONTROL);

            if (isDown && ((winKey && ctrlDown) || (ctrlKey && winDown))) {
                if (!_chordActive) {
                    _chordActive = true;
                    Events.Enqueue("toggle");
                }
                if (winKey) {
                    _suppressWinUp = true;
                    return (IntPtr)1;
                }
            }
            if (isDown && _chordActive && winKey) {
                _suppressWinUp = true;
                return (IntPtr)1;
            }
            if (isUp && _chordActive && (winKey || ctrlKey)) {
                _chordActive = false;
                Events.Enqueue("release");
            }
            if (isUp && winKey && _suppressWinUp) {
                _suppressWinUp = false;
                return (IntPtr)1;
            }
        }
        return CallNextHookEx(_hookID, nCode, wParam, lParam);
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);
}
"@ -ReferencedAssemblies System.Windows.Forms

function Open-VoxFlowWindow {
    $profileRoot = Join-Path $env:LOCALAPPDATA "VoxFlow"
    $edgePaths = @(
        "$env:ProgramFiles (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe"
    )
    $chromePaths = @(
        "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
        "$env:ProgramFiles (x86)\\Google\\Chrome\\Application\\chrome.exe"
    )
    foreach ($p in $edgePaths) {
        if (Test-Path $p) {
            Start-Process $p -ArgumentList "--app=$TargetUrl", "--window-size=1140,780", "--user-data-dir=$profileRoot\\EdgeApp"
            return
        }
    }
    foreach ($p in $chromePaths) {
        if (Test-Path $p) {
            Start-Process $p -ArgumentList "--app=$TargetUrl", "--window-size=1140,780", "--user-data-dir=$profileRoot\\ChromeApp"
            return
        }
    }
    Start-Process $TargetUrl
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$BridgePort/")
$listener.Start()

$uiSync = [System.Threading.SynchronizationContext]::Current
if ($null -eq $uiSync) {
    $dummy = New-Object System.Windows.Forms.Control
    $null = $dummy.Handle
    $uiSync = [System.Threading.SynchronizationContext]::Current
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 35
$timer.Add_Tick({
    while ($listener.IsListening) {
        if ($null -eq $script:pendingContext) { $script:pendingContext = $listener.BeginGetContext($null, $null) }
        if (-not $script:pendingContext.AsyncWaitHandle.WaitOne(1)) { break }
        try {
            $request = $script:pendingContext
            $script:pendingContext = $null
            $ctx = $listener.EndGetContext($request)
            $req = $ctx.Request
            $resp = $ctx.Response
            if ($req.Headers["Origin"] -cne $AllowedOrigin) {
                $resp.StatusCode = 403
                $resp.Close()
                continue
            }
            $resp.Headers.Add("Access-Control-Allow-Origin", $AllowedOrigin)
            $resp.Headers.Add("Vary", "Origin")
            $resp.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            $resp.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
            $resp.Headers.Add("Access-Control-Allow-Private-Network", "true")

            if ($req.HttpMethod -eq "OPTIONS") {
                $resp.StatusCode = 204
                $resp.Close()
                continue
            }

            $bodyOut = '{"ok":true}'
            if ($req.Url.AbsolutePath -eq "/events" -and $req.HttpMethod -eq "GET") {
                $ev = ""
                if ([VoxFlowWinHook]::Events.TryDequeue([ref]$ev)) {
                    $bodyOut = '{"action":"' + $ev + '"}'
                } else {
                    $bodyOut = '{"action":"none"}'
                }
            } elseif ($req.Url.AbsolutePath -eq "/paste" -and $req.HttpMethod -eq "POST" -and
                     $req.ContentType -eq "application/json" -and $req.ContentLength64 -ge 0 -and
                     $req.ContentLength64 -le 262144) {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $rawJson = $reader.ReadToEnd()
                $parsed = $rawJson | ConvertFrom-Json
                if ($parsed.text) {
                    [System.Windows.Forms.Clipboard]::SetText([string]$parsed.text)
                    Start-Sleep -Milliseconds 60
                    [System.Windows.Forms.SendKeys]::SendWait("^v")
                }
                $bodyOut = '{"pasted":true}'
            }

            $bytes = [System.Text.Encoding]::UTF8.GetBytes($bodyOut)
            $resp.ContentType = "application/json; charset=utf-8"
            $resp.OutputStream.Write($bytes, 0, $bytes.Length)
            $resp.Close()
        } catch {
            # Ignore single request errors
        }
    }
})

[VoxFlowWinHook]::Install()

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = [System.Drawing.SystemIcons]::Information
$notifyIcon.Text = "VoxFlow (Ctrl + Win)"
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add("Открыть окно VoxFlow")
$openItem.Add_Click({ Open-VoxFlowWindow })
$toggleItem = $menu.Items.Add("Запись / Пауза (Ctrl + Win)")
$toggleItem.Add_Click({ [VoxFlowWinHook]::Events.Enqueue("toggle") })
$exitItem = $menu.Items.Add("Выход")
$exitItem.Add_Click({
    $timer.Stop()
    [VoxFlowWinHook]::Uninstall()
    $notifyIcon.Visible = $false
    $listener.Stop()
    [System.Windows.Forms.Application]::Exit()
})
$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.Add_DoubleClick({ Open-VoxFlowWindow })

Open-VoxFlowWindow
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="VoxFlow-Windows.ps1"');
    return res.send(`\uFEFF${psContent.replace(/\n/g, '\r\n')}`);
  });

  app.get('/api/windows/start.bat', (_req, res) => {
    const batContent = [
      '@echo off',
      'chcp 65001 >nul',
      'cd /d "%~dp0"',
      'powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0VoxFlow-Windows.ps1"',
      '',
    ].join('\r\n');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="Start-VoxFlow.bat"');
    return res.send(batContent);
  });

  app.get('/api/windows/electron-main.cjs', (_req, res) => {
    const electronMainPath = path.join(serverDir, 'electron', 'main.cjs');
    if (!fs.existsSync(electronMainPath)) {
      return res.status(404).json({ error: 'Electron файл не найден.' });
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="main.cjs"');
    return res.sendFile(electronMainPath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = process.env.VOXFLOW_DIST_DIR || path.join(serverDir, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '127.0.0.1', () => {
    const address = server.address();
    if (address && typeof address !== 'string') {
      console.log('VoxFlow server running at http://127.0.0.1:' + address.port);
    }
  });
}

startServer();
