import { useCallback, useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { EditorWorkspace } from './components/EditorWorkspace';
import { TtsWorkspace } from './components/TtsWorkspace';
import { HistoryView } from './components/HistoryView';
import { DictionaryView } from './components/DictionaryView';
import { WindowsView } from './components/WindowsView';
import { FlowHudBar } from './components/FlowHudBar';
import { useDictationEngine, type DictationResult } from './hooks/useDictationEngine';
import { useTtsEngine } from './hooks/useTtsEngine';
import type {
  AppTab,
  DictationEntry,
  FlowSettings,
  VoiceSnippet,
} from './types/flow';
import {
  applySnippets,
  computeDictationStats,
  DEFAULT_DICTIONARY,
  DEFAULT_SETTINGS,
  DEFAULT_SNIPPETS,
  getBridgeBaseUrl,
  matchesReleasedChordKey,
  matchesShortcut,
  resolveContextualShortcutAction,
  smartInsertText,
  TTS_DEMO_TEXT,
} from './utils/flowLogic';

interface VoxflowElectronBridge {
  isDesktop?: boolean;
  isElectron?: boolean;
  onGlobalHotkey?: (cb: (cmd: 'TOGGLE' | 'RELEASE') => void) => () => void;
  pasteText?: (text: string) => void;
}

declare global {
  interface Window {
    voxflowDesktop?: VoxflowElectronBridge;
  }
}

const STORAGE_KEYS = {
  settings: 'voxflow_settings_v3',
  dictionary: 'voxflow_dictionary_v1',
  snippets: 'voxflow_snippets_v1',
  history: 'voxflow_history_v1',
  editorText: 'voxflow_editor_text_v1',
  ttsText: 'voxflow_tts_text_v1',
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const isDesktopUrl =
    typeof window !== 'undefined' &&
    (new URLSearchParams(window.location.search).get('desktop') === '1' ||
      Boolean(window.voxflowDesktop?.isDesktop));

  const [activeTab, setActiveTab] = useState<AppTab>('dictation');
  const [settings, setSettings] = useState<FlowSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...loadJson<Partial<FlowSettings>>(STORAGE_KEYS.settings, {}),
  }));
  const [dictionary, setDictionary] = useState<string[]>(() =>
    loadJson<string[]>(STORAGE_KEYS.dictionary, DEFAULT_DICTIONARY),
  );
  const [snippets, setSnippets] = useState<VoiceSnippet[]>(() =>
    loadJson<VoiceSnippet[]>(STORAGE_KEYS.snippets, DEFAULT_SNIPPETS),
  );
  const [history, setHistory] = useState<DictationEntry[]>(() =>
    loadJson<DictationEntry[]>(STORAGE_KEYS.history, []),
  );
  const [editorText, setEditorText] = useState<string>(() =>
    loadJson<string>(STORAGE_KEYS.editorText, ''),
  );
  const [ttsText, setTtsText] = useState<string>(() =>
    loadJson<string>(STORAGE_KEYS.ttsText, TTS_DEMO_TEXT),
  );
  const [lastSavedToast, setLastSavedToast] = useState<string | null>(null);
  const [bridgeConnected, setBridgeConnected] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const holdActiveRef = useRef(false);

  // Persist state in localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.dictionary,
        JSON.stringify(dictionary),
      );
    } catch {
      // ignore
    }
  }, [dictionary]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.snippets, JSON.stringify(snippets));
    } catch {
      // ignore
    }
  }, [snippets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
    } catch {
      // ignore
    }
  }, [history]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.editorText,
        JSON.stringify(editorText),
      );
    } catch {
      // ignore
    }
  }, [editorText]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.ttsText, JSON.stringify(ttsText));
    } catch {
      // ignore
    }
  }, [ttsText]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const updateSettings = useCallback((patch: Partial<FlowSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const showToast = useCallback((msg: string) => {
    setLastSavedToast(msg);
    window.setTimeout(() => {
      setLastSavedToast((curr) => (curr === msg ? null : curr));
    }, 2200);
  }, []);

  const justPastedAtRef = useRef<number>(0);
  const pasteInFlightRef = useRef<boolean>(false);

  const handleDictationComplete = useCallback(
    async (result: DictationResult) => {
      const expanded = applySnippets(result.formattedText, snippets);
      const stats = computeDictationStats(expanded, result.durationMs);

      setEditorText((prev) => {
        const el = textareaRef.current;
        const start = el ? el.selectionStart : prev.length;
        const end = el ? el.selectionEnd : prev.length;
        const { nextText, nextCursor } = smartInsertText(
          prev,
          expanded,
          start,
          end,
        );
        window.requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = nextCursor;
            textareaRef.current.selectionEnd = nextCursor;
          }
        });
        return nextText;
      });

      const entry: DictationEntry = {
        id: `entry-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        durationMs: result.durationMs,
        rawText: result.rawText,
        formattedText: expanded,
        style: settings.style,
        engine: settings.engine,
        language: settings.language,
        words: stats.words,
        wpm: stats.wpm,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 100));

      // Send directly to Windows auto-paste only when user dictated into another active window
      if (!document.hasFocus() && window.voxflowDesktop?.pasteText && expanded) {
        window.voxflowDesktop.pasteText(expanded);
        showToast('Вставлено в активное окно');
        return;
      }

      if (!document.hasFocus() && (isDesktopUrl || settings.desktopBridgeEnabled) && expanded) {
        pasteInFlightRef.current = true;
        try {
          const res = await fetch(`${getBridgeBaseUrl()}/paste`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: expanded }),
          });
          if (res.ok) {
            const payload = (await res.json()) as { pasted?: boolean };
            if (payload.pasted !== false) {
              justPastedAtRef.current = Date.now();
              showToast('Вставлено в активное окно Windows');
              return;
            }
          }
        } catch {
          // Fall back to clipboard below
        } finally {
          pasteInFlightRef.current = false;
        }
      }

      if (settings.autoCopy && expanded) {
        try {
          await navigator.clipboard.writeText(expanded);
          showToast('Скопировано в буфер');
        } catch {
          showToast('Текст вставлен');
        }
      } else {
        showToast('Текст вставлен');
      }
    },
    [
      isDesktopUrl,
      settings.autoCopy,
      settings.desktopBridgeEnabled,
      settings.engine,
      settings.language,
      settings.style,
      showToast,
      snippets,
    ],
  );

  const dictation = useDictationEngine({
    engine: settings.engine,
    style: settings.style,
    language: settings.language,
    dictionary,
    soundFeedback: settings.soundFeedback,
    onComplete: handleDictationComplete,
  });

  const tts = useTtsEngine({
    ttsEngine: settings.ttsEngine,
    geminiVoice: settings.geminiVoice,
    rate: settings.ttsRate,
    pitch: settings.ttsPitch,
    styleHint: settings.ttsStyleHint,
    languageHint: settings.language,
  });

  const executeContextualAction = useCallback(() => {
    const action = resolveContextualShortcutAction({
      activeTab,
      hotkeyTargetMode: settings.hotkeyTargetMode,
      dictationPhase: dictation.phase,
      ttsPhase: tts.phase,
    });

    switch (action) {
      case 'dictation-start':
        if (activeTab !== 'dictation' && activeTab !== 'tts') {
          setActiveTab('dictation');
        }
        dictation.start();
        break;
      case 'dictation-stop':
        dictation.stop();
        break;
      case 'tts-play':
        if (activeTab !== 'tts') setActiveTab('tts');
        tts.play(ttsText);
        break;
      case 'tts-pause':
        tts.pause();
        break;
      case 'tts-resume':
        tts.resume();
        break;
      case 'noop':
        break;
    }
  }, [
    activeTab,
    dictation,
    settings.hotkeyTargetMode,
    tts,
    ttsText,
  ]);

  // Electron IPC Global Hotkey Listener
  useEffect(() => {
    if (!window.voxflowDesktop?.onGlobalHotkey) return;
    setBridgeConnected(true);
    const unsub = window.voxflowDesktop.onGlobalHotkey((cmd) => {
      if (cmd === 'TOGGLE') {
        if (settings.triggerMode === 'hold') {
          if (dictation.phase === 'idle') {
            holdActiveRef.current = true;
            dictation.start();
          }
        } else {
          executeContextualAction();
        }
      } else if (cmd === 'RELEASE' && settings.triggerMode === 'hold') {
        if (holdActiveRef.current && dictation.phase === 'listening') {
          holdActiveRef.current = false;
          dictation.stop();
        }
      }
    });
    return unsub;
  }, [dictation, executeContextualAction, settings.triggerMode]);

  const bridgeHandlersRef = useRef({
    dictation,
    executeContextualAction,
    triggerMode: settings.triggerMode,
  });
  bridgeHandlersRef.current = {
    dictation,
    executeContextualAction,
    triggerMode: settings.triggerMode,
  };

  // Windows Native Tray Host Bridge Listener (SSE real-time stream + /events fallback)
  useEffect(() => {
    if (window.voxflowDesktop?.isDesktop) return;
    if (!isDesktopUrl && !settings.desktopBridgeEnabled) {
      setBridgeConnected(false);
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;

    const handleBridgeAction = (action?: string) => {
      if (cancelled || !action || action === 'none') return;
      const { dictation: d, executeContextualAction: execAction, triggerMode } =
        bridgeHandlersRef.current;

      if (action === 'toggle') {
        if (triggerMode === 'hold') {
          if (d.phase === 'idle') {
            holdActiveRef.current = true;
            d.start();
          }
        } else {
          execAction();
        }
      } else if (action === 'release' && triggerMode === 'hold') {
        if (holdActiveRef.current && d.phase === 'listening') {
          holdActiveRef.current = false;
          d.stop();
        }
      }
    };

    try {
      es = new EventSource(`${getBridgeBaseUrl()}/events-stream`);
      es.onopen = () => {
        if (!cancelled) setBridgeConnected(true);
      };
      es.onmessage = (ev) => {
        if (!cancelled) setBridgeConnected(true);
        try {
          const data = JSON.parse(ev.data) as { action?: string };
          handleBridgeAction(data.action);
        } catch {
          // ignore malformed event
        }
      };
    } catch {
      es = null;
    }

    const poll = async () => {
      if (cancelled) return;
      if (es && es.readyState === EventSource.OPEN) return;
      try {
        const res = await fetch(`${getBridgeBaseUrl()}/events`);
        if (!res.ok) return;
        if (!cancelled) setBridgeConnected(true);
        const data = (await res.json()) as { action?: string };
        handleBridgeAction(data.action);
      } catch {
        if (!cancelled) setBridgeConnected(false);
      }
    };

    const interval = window.setInterval(poll, 700);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      es?.close();
    };
  }, [isDesktopUrl, settings.desktopBridgeEnabled]);

  // Sync floating native HUD pill when dictating in another Windows app
  useEffect(() => {
    if (window.voxflowDesktop?.isDesktop) return;
    if (!isDesktopUrl && !settings.desktopBridgeEnabled) return;

    const sendStatus = () => {
      let phaseToSend = 'idle';
      let message = '';
      if (dictation.phase === 'listening') {
        if (document.hasFocus()) {
          phaseToSend = 'idle';
        } else {
          phaseToSend = 'listening';
          message = dictation.interimText.trim() || 'Слушаю... (Ctrl + Win — готово)';
        }
      } else if (dictation.phase === 'processing') {
        if (!document.hasFocus()) {
          phaseToSend = 'processing';
          message = 'Оформляю текст...';
        }
      } else {
        if (
          pasteInFlightRef.current ||
          Date.now() - justPastedAtRef.current < 1500
        ) {
          return;
        }
        phaseToSend = 'idle';
      }

      fetch(`${getBridgeBaseUrl()}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phase: phaseToSend, message }),
      }).catch(() => {});
    };

    sendStatus();
    window.addEventListener('focus', sendStatus);
    window.addEventListener('blur', sendStatus);
    return () => {
      window.removeEventListener('focus', sendStatus);
      window.removeEventListener('blur', sendStatus);
    };
  }, [
    dictation.interimText,
    dictation.phase,
    isDesktopUrl,
    settings.desktopBridgeEnabled,
  ]);

  // Global Keyboard Shortcuts inside window (Ctrl + Win works regardless of RU/EN layout, plus Esc to stop/cancel)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (dictation.phase === 'listening') {
          e.preventDefault();
          holdActiveRef.current = false;
          dictation.cancel();
          return;
        }
        if (tts.phase !== 'idle') {
          e.preventDefault();
          tts.stop();
          return;
        }
      }

      if (!matchesShortcut(e, settings.shortcut)) return;

      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;

      const action = resolveContextualShortcutAction({
        activeTab,
        hotkeyTargetMode: settings.hotkeyTargetMode,
        dictationPhase: dictation.phase,
        ttsPhase: tts.phase,
      });

      if (
        settings.triggerMode === 'hold' &&
        (action === 'dictation-start' || action === 'dictation-stop')
      ) {
        if (dictation.phase === 'idle') {
          holdActiveRef.current = true;
          dictation.start();
        }
        return;
      }

      executeContextualAction();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (
        settings.triggerMode === 'hold' &&
        holdActiveRef.current &&
        matchesReleasedChordKey(e.code, settings.shortcut)
      ) {
        holdActiveRef.current = false;
        if (dictation.phase === 'listening') {
          dictation.stop();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', handleKeyUp, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', handleKeyUp, { capture: true });
    };
  }, [
    activeTab,
    dictation,
    executeContextualAction,
    settings.hotkeyTargetMode,
    settings.shortcut,
    settings.triggerMode,
    tts,
  ]);

  const handlePolishCurrentEditor = async () => {
    if (!editorText.trim() || dictation.phase !== 'idle') return;
    const raw = editorText;
    const result = await (async () => {
      try {
        const res = await fetch('/api/polish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawText: raw,
            style: settings.style,
            language: settings.language,
            dictionary,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { formattedText?: string };
          if (data.formattedText) return data.formattedText.trim();
        }
      } catch {
        // fallback below
      }
      return raw.trim();
    })();
    const finalExpanded = applySnippets(result, snippets);
    setEditorText(finalExpanded);
    showToast('Текст оформлен');
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        dictationPhase={dictation.phase}
        ttsPhase={tts.phase}
        shortcut={settings.shortcut}
        onPrimaryAction={executeContextualAction}
      />

      <div className="flex flex-1">
        <WorkspaceSidebar
          settings={settings}
          onUpdateSettings={updateSettings}
          history={history}
          onOpenWindows={() => setActiveTab('windows')}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          {activeTab === 'dictation' && (
            <EditorWorkspace
              text={editorText}
              onChangeText={setEditorText}
              textareaRef={textareaRef}
              settings={settings}
              onUpdateSettings={updateSettings}
              phase={dictation.phase}
              error={dictation.error}
              micBlocked={dictation.micBlocked}
              onClearError={dictation.clearError}
              onRetryMic={() => dictation.start()}
              onRunDemo={(raw, dur) => dictation.runPolishOrDemo(raw, dur)}
              onPolishCurrentText={handlePolishCurrentEditor}
              onUploadAudio={(file) => dictation.transcribeUploadedFile(file)}
              onSendToTts={() => {
                setTtsText(editorText);
                setActiveTab('tts');
              }}
              shortcut={settings.shortcut}
              lastSavedToast={lastSavedToast}
            />
          )}

          {activeTab === 'tts' && (
            <TtsWorkspace
              text={ttsText}
              onChangeText={setTtsText}
              settings={settings}
              onUpdateSettings={updateSettings}
              ttsPhase={tts.phase}
              chunks={tts.chunks}
              activeChunkIndex={tts.activeChunkIndex}
              browserVoices={tts.browserVoices}
              selectedVoiceURI={tts.selectedVoiceURI}
              onSelectVoiceURI={tts.setSelectedVoiceURI}
              error={tts.error}
              onClearError={tts.clearError}
              downloadingWav={tts.downloadingWav}
              onPlay={() => tts.play(ttsText)}
              onPause={() => tts.pause()}
              onResume={() => tts.resume()}
              onStop={() => tts.stop()}
              onDownloadWav={() => tts.downloadWav(ttsText)}
              shortcut={settings.shortcut}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              history={history}
              onInsertEntry={(val) => {
                setEditorText((prev) => (prev ? `${prev}\n\n${val}` : val));
                setActiveTab('dictation');
              }}
              onSendToTts={(val) => {
                setTtsText(val);
                setActiveTab('tts');
              }}
              onDeleteEntry={(id) =>
                setHistory((prev) => prev.filter((item) => item.id !== id))
              }
              onClearHistory={() => setHistory([])}
              onStartDictation={() => setActiveTab('dictation')}
            />
          )}

          {activeTab === 'dictionary' && (
            <DictionaryView
              dictionary={dictionary}
              onAddTerm={(term) =>
                setDictionary((prev) =>
                  prev.includes(term) ? prev : [term, ...prev],
                )
              }
              onRemoveTerm={(term) =>
                setDictionary((prev) => prev.filter((item) => item !== term))
              }
              snippets={snippets}
              onAddSnippet={(trigger, expansion) =>
                setSnippets((prev) => [
                  {
                    id: `snip-${Date.now()}`,
                    trigger,
                    expansion,
                    enabled: true,
                  },
                  ...prev,
                ])
              }
              onToggleSnippet={(id) =>
                setSnippets((prev) =>
                  prev.map((s) =>
                    s.id === id ? { ...s, enabled: !s.enabled } : s,
                  ),
                )
              }
              onDeleteSnippet={(id) =>
                setSnippets((prev) => prev.filter((s) => s.id !== id))
              }
            />
          )}

          {activeTab === 'windows' && (
            <WindowsView
              settings={settings}
              onUpdateSettings={updateSettings}
              isDesktopMode={isDesktopUrl}
              bridgeConnected={bridgeConnected}
            />
          )}
        </main>
      </div>

      <FlowHudBar
        activeTab={activeTab}
        dictationPhase={dictation.phase}
        ttsPhase={tts.phase}
        elapsedMs={dictation.elapsedMs}
        interimText={dictation.interimText}
        audioLevels={dictation.audioLevels}
        shortcut={settings.shortcut}
        triggerMode={settings.triggerMode}
        onStartDictation={dictation.start}
        onStopDictation={dictation.stop}
        onCancelDictation={dictation.cancel}
        onTtsToggle={() => tts.togglePlayPause(ttsText)}
        onTtsStop={tts.stop}
      />
    </div>
  );
}
