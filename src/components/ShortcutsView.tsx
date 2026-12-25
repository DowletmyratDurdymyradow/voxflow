import { useEffect, useState } from 'react';
import { Keyboard, RotateCcw } from 'lucide-react';
import type {
  FlowSettings,
  HotkeyTargetMode,
  ShortcutConfig,
  TriggerMode,
} from '../types/flow';
import {
  DEFAULT_SHORTCUT,
  formatShortcut,
  shortcutFromKeyboardEvent,
} from '../utils/flowLogic';

interface ShortcutsViewProps {
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  embedded?: boolean;
}

export function ShortcutsView({
  settings,
  onUpdateSettings,
  embedded = false,
}: ShortcutsViewProps) {
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (!capturing) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setCapturing(false);
        return;
      }

      const parsed: ShortcutConfig | null = shortcutFromKeyboardEvent(e);
      if (!parsed) return;

      const isFunctionKey = /^F\d{1,2}$/.test(parsed.keyLabel);
      if (!parsed.ctrl && !parsed.alt && !parsed.meta && !isFunctionKey) {
        return;
      }

      onUpdateSettings({
        shortcut: parsed,
        ttsShortcut: parsed,
      });
      setCapturing(false);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [capturing, onUpdateSettings]);

  const shortcutLabel = formatShortcut(settings.shortcut);

  const content = (
    <>
      {!embedded && (
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Горячие клавиши и управление
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Шорткаты работают по физическому коду клавиши — одинаково надёжно в русской и английской раскладке.
          </p>
        </div>
      )}

      {/* Main Shortcut Binder */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Основная комбинация клавиш
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              По умолчанию — Ctrl + Win (поддерживаются сочетания вроде Ctrl + Win, Ctrl + K, Alt + Space).
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCapturing((prev) => !prev)}
              className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 font-mono text-sm font-semibold transition-colors whitespace-nowrap ${
                capturing
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
                  : 'border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Keyboard className="h-4 w-4" aria-hidden="true" />
              <span>
                {capturing
                  ? 'Нажмите комбинацию… (Esc — отмена)'
                  : shortcutLabel}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  shortcut: DEFAULT_SHORTCUT,
                  ttsShortcut: DEFAULT_SHORTCUT,
                })
              }
              aria-label="Сбросить комбинацию на Ctrl + Win"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Сбросить</span>
            </button>
          </div>
        </div>
      </section>

      {/* Trigger Mode (Toggle vs Push-to-Talk) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Режим нажатия при диктовке
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(
            [
              {
                id: 'toggle',
                title: 'Переключение (нажать старт / нажать стоп)',
                desc: `Нажмите ${shortcutLabel} один раз, продиктуйте текст и нажмите снова для вставки.`,
              },
              {
                id: 'hold',
                title: 'Push-to-Talk (удерживать клавишу)',
                desc: `Зажмите ${shortcutLabel} во время речи, отпустите клавишу — текст сразу вставится.`,
              },
            ] as { id: TriggerMode; title: string; desc: string }[]
          ).map((mode) => {
            const active = settings.triggerMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onUpdateSettings({ triggerMode: mode.id })}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                }`}
              >
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {mode.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {mode.desc}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Contextual Target Mode (Dictation vs TTS Playback) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Назначение комбинации {shortcutLabel}
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(
            [
              {
                id: 'contextual',
                title: 'Умный контекст',
                desc: 'На вкладке «Диктовка» запускает запись, а на вкладке «Озвучка» управляет Play / Паузой.',
              },
              {
                id: 'dictation-only',
                title: 'Только диктовка',
                desc: 'Всегда запускает или останавливает голосовой ввод текста.',
              },
              {
                id: 'tts-only',
                title: 'Только озвучка (Play/Пауза)',
                desc: 'Всегда ставит потоковое чтение текста на паузу или возобновляет его.',
              },
            ] as { id: HotkeyTargetMode; title: string; desc: string }[]
          ).map((item) => {
            const active = settings.hotkeyTargetMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  onUpdateSettings({ hotkeyTargetMode: item.id })
                }
                className={`rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                }`}
              >
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {item.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {item.desc}
                </p>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={settings.soundFeedback}
              onChange={(e) =>
                onUpdateSettings({ soundFeedback: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>Звуковой сигнал начала и окончания диктовки</span>
          </label>

          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {settings.theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
          </button>
        </div>
      </section>
    </>
  );

  if (embedded) {
    return <div className="flex flex-col gap-6">{content}</div>;
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 pb-24 pt-6 sm:px-8">
      {content}
    </div>
  );
}
