import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { FlowSettings } from '../types/flow';
import { ShortcutsView } from './ShortcutsView';

interface WindowsViewProps {
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  isDesktopMode: boolean;
  bridgeConnected: boolean;
  geminiConfigured: boolean;
}

export function WindowsView({
  settings,
  onUpdateSettings,
  isDesktopMode,
  bridgeConnected,
  geminiConfigured,
}: WindowsViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const oneLinePowershell = `irm "${originUrl}/api/windows/launcher.ps1" -OutFile "$env:TEMP\\VoxFlow-Windows.ps1"; powershell -STA -ExecutionPolicy Bypass -File "$env:TEMP\\VoxFlow-Windows.ps1"`;

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(oneLinePowershell);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 pb-24 pt-6 sm:px-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Приложение для Windows и клавиши
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Запускайте VoxFlow как отдельное окно Windows с системным треем, глобальным{' '}
          <kbd className="whitespace-nowrap rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            Ctrl + Win
          </kbd>{' '}
          во всех программах и авто-вставкой текста.
        </p>
      </div>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">Подключение Windows</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300" role="status">
          {bridgeConnected ? 'Windows-мост подключён. Ctrl + Win работает глобально.'
            : isDesktopMode ? 'Windows-мост недоступен. Перезапустите VoxFlow из трея.'
              : 'Рабочая область в браузере. Для глобальной клавиши установите VoxFlow для Windows.'}
        </p>
        {!isDesktopMode && (
          <details className="text-sm text-slate-600 dark:text-slate-300">
            <summary className="cursor-pointer">Пробный запуск из исходников</summary>
            <div className="mt-3 flex flex-wrap gap-3">
              <a className="underline" href="/api/windows/start.bat" download>Start-VoxFlow.bat</a>
              <a className="underline" href="/api/windows/launcher.ps1" download>VoxFlow-Windows.ps1</a>
              <button type="button" className="inline-flex items-center gap-1 underline" onClick={handleCopyCommand}>
                {copiedCmd ? <Check size={14} /> : <Copy size={14} />}
                {copiedCmd ? 'Скопировано' : 'Команда PowerShell'}
              </button>
            </div>
            <label className="mt-3 flex items-center gap-2">
              <input type="checkbox" checked={settings.desktopBridgeEnabled}
                onChange={(event) => onUpdateSettings({ desktopBridgeEnabled: event.target.checked })} />
              Подключаться к агенту в браузере
            </label>
          </details>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">Данные и облако</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.saveHistory}
            onChange={(event) => onUpdateSettings({ saveHistory: event.target.checked })} />
          Сохранять новые диктовки в истории
        </label>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Историю можно очистить во вкладке «История». Черновики и словарь хранятся в локальном профиле Edge.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!geminiConfigured} checked={geminiConfigured && settings.geminiEnabled}
            onChange={(event) => onUpdateSettings({ geminiEnabled: event.target.checked })} />
          Разрешить режимы Gemini
        </label>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {geminiConfigured
            ? 'В облачных режимах Google получает аудио, текст и подсказки словаря. Расходы зависят от вашего проекта.'
            : 'Для Gemini добавьте GEMINI_API_KEY в .env в папке VoxFlow и перезапустите приложение. Быстрый стрим работает через онлайн-распознавание Edge.'}
        </p>
      </section>

      {/* Embedded Shortcut Configuration */}
      <ShortcutsView
        embedded
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />
    </div>
  );
}
