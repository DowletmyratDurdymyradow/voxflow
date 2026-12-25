import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Copy, Search, Trash2, Volume2 } from 'lucide-react';
import type { DictationEntry, FlowStyle } from '../types/flow';
import { formatDuration, getStyleLabel } from '../utils/flowLogic';

interface HistoryViewProps {
  history: DictationEntry[];
  onInsertEntry: (text: string) => void;
  onSendToTts: (text: string) => void;
  onDeleteEntry: (id: string) => void;
  onClearHistory: () => void;
  onStartDictation: () => void;
}

export function HistoryView({
  history,
  onInsertEntry,
  onSendToTts,
  onDeleteEntry,
  onClearHistory,
  onStartDictation,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [styleFilter, setStyleFilter] = useState<'all' | FlowStyle>('all');
  const [showRawIds, setShowRawIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((entry) => {
      if (styleFilter !== 'all' && entry.style !== styleFilter) return false;
      if (!q) return true;
      return (
        entry.formattedText.toLowerCase().includes(q) ||
        entry.rawText.toLowerCase().includes(q)
      );
    });
  }, [history, query, styleFilter]);

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 pb-24 pt-6 sm:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            История диктовок
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Все записи сохраняются локально в браузере. Можно сравнить исходную речь и обработанный результат.
          </p>
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="self-start rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Очистить историю
          </button>
        )}
      </div>

      {history.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Поиск по истории диктовок"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по тексту диктовок…"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div
            role="group"
            aria-label="Фильтр по стилю"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
          >
            {(['all', 'clean', 'chat', 'email', 'list'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStyleFilter(st)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  styleFilter === st
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {st === 'all' ? 'Все' : getStyleLabel(st)}
              </button>
            ))}
          </div>
        </div>
      )}

      {history.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
            История диктовок пока пуста
          </p>
          <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Нажмите Ctrl + Win или запустите демо-диктовку на главной вкладке, чтобы увидеть здесь сохранённые транскрипты.
          </p>
          <button
            type="button"
            onClick={onStartDictation}
            className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Перейти к диктовке
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          По вашему запросу ничего не найдено.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {filtered.map((entry) => {
            const showRaw = Boolean(showRawIds[entry.id]);
            const displayText = showRaw ? entry.rawText : entry.formattedText;
            const dateStr = new Date(entry.createdAt).toLocaleString('ru-RU', {
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <article key={entry.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    <span>{dateStr}</span>
                    <span aria-hidden="true">·</span>
                    <span>{getStyleLabel(entry.style)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.words} слов</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.wpm} WPM</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{formatDuration(entry.durationMs)}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {entry.rawText !== entry.formattedText && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowRawIds((prev) => ({
                            ...prev,
                            [entry.id]: !prev[entry.id],
                          }))
                        }
                        className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 whitespace-nowrap dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        {showRaw ? 'Показать Flow' : 'Исходник'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopy(entry.id, displayText)}
                      aria-label={`Копировать запись от ${dateStr}`}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedId === entry.id ? (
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
                      onClick={() => onInsertEntry(displayText)}
                      aria-label={`Вставить в редактор запись от ${dateStr}`}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 whitespace-nowrap dark:text-blue-400 dark:hover:bg-blue-950/50"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>В редактор</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSendToTts(displayText)}
                      aria-label={`Озвучить запись от ${dateStr}`}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.id)}
                      aria-label={`Удалить запись от ${dateStr}`}
                      className="inline-flex items-center rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {displayText}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
