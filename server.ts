import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const serverDir =
  typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 3000);

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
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
    'You are VoxFlow, an ultra-fast voice dictation post-processor (like Wispr Flow).',
    styleRule[style] || styleRule.clean,
    dictRule,
    langRule,
    'Return ONLY the final formatted text. Do not add explanations, quotes, markdown fences, or commentary.',
  ].join('\n');
}

function extractReadableError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const msg = error.message || fallback;
  if (msg.startsWith('{')) {
    try {
      const outer = JSON.parse(msg) as { error?: { message?: string } };
      const inner = outer?.error?.message;
      if (typeof inner === 'string') {
        if (inner.startsWith('{')) {
          const nested = JSON.parse(inner) as { error?: { message?: string } };
          if (nested?.error?.message) return nested.error.message;
        }
        return inner;
      }
    } catch {
      // fall through
    }
  }
  if (msg.includes('User location is not supported')) {
    return 'Google Gemini API отклонил запрос для вашего региона («User location is not supported»). Для облачной ИИ-обработки Gemini включите VPN, либо используйте режим окна Microsoft Edge (Start-VoxFlow.bat во вкладке Windows) для бесплатного браузерного потока и нейро-озвучки.';
  }
  return msg;
}

async function generateWithFallbackModels(
  ai: GoogleGenAI,
  models: string[],
  buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
) {
  let lastError: unknown = null;
  for (const model of models) {
    try {
      return await ai.models.generateContent(buildParams(model));
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('Не удалось получить ответ от Gemini API.');
}

async function polishTextWithGemini(
  ai: GoogleGenAI,
  rawText: string,
  style: string,
  language: string,
  dictionary: string[],
): Promise<string> {
  if (!rawText.trim()) return '';
  if (style === 'raw') return rawText.trim();

  const response = await generateWithFallbackModels(
    ai,
    ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-4-hydrogen'],
    (model) => ({
      model,
      contents: rawText,
      config: {
        systemInstruction: buildPolishSystemInstruction(style, language, dictionary),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    }),
  );
  return (response.text ?? rawText).trim();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'voxflow',
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
      ),
    });
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType = 'audio/webm',
        language = 'auto',
        style = 'clean',
        dictionary = [],
      } = req.body ?? {};

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        return res.status(400).json({ error: 'Аудиоданные не переданы.' });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY не задан на сервере. Добавьте ключ в Secrets или используйте режим «Быстрый стрим».',
        });
      }

      const cleanMime = String(mimeType).split(';')[0].trim() || 'audio/webm';
      const dictHint =
        Array.isArray(dictionary) && dictionary.length > 0
          ? ` Pay attention to these terms: ${dictionary.slice(0, 40).join(', ')}.`
          : '';
      const langHint =
        language && language !== 'auto'
          ? ` The audio is primarily in language ${language}.`
          : '';

      let rawText = '';
      let transcribeSucceeded = false;

      // Primary: dedicated Gemini 3.5 Transcribe via Interactions API
      try {
        const interactionsApi = (
          ai as unknown as {
            interactions?: {
              create?: (req: Record<string, unknown>) => Promise<{
                output_text?: string;
                outputs?: Array<{ text?: string }>;
              }>;
            };
          }
        ).interactions;
        if (interactionsApi?.create) {
          const transcriptionConfig: Record<string, unknown> = {};
          if (language && language !== 'auto') {
            transcriptionConfig.language_codes = [language];
          }
          if (Array.isArray(dictionary) && dictionary.length > 0) {
            transcriptionConfig.custom_vocabulary = dictionary.slice(0, 100);
          }
          const interaction = await interactionsApi.create({
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audioBase64,
                mime_type: cleanMime,
              },
            ],
            ...(Object.keys(transcriptionConfig).length > 0
              ? { generation_config: { transcription_config: transcriptionConfig } }
              : {}),
          });
          rawText = (
            interaction.output_text ||
            interaction.outputs?.map((o) => o.text || '').join(' ') ||
            ''
          ).trim();
          transcribeSucceeded = true;
        }
      } catch {
        // Fall through to multimodal generateContent models below
      }

      if (!transcribeSucceeded) {
        const transcribeResponse = await generateWithFallbackModels(
          ai,
          ['gemini-3.8-flash', 'gemini-3.6-flash'],
          (model) => ({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
                {
                  text: `Transcribe the spoken audio verbatim into text.${langHint}${dictHint} Return only the transcribed speech without timestamps or extra labels. If there is no speech, return an empty string.`,
                },
              ],
            },
          }),
        );
        rawText = (transcribeResponse.text ?? '').trim();
      }
      if (!rawText) {
        return res.json({ rawText: '', formattedText: '' });
      }

      const formattedText =
        style === 'raw'
          ? rawText
          : await polishTextWithGemini(
              ai,
              rawText,
              style,
              language,
              Array.isArray(dictionary) ? dictionary : [],
            );

      return res.json({ rawText, formattedText });
    } catch (error) {
      const message = extractReadableError(error, 'Ошибка транскрибации аудио.');
      console.error('[/api/transcribe] error:', error);
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/polish', async (req, res) => {
    try {
      const {
        rawText,
        style = 'clean',
        language = 'auto',
        dictionary = [],
      } = req.body ?? {};

      if (typeof rawText !== 'string' || !rawText.trim()) {
        return res.status(400).json({ error: 'Текст для обработки пуст.' });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY не задан на сервере. Используется локальная базовая очистка текста.',
        });
      }

      const formattedText = await polishTextWithGemini(
        ai,
        rawText,
        style,
        language,
        Array.isArray(dictionary) ? dictionary : [],
      );

      return res.json({ formattedText });
    } catch (error) {
      const message = extractReadableError(error, 'Ошибка обработки текста.');
      console.error('[/api/polish] error:', error);
      return res.status(500).json({ error: message });
    }
  });

  // Streaming Text-to-Speech (raw 24kHz PCM chunks via NDJSON)
  app.post('/api/tts/stream', async (req, res) => {
    try {
      const {
        text,
        voiceName = 'Kore',
        styleHint = 'Clear, natural announcer',
      } = req.body ?? {};

      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Введите текст для озвучивания.' });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY не задан на сервере. Используйте онлайн-поток браузера.',
        });
      }

      const client = ai;
      const aiAlpha = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          apiVersion: 'v1alpha',
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      const attempts: Array<() => ReturnType<typeof client.models.generateContentStream>> = [
        () =>
          aiAlpha.models.generateContentStream({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: text.trim(),
                    speechMetadata: {
                      style: styleHint || 'Clear, natural announcer',
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          }),
        () =>
          client.models.generateContentStream({
            model: 'gemini-2.5-flash-preview-tts',
            contents: [{ role: 'user', parts: [{ text: text.trim() }] }],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          }),
      ];

      let responseStream: Awaited<ReturnType<typeof client.models.generateContentStream>> | null = null;
      let lastError: unknown = null;
      for (const attempt of attempts) {
        try {
          responseStream = await attempt();
          break;
        } catch (err) {
          lastError = err;
        }
      }

      if (!responseStream) {
        throw lastError ?? new Error('Не удалось запустить поток озвучки.');
      }

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      for await (const chunk of responseStream) {
        const data = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (data) {
          res.write(`${JSON.stringify({ pcmBase64: data })}\n`);
        }
      }
      res.write(`${JSON.stringify({ done: true })}\n`);
      res.end();
    } catch (error) {
      const message = extractReadableError(
        error,
        'Ошибка потокового синтеза речи.',
      );
      console.error('[/api/tts/stream] error:', error);
      if (!res.headersSent) {
        return res.status(500).json({ error: message });
      }
      res.write(`${JSON.stringify({ error: message })}\n`);
      res.end();
    }
  });

  // Unary Text-to-Speech (complete WAV file for instant download or playback)
  app.post('/api/tts', async (req, res) => {
    try {
      const {
        text,
        voiceName = 'Kore',
        styleHint = 'Clear, natural announcer',
      } = req.body ?? {};

      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Введите текст для озвучивания.' });
      }

      const ai = createGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY не задан на сервере. Используйте онлайн-поток браузера.',
        });
      }

      const aiAlpha = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          apiVersion: 'v1alpha',
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      let response;
      try {
        response = await aiAlpha.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: text.trim(),
                  speechMetadata: {
                    style: styleHint || 'Clear, natural announcer',
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });
      } catch {
        response = await ai.models.generateContent({
          model: 'gemini-2.5-flash-preview-tts',
          contents: [{ role: 'user', parts: [{ text: text.trim() }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });
      }

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return res.status(500).json({ error: 'Аудио не было сгенерировано.' });
      }

      return res.json({ wavBase64: base64Audio, mimeType: 'audio/wav' });
    } catch (error) {
      const message = extractReadableError(error, 'Ошибка генерации аудио.');
      console.error('[/api/tts] error:', error);
      return res.status(500).json({ error: message });
    }
  });

  // Windows Desktop Native Tray Launcher (.ps1) with WH_KEYBOARD_LL Ctrl + Win global hook & auto-paste
  app.get('/api/windows/launcher.ps1', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = req.get('host') || `localhost:${PORT}`;
    const envAppUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL
        : `${proto}://${host}`;
    const targetUrl = `${envAppUrl.replace(/\/$/, '')}/?desktop=1`;

    const psContent = `# VoxFlow Windows Desktop Agent (Ctrl + Win Global Hook + Auto-Paste)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$TargetUrl = "${targetUrl}"
$BridgePort = 38421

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
        $asyncRes = $listener.BeginGetContext($null, $null)
        if (-not $asyncRes.AsyncWaitHandle.WaitOne(1)) { break }
        try {
            $ctx = $listener.EndGetContext($asyncRes)
            $req = $ctx.Request
            $resp = $ctx.Response
            $resp.Headers.Add("Access-Control-Allow-Origin", "*")
            $resp.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            $resp.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
            $resp.Headers.Add("Access-Control-Allow-Private-Network", "true")

            if ($req.HttpMethod -eq "OPTIONS") {
                $resp.StatusCode = 204
                $resp.Close()
                continue
            }

            $bodyOut = '{"ok":true}'
            if ($req.Url.AbsolutePath -eq "/events") {
                $ev = ""
                if ([VoxFlowWinHook]::Events.TryDequeue([ref]$ev)) {
                    $bodyOut = '{"action":"' + $ev + '"}'
                } else {
                    $bodyOut = '{"action":"none"}'
                }
            } elseif ($req.Url.AbsolutePath -eq "/paste" -and $req.HttpMethod -eq "POST") {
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

  const HOST = process.env.HOST || '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`VoxFlow server running at http://${HOST}:${PORT}`);
  });
}

startServer();
