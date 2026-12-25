import { Mic, Pause, Play, Square } from 'lucide-react';
import type { AppTab, ShortcutConfig, TtsPhase } from '../types/flow';
import type { EnginePhase } from '../hooks/useDictationEngine';
import { formatShortcut } from '../utils/flowLogic';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  dictationPhase: EnginePhase;
  ttsPhase: TtsPhase;
  shortcut: ShortcutConfig;
  onPrimaryAction: () => void;
}

const NAV_ITEMS: { id: AppTab; label: string }[] = [
  { id: 'dictation', label: 'Диктовка' },
  { id: 'tts', label: 'Озвучка' },
  { id: 'history', label: 'История' },
  { id: 'dictionary', label: 'Словарь' },
  { id: 'windows', label: 'Windows' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  dictationPhase,
  ttsPhase,
  shortcut,
  onPrimaryAction,
}: TopBarProps) {
  const shortcutLabel = formatShortcut(shortcut);

  const isListening = dictationPhase === 'listening';
  const isProcessing = dictationPhase === 'processing';
  const isTtsMode = activeTab === 'tts' && dictationPhase === 'idle';

  let buttonText = `Начать запись · ${shortcutLabel}`;
  let buttonTone =
    'bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600';
  let ButtonIcon = Mic;

  if (isListening) {
    buttonText = `Остановить · ${shortcutLabel}`;
    buttonTone = 'bg-red-600 text-white hover:bg-red-700';
    ButtonIcon = Square;
  } else if (isProcessing) {
    buttonText = 'Обработка…';
    buttonTone = 'bg-slate-800 text-white dark:bg-slate-700';
  } else if (isTtsMode) {
    if (ttsPhase === 'playing') {
      buttonText = `Пауза · ${shortcutLabel}`;
      buttonTone = 'bg-amber-600 text-white hover:bg-amber-700';
      ButtonIcon = Pause;
    } else if (ttsPhase === 'paused') {
      buttonText = `Продолжить · ${shortcutLabel}`;
      buttonTone = 'bg-blue-600 text-white hover:bg-blue-700';
      ButtonIcon = Play;
    } else if (ttsPhase === 'loading') {
      buttonText = 'Подключение…';
      buttonTone = 'bg-slate-800 text-white dark:bg-slate-700';
      ButtonIcon = Play;
    } else {
      buttonText = `Озвучить · ${shortcutLabel}`;
      ButtonIcon = Play;
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-6">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('dictation');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100"
        >
          VoxFlow
        </a>

        <nav
          aria-label="Основная навигация"
          className="hidden md:flex items-center gap-6"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-sm ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onPrimaryAction}
            disabled={isProcessing || (isTtsMode && ttsPhase === 'loading')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-60 ${buttonTone}`}
          >
            <ButtonIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{buttonText}</span>
          </button>
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Мобильная навигация"
        className="flex md:hidden items-center justify-between gap-1 border-t border-slate-100 px-2 py-1 dark:border-slate-800"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
