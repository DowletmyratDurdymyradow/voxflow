import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { VoiceSnippet } from '../types/flow';

interface DictionaryViewProps {
  dictionary: string[];
  onAddTerm: (term: string) => void;
  onRemoveTerm: (term: string) => void;
  snippets: VoiceSnippet[];
  onAddSnippet: (trigger: string, expansion: string) => void;
  onToggleSnippet: (id: string) => void;
  onDeleteSnippet: (id: string) => void;
}

export function DictionaryView({
  dictionary,
  onAddTerm,
  onRemoveTerm,
  snippets,
  onAddSnippet,
  onToggleSnippet,
  onDeleteSnippet,
}: DictionaryViewProps) {
  const [termInput, setTermInput] = useState('');
  const [triggerInput, setTriggerInput] = useState('');
  const [expansionInput, setExpansionInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const handleAddTermSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = termInput.trim();
    if (!cleaned) return;
    onAddTerm(cleaned);
    setTermInput('');
  };

  const handleAddSnippetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trigger = triggerInput.trim();
    const expansion = expansionInput.trim();
    if (!trigger || !expansion) {
      setFormError('Укажите и голосовую команду-триггер, и текст подстановки.');
      return;
    }
    setFormError(null);
    onAddSnippet(trigger, expansion);
    setTriggerInput('');
    setExpansionInput('');
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-4 pb-24 pt-6 sm:px-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Словарь и голосовые сниппеты
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Словарь помогает точно писать имена, бренды и термины. Сниппеты автоматически заменяют короткие фразы на готовый текст.
        </p>
      </div>

      {/* Personal Dictionary */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Личный словарь терминов
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Передаётся в Flow-обработчик как подсказка правильного написания.
        </p>

        <form onSubmit={handleAddTermSubmit} className="mt-4 flex gap-2">
          <input
            type="text"
            aria-label="Новый термин словаря"
            value={termInput}
            onChange={(e) => setTermInput(e.target.value)}
            placeholder="Например: PostgreSQL, Иван Петров, Notion"
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Добавить</span>
          </button>
        </form>

        {dictionary.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
            Терминов пока нет.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {dictionary.map((term) => (
              <li
                key={term}
                className="flex items-center justify-between py-2.5 text-sm text-slate-800 dark:text-slate-200"
              >
                <span className="font-medium">{term}</span>
                <button
                  type="button"
                  onClick={() => onRemoveTerm(term)}
                  aria-label={`Удалить термин «${term}»`}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Voice Snippets */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Голосовые сниппеты (автозамена)
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Произнесите триггер в конце или середине фразы — он автоматически раскроется в полный текст.
        </p>

        <form onSubmit={handleAddSnippetSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="snippet-trigger"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Голосовой триггер
              </label>
              <input
                id="snippet-trigger"
                type="text"
                value={triggerInput}
                onChange={(e) => setTriggerInput(e.target.value)}
                placeholder="Например: моя телега"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="snippet-expansion"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Подставляемый текст
              </label>
              <input
                id="snippet-expansion"
                type="text"
                value={expansionInput}
                onChange={(e) => setExpansionInput(e.target.value)}
                placeholder="Например: @username"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          </div>

          {formError && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {formError}
            </p>
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Добавить сниппет</span>
          </button>
        </form>

        {snippets.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
            Сниппетов пока нет.
          </p>
        ) : (
          <div className="mt-5 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {snippets.map((snippet) => (
              <div
                key={snippet.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      «{snippet.trigger}»
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      →
                    </span>
                    <span className="truncate font-mono text-xs text-slate-600 dark:text-slate-300">
                      {snippet.expansion}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={snippet.enabled}
                      onChange={() => onToggleSnippet(snippet.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span>Активен</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => onDeleteSnippet(snippet.id)}
                    aria-label={`Удалить сниппет «${snippet.trigger}»`}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
