import { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  DictationEngine,
  DictationLanguage,
  FlowSettings,
  FlowStyle,
  ShortcutConfig,
} from '../types/flow';
import type { EnginePhase } from '../hooks/useDictationEngine';
import {
  computeDictationStats,
  DEMO_SAMPLES,
  formatShortcut,
  getBridgeBaseUrl,
  getLanguageLabel,
  getStyleLabel,
} from '../utils/flowLogic';

interface EditorWorkspaceProps {
  text: string;
  onChangeText: (next: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  phase: EnginePhase;
  error: string | null;
  micBlocked?: boolean;
  onClearError: () => void;
  onRetryMic: () => void;
  onRunDemo: (rawText: string, durationMs: number) => void;
  onPolishCurrentText: () => void;
  onUploadAudio: (file: File) => void;
  geminiEnabled: boolean;
  onSendToTts: () => void;
  shortcut: ShortcutConfig;
  lastSavedToast: string | null;
}

const STYLES: FlowStyle[] = ['clean', 'chat', 'email', 'list', 'raw'];
const ENGINES: { id: DictationEngine; label: string }[] = [
  { id: 'hybrid', label: 'Гибрид: Стрим + AI' },
  { id: 'instant', label: 'Быстрый стрим · без ключа' },
  { id: 'cloud', label: 'Облачный аудио' },
];
const LANGUAGES: DictationLanguage[] = [
  'auto',
  'ru-RU',
  'en-US',
  'de-DE',
  'es-ES',
  'fr-FR',
];

export function EditorWorkspace({
  text,
  onChangeText,
  textareaRef,
  settings,
  onUpdateSettings,
  phase,
  error,
  micBlocked = false,
  onClearError,
  onRetryMic,
  onRunDemo,
  onPolishCurrentText,
  onUploadAudio,
  geminiEnabled,
  onSendToTts,
  shortcut,
  lastSavedToast,
}: EditorWorkspaceProps) {
  const [copied, setCopied] = useState(false);
  const [copiedSettingsUrl, setCopiedSettingsUrl] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isUnlockMicMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('unlock_mic') === '1';

  const stats = computeDictationStats(text, 60000);
  const shortcutLabel = formatShortcut(shortcut);

  const edgeSiteSettingsUrl = `edge://settings/content/siteDetails?site=${encodeURIComponent(
    typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000',
  )}`;

  const handleOpenEdgeMicWindow = async () => {
    try {
      await fetch(`${getBridgeBaseUrl()}/mic-settings`, { method: 'POST' });
    } catch {
      // Fallback if opened directly in browser without desktop host
    }
  };

  const handleCopyEdgeSettingsAndOpenTab = async () => {
    try {
      await navigator.clipboard.writeText(edgeSiteSettingsUrl);
      setCopiedSettingsUrl(true);
      window.setTimeout(() => setCopiedSettingsUrl(false), 3000);
    } catch {
      // ignore
    }
    try {
      await fetch(`${getBridgeBaseUrl()}/new-tab`, { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleOpenWindowsMicSettings = async () => {
    try {
      await fetch(`${getBridgeBaseUrl()}/win-mic-settings`, { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleCopy = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback if clipboard denied
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 pb-24 pt-6 sm:px-8">
      {isUnlockMicMode && micBlocked && (
        <div
          role="status"
          className="rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 text-sm text-blue-950 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-100"
        >
          <p className="font-semibold">
            ↖ Нажмите значок замка или перечёркнутого микрофона слева от адреса в верхней строке Edge
          </p>
          <p className="mt-1 text-xs leading-relaxed text-blue-900/90 dark:text-blue-200/90">
            В открывшемся меню выберите <strong>Микрофон → Разрешить</strong>, затем вернитесь в VoxFlow или нажмите «Повторить проверку» ниже.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-xl">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Онлайн-диктовка
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Нажмите{' '}
            <kbd className="whitespace-nowrap rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              {shortcutLabel}
            </kbd>{' '}
            в любой раскладке, чтобы диктовать и автоматически очищать текст от слов-паразитов.
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0 dark:text-slate-400">
          <span>{stats.words} слов</span>
          <span aria-hidden="true">·</span>
          <span>{stats.chars} знаков</span>
          {lastSavedToast && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-blue-600 dark:text-blue-400">
                {lastSavedToast}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Compact controls row for mobile/tablet (< lg) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:hidden">
        <select
          aria-label="Стиль текста"
          value={settings.style}
          onChange={(e) =>
            onUpdateSettings({ style: e.target.value as FlowStyle })
          }
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {STYLES.map((st) => (
            <option key={st} value={st}>
              {getStyleLabel(st)}
            </option>
          ))}
        </select>

        <select
          aria-label="Онлайн-движок речи"
          value={geminiEnabled ? settings.engine : 'instant'}
          onChange={(e) =>
            onUpdateSettings({ engine: e.target.value as DictationEngine })
          }
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {ENGINES.map((eng) => (
            <option key={eng.id} value={eng.id} disabled={eng.id !== 'instant' && !geminiEnabled}>
              {eng.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Язык диктовки"
          value={settings.language}
          onChange={(e) =>
            onUpdateSettings({
              language: e.target.value as DictationLanguage,
            })
          }
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {LANGUAGES.map((lang) => (
            <option key={lang} value={lang}>
              {getLanguageLabel(lang)}
            </option>
          ))}
        </select>
      </div>

      {(error || micBlocked) && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <p className="leading-relaxed">
            {error ||
              'Доступ к микрофону для этого окна сейчас заблокирован в Edge. Откройте окно с адресной строкой, нажмите на значок замка слева от адреса 127.0.0.1:3000 и переключите «Микрофон» на «Разрешить».'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {micBlocked ? (
              <>
                <button
                  type="button"
                  onClick={handleOpenEdgeMicWindow}
                  className="rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                >
                  Разрешить микрофон в Edge
                </button>
                <button
                  type="button"
                  onClick={onRetryMic}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  Повторить проверку
                </button>
                <button
                  type="button"
                  onClick={handleCopyEdgeSettingsAndOpenTab}
                  className="rounded-lg border border-amber-300 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  {copiedSettingsUrl
                    ? 'Ссылка скопирована (Ctrl+V в новой вкладке)'
                    : 'Скопировать ссылку настроек Edge'}
                </button>
                <button
                  type="button"
                  onClick={handleOpenWindowsMicSettings}
                  className="rounded-lg border border-amber-300 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  Микрофон Windows
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClearError();
                  onRunDemo(DEMO_SAMPLES[0].rawText, DEMO_SAMPLES[0].durationMs);
                }}
                className="rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                Проверить на демо-фразе
              </button>
            )}
            <button
              type="button"
              onClick={onClearError}
              className="rounded-lg border border-amber-300 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/50"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}

      {/* Main Editor Surface */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onPolishCurrentText}
              disabled={!text.trim() || phase !== 'idle'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{geminiEnabled && settings.engine !== 'instant' ? 'Оформить в Gemini' : 'Применить словарь'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={phase !== 'idle' || !geminiEnabled || settings.engine === 'instant'}
              title="Для расшифровки файла включите Gemini и выберите облачный режим"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Аудиофайл → Gemini</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/wav,audio/mpeg,audio/ogg,audio/flac,audio/mp4,audio/webm,audio/aac,audio/aiff,.m4a"
              aria-label="Загрузить аудиофайл для расшифровки"
              disabled={!geminiEnabled || settings.engine === 'instant'}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onUploadAudio(file);
                  e.target.value = '';
                }
              }}
            />

            <button
              type="button"
              onClick={onSendToTts}
              disabled={!text.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Озвучить</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none dark:text-slate-300">
              <input
                type="checkbox"
                checked={settings.autoCopy}
                onChange={(e) =>
                  onUpdateSettings({ autoCopy: e.target.checked })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span className="whitespace-nowrap">Автокопирование</span>
            </label>

            <button
              type="button"
              onClick={handleCopy}
              disabled={!text.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Копировать</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeText('')}
              disabled={!text}
              aria-label="Очистить редактор"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 whitespace-nowrap dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Очистить</span>
            </button>
          </div>
        </div>

        <textarea
          ref={textareaRef}
          aria-label="Поле диктовки"
          value={text}
          onChange={(e) => onChangeText(e.target.value)}
          placeholder={`Нажмите ${shortcutLabel} и начните говорить — текст появится прямо здесь. Также можно вставить сырой текст или протестировать демо-диктовку ниже.`}
          className="min-h-[340px] w-full flex-1 resize-none bg-transparent p-5 text-[15px] leading-[1.7] text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
        />

        {!text.trim() && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Быстрый тест Flow-обработки без микрофона:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {DEMO_SAMPLES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={phase !== 'idle'}
                  onClick={() => onRunDemo(sample.rawText, sample.durationMs)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-blue-300"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{sample.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
