import { Check, Loader2, Mic, Pause, Play, Square, X } from 'lucide-react';
import type {
  AppTab,
  ShortcutConfig,
  TriggerMode,
  TtsPhase,
} from '../types/flow';
import type { EnginePhase } from '../hooks/useDictationEngine';
import { formatDuration, formatShortcut } from '../utils/flowLogic';

interface FlowHudBarProps {
  activeTab: AppTab;
  dictationPhase: EnginePhase;
  ttsPhase: TtsPhase;
  elapsedMs: number;
  interimText: string;
  audioLevels: number[];
  shortcut: ShortcutConfig;
  triggerMode: TriggerMode;
  onStartDictation: () => void;
  onStopDictation: () => void;
  onCancelDictation: () => void;
  onTtsToggle: () => void;
  onTtsStop: () => void;
}

export function FlowHudBar({
  activeTab,
  dictationPhase,
  ttsPhase,
  elapsedMs,
  interimText,
  audioLevels,
  shortcut,
  triggerMode,
  onStartDictation,
  onStopDictation,
  onCancelDictation,
  onTtsToggle,
  onTtsStop,
}: FlowHudBarProps) {
  const shortcutLabel = formatShortcut(shortcut);
  const showTtsHud =
    dictationPhase === 'idle' &&
    (activeTab === 'tts' || ttsPhase !== 'idle');

  const isIdleBoth = dictationPhase === 'idle' && ttsPhase === 'idle';

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-4 z-30 justify-center px-4 lg:pl-64 ${
        isIdleBoth ? 'hidden md:flex' : 'flex'
      }`}
    >
      <div
        data-testid="flow-hud"
        className="pointer-events-auto flex w-full max-w-2xl items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-lg backdrop-blur-md dark:border-slate-700 dark:bg-slate-900/95"
      >
        {dictationPhase === 'listening' && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div
                aria-hidden="true"
                className="flex h-7 items-center gap-0.5 shrink-0"
              >
                {audioLevels.slice(0, 14).map((lvl, idx) => (
                  <span
                    key={idx}
                    style={{ height: `${Math.round(Math.max(4, lvl * 24))}px` }}
                    className="w-1 rounded-full bg-blue-600 transition-[height] duration-75 dark:bg-blue-400"
                  />
                ))}
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-800 shrink-0 dark:text-slate-100">
                {formatDuration(elapsedMs)}
              </span>
              <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                {interimText || 'Слушаю… говорите естественно'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onCancelDictation}
                aria-label="Отменить диктовку"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Esc</span>
              </button>
              <button
                type="button"
                onClick={onStopDictation}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Готово</span>
              </button>
            </div>
          </>
        )}

        {dictationPhase === 'processing' && (
          <div className="flex w-full items-center justify-center gap-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
            <span>Обработка Flow: очистка текста и пунктуация…</span>
          </div>
        )}

        {showTtsHud && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="text-xs font-medium text-slate-700 truncate dark:text-slate-200">
                {ttsPhase === 'playing'
                  ? 'Идёт потоковое воспроизведение'
                  : ttsPhase === 'paused'
                    ? 'Воспроизведение на паузе'
                    : ttsPhase === 'loading'
                      ? 'Загрузка аудиопотока…'
                      : 'Потоковая озвучка готова'}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <kbd className="hidden sm:inline rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {shortcutLabel}
              </kbd>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {ttsPhase !== 'idle' && (
                <button
                  type="button"
                  onClick={onTtsStop}
                  aria-label="Остановить воспроизведение"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Стоп</span>
                </button>
              )}
              <button
                type="button"
                onClick={onTtsToggle}
                disabled={ttsPhase === 'loading'}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                {ttsPhase === 'playing' ? (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Пауза</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{ttsPhase === 'paused' ? 'Продолжить' : 'Озвучить'}</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {dictationPhase === 'idle' && !showTtsHud && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <kbd className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                {shortcutLabel}
              </kbd>
              <span className="truncate">
                {triggerMode === 'hold'
                  ? 'Удерживайте для диктовки'
                  : 'Нажмите, чтобы начать диктовку'}
              </span>
            </div>
            <button
              type="button"
              onClick={onStartDictation}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Говорить</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
