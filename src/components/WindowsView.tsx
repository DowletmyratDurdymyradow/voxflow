import { useState } from 'react';
import { Check, Copy, Download, Monitor, Terminal } from 'lucide-react';
import type { FlowSettings } from '../types/flow';
import { ShortcutsView } from './ShortcutsView';

interface WindowsViewProps {
  settings: FlowSettings;
  onUpdateSettings: (patch: Partial<FlowSettings>) => void;
  isDesktopMode: boolean;
  bridgeConnected: boolean;
}

export function WindowsView({
  settings,
  onUpdateSettings,
  isDesktopMode,
  bridgeConnected,
}: WindowsViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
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

      {/* Native Windows Desktop App Download Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xl">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Настольный запуск на Windows 10 / 11 (без установки)
              </h2>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Скачайте два файла в одну папку и откройте{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                Start-VoxFlow.bat
              </code>
              . Агент перехватывает <strong className="font-semibold">Ctrl + Win</strong> поверх любых приложений (Telegram, Word, VS Code, браузер), подавляет меню «Пуск» и вставляет текст в активное окно.
            </p>
          </div>

          <div className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0 dark:text-slate-400">
            {isDesktopMode || bridgeConnected
              ? 'Десктоп-агент подключён'
              : 'Режим браузерного предпросмотра'}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <a
            href="/api/windows/start.bat"
            download="Start-VoxFlow.bat"
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>1. Скачать Start-VoxFlow.bat</span>
          </a>

          <a
            href="/api/windows/launcher.ps1"
            download="VoxFlow-Windows.ps1"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>2. Скачать VoxFlow-Windows.ps1</span>
          </a>

          <a
            href="/api/windows/electron-main.cjs"
            download="main.cjs"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Electron (для сборки .exe)</span>
          </a>
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Либо запустите одной командой в PowerShell на Windows:</span>
            </span>
            <button
              type="button"
              onClick={handleCopyCommand}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200/70 whitespace-nowrap dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copiedCmd ? (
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
          </div>
          <pre className="mt-2 overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
            {oneLinePowershell}
          </pre>
        </div>

        <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={settings.desktopBridgeEnabled}
              onChange={(e) =>
                onUpdateSettings({ desktopBridgeEnabled: e.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>
              Слушать локальный Windows-агент (порт 38421) для глобального Ctrl + Win и авто-вставки в другие программы
            </span>
          </label>
        </div>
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
