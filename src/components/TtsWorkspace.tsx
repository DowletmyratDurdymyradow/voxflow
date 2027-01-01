import {
  Download,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  FlowSettings,
  GeminiVoiceName,
  ShortcutConfig,
  TtsEngine,
  TtsPhase,
} from '../types/flow';
import type { BrowserVoiceOption } from '../hooks/useTtsEngine';
import { formatShortcut, TTS_DEMO_TEXT } from '../utils/flowLogic';

interface TtsWorkspaceProps {
  text: string;
  onChangeText: (next: string) => void;
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  ttsPhase: TtsPhase;
  chunks: string[];
  activeChunkIndex: number;
  browserVoices: BrowserVoiceOption[];
  selectedVoiceURI: string;
  onSelectVoiceURI: (uri: string) => void;
  error: string | null;
  onClearError: () => void;
  downloadingWav: boolean;
  geminiEnabled: boolean;
  onPlay: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onDownloadWav: () => void;
  shortcut: ShortcutConfig;
}

const GEMINI_VOICES: { id: GeminiVoiceName; label: string }[] = [
  { id: 'Kore', label: 'Kore — сбалансированный' },
  { id: 'Puck', label: 'Puck — энергичный' },
  { id: 'Charon', label: 'Charon — глубокий' },
  { id: 'Fenrir', label: 'Fenrir — выразительный' },
  { id: 'Zephyr', label: 'Zephyr — мягкий' },
];

