import { Monitor, Moon, Sun } from 'lucide-react';
import type {
  DictationEngine,
  DictationEntry,
  DictationLanguage,
  FlowSettings,
  FlowStyle,
} from '../types/flow';
import {
  formatTimeSavedMinutes,
  getLanguageLabel,
  getStyleLabel,
} from '../utils/flowLogic';

interface WorkspaceSidebarProps {
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  history: DictationEntry[];
  geminiEnabled: boolean;
  onOpenWindows: () => void;
}

const STYLES: FlowStyle[] = ['clean', 'chat', 'email', 'list', 'raw'];
const ENGINES: { id: DictationEngine; label: string; hint: string }[] = [
  { id: 'hybrid', label: 'Гибрид: Стрим + AI', hint: 'Поток Edge, оформление в Gemini' },
  { id: 'instant', label: 'Быстрый стрим · без ключа', hint: 'Мгновенно в браузере' },
  { id: 'cloud', label: 'Облачный аудио', hint: 'Через серверный поток' },
];
const LANGUAGES: DictationLanguage[] = [
  'auto',
  'ru-RU',
  'en-US',
  'de-DE',
  'es-ES',
  'fr-FR',
];

export function WorkspaceSidebar({
  settings,
  onUpdateSettings,
  history,
  geminiEnabled,
  onOpenWindows,
}: WorkspaceSidebarProps) {
  const totalWords = history.reduce((acc, item) => acc + item.words, 0);
  const avgWpm =
    history.length > 0
      ? Math.round(
          history.reduce((acc, item) => acc + item.wpm, 0) / history.length,
        )
      : 0;
  const savedMinutes = formatTimeSavedMinutes(totalWords);

  return (
    <aside
      aria-label="Параметры потока"
      className="hidden lg:flex w-64 shrink-0 flex-col justify-between border-r border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="space-y-6">
        <section>
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Стиль текста
          </h2>
          <div className="mt-2.5 space-y-1">
            {STYLES.map((style) => {
              const active = settings.style === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => onUpdateSettings({ style })}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{getStyleLabel(style)}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
          <label
            htmlFor="sidebar-engine"
            className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
          >
            Онлайн-движок речи
          </label>
          <select
            id="sidebar-engine"
            value={geminiEnabled ? settings.engine : 'instant'}
            onChange={(e) =>
              onUpdateSettings({ engine: e.target.value as DictationEngine })
            }
            className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {ENGINES.map((eng) => (
              <option key={eng.id} value={eng.id} disabled={eng.id !== 'instant' && !geminiEnabled}>
                {eng.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {geminiEnabled ? ENGINES.find((e) => e.id === settings.engine)?.hint : 'Речь распознаёт Edge. Ключ Gemini не нужен.'}
          </p>
        </div>

        <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
          <label
            htmlFor="sidebar-lang"
            className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
          >
            Язык диктовки
          </label>
          <select
            id="sidebar-lang"
            value={settings.language}
            onChange={(e) =>
              onUpdateSettings({
                language: e.target.value as DictationLanguage,
              })
            }
            className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {getLanguageLabel(lang)}
              </option>
            ))}
          </select>
        </div>

        <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Статистика сессий
          </h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Слов</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {totalWords}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Средний темп</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {avgWpm} WPM
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Сэкономлено</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {savedMinutes} мин
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <button
          type="button"
          onClick={onOpenWindows}
          className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          <span>Приложение для Windows</span>
          <Monitor className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdateSettings({
              theme: settings.theme === 'dark' ? 'light' : 'dark',
            })
          }
          className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <span>
            {settings.theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
          </span>
          {settings.theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-slate-500" aria-hidden="true" />
          )}
        </button>
      </div>
    </aside>
  );
}