export function TtsWorkspace({
  text,
  onChangeText,
  settings,
  onUpdateSettings,
  ttsPhase,
  chunks,
  activeChunkIndex,
  browserVoices,
  selectedVoiceURI,
  onSelectVoiceURI,
  error,
  onClearError,
  downloadingWav,
  geminiEnabled,
  onPlay,
  onPause,
  onResume,
  onStop,
  onDownloadWav,
  shortcut,
}: TtsWorkspaceProps) {
  const shortcutLabel = formatShortcut(shortcut);

  const handlePrimaryTtsClick = () => {
    if (ttsPhase === 'playing') {
      onPause();
    } else if (ttsPhase === 'paused') {
      onResume();
    } else if (ttsPhase === 'idle') {
      onPlay();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 pb-24 pt-6 sm:px-8">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-xl">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Потоковая озвучка текста
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Онлайн-синтез речи без локальных моделей. Управляйте паузой и возобновлением через{' '}
            <kbd className="whitespace-nowrap rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              {shortcutLabel}
            </kbd>{' '}
            и остановкой через{' '}
            <kbd className="whitespace-nowrap rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              Esc
            </kbd>
            .
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0 dark:text-slate-400">
          <span>
            {ttsPhase === 'playing'
              ? 'Воспроизводится'
              : ttsPhase === 'paused'
                ? 'На паузе'
                : ttsPhase === 'loading'
                  ? 'Буферизация потока'
                  : 'Готово к озвучке'}
          </span>
          {chunks.length > 0 && activeChunkIndex >= 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                Фрагмент {activeChunkIndex + 1}/{chunks.length}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Streaming Engine & Voice Controls */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <label
            htmlFor="tts-engine-select"
            className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
          >
            Онлайн-движок TTS
          </label>
          <select
            id="tts-engine-select"
            value={geminiEnabled ? settings.ttsEngine : 'stream-browser'}
            onChange={(e) => {
              onStop();
              onUpdateSettings({ ttsEngine: e.target.value as TtsEngine });
            }}
            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="stream-browser">Онлайн-поток браузера</option>
            <option value="gemini-stream" disabled={!geminiEnabled}>Нейро-поток (Gemini TTS)</option>
          </select>
        </div>

        <div>
          {geminiEnabled && settings.ttsEngine === 'gemini-stream' ? (
            <>
              <label
                htmlFor="tts-gemini-voice"
                className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
              >
                Нейроголос
              </label>
              <select
                id="tts-gemini-voice"
                value={settings.geminiVoice}
                onChange={(e) =>
                  onUpdateSettings({
                    geminiVoice: e.target.value as GeminiVoiceName,
                  })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {GEMINI_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <label
                htmlFor="tts-browser-voice"
                className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
              >
                Голос потока
              </label>
              <select
                id="tts-browser-voice"
                value={selectedVoiceURI}
                onChange={(e) => onSelectVoiceURI(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {browserVoices.length === 0 ? (
                  <option value="">Системный голос по умолчанию</option>
                ) : (
                  browserVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))
                )}
              </select>
            </>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <label htmlFor="tts-rate">Скорость</label>
            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
              {settings.ttsRate.toFixed(2)}x
            </span>
          </div>
          <input
            id="tts-rate"
            type="range"
            min={0.75}
            max={1.75}
            step={0.05}
            value={settings.ttsRate}
            onChange={(e) =>
              onUpdateSettings({ ttsRate: parseFloat(e.target.value) })
            }
            className="mt-3 w-full accent-blue-600"
          />
        </div>

        <div>
          {geminiEnabled && settings.ttsEngine === 'gemini-stream' ? (
            <>
              <label
                htmlFor="tts-style-hint"
                className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
              >
                Манера чтения
              </label>
              <input
                id="tts-style-hint"
                type="text"
                value={settings.ttsStyleHint}
                onChange={(e) =>
                  onUpdateSettings({ ttsStyleHint: e.target.value })
                }
                placeholder="Например: спокойный диктор"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <label htmlFor="tts-pitch">Высота тона</label>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {settings.ttsPitch.toFixed(2)}
                </span>
              </div>
              <input
                id="tts-pitch"
                type="range"
                min={0.8}
                max={1.2}
                step={0.05}
                value={settings.ttsPitch}
                onChange={(e) =>
                  onUpdateSettings({ ttsPitch: parseFloat(e.target.value) })
                }
                className="mt-3 w-full accent-blue-600"
              />
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={onClearError}
            className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium hover:bg-red-100 self-start sm:self-auto dark:border-red-800 dark:hover:bg-red-900/50"
          >
            Закрыть
          </button>
        </div>
      )}

      {/* Text Input + Controls */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrimaryTtsClick}
              disabled={!text.trim() || ttsPhase === 'loading'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-45 whitespace-nowrap"
            >
              {ttsPhase === 'loading' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Запуск потока…</span>
                </>
              ) : ttsPhase === 'playing' ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Пауза ({shortcutLabel})</span>
                </>
              ) : ttsPhase === 'paused' ? (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Возобновить ({shortcutLabel})</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Воспроизвести ({shortcutLabel})</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onStop}
              disabled={ttsPhase === 'idle'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Стоп</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDownloadWav}
              disabled={!text.trim() || downloadingWav}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {downloadingWav ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Скачать WAV</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeText(TTS_DEMO_TEXT)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Демо-текст</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onStop();
                onChangeText('');
              }}
              disabled={!text}
              aria-label="Очистить текст озвучки"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 whitespace-nowrap dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Очистить</span>
            </button>
          </div>
        </div>

        <textarea
          aria-label="Текст для потокового воспроизведения"
          value={text}
          onChange={(e) => onChangeText(e.target.value)}
          placeholder="Вставьте статью, заметку или письмо для потокового воспроизведения вслух…"
          className="min-h-[240px] w-full flex-1 resize-none bg-transparent p-5 text-[15px] leading-[1.7] text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
        />

        {chunks.length > 0 && ttsPhase !== 'idle' && (
          <div className="border-t border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Поток чтения по фрагментам
            </p>
            <div className="mt-2.5 space-y-1.5">
              {chunks.map((chunk, idx) => {
                const isCurrent = idx === activeChunkIndex;
                return (
                  <p
                    key={idx}
                    className={`rounded-lg px-3 py-2 text-sm leading-relaxed transition-colors ${
                      isCurrent
                        ? 'bg-blue-50 font-medium text-blue-950 dark:bg-blue-950/60 dark:text-blue-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {chunk}
                  </p>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
