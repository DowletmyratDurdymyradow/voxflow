import type {
  AppTab,
  DictationLanguage,
  FlowSettings,
  FlowStyle,
  DictationEngine,
  HotkeyTargetMode,
  ShortcutConfig,
  TtsPhase,
  VoiceSnippet,
} from '../types/flow';

export const DEFAULT_SHORTCUT: ShortcutConfig = {
  code: 'MetaLeft',
  keyLabel: 'Win',
  ctrl: true,
  alt: false,
  shift: false,
  meta: true,
  isChordOnly: true,
};

export const DEFAULT_TTS_SHORTCUT: ShortcutConfig = {
  ...DEFAULT_SHORTCUT,
};

export const DEFAULT_SETTINGS: FlowSettings = {
  shortcut: DEFAULT_SHORTCUT,
  ttsShortcut: DEFAULT_TTS_SHORTCUT,
  hotkeyTargetMode: 'contextual',
  triggerMode: 'toggle',
  engine: 'instant',
  style: 'clean',
  language: 'auto',
  autoCopy: true,
  soundFeedback: true,
  theme: 'light',
  ttsEngine: 'stream-browser',
  geminiVoice: 'Kore',
  ttsRate: 1.0,
  ttsPitch: 1.0,
  ttsStyleHint: 'Естественный, чёткий голос диктора',
  desktopBridgeEnabled: false,
  geminiEnabled: false,
  saveHistory: true,
};

export const DEFAULT_DICTIONARY: string[] = [
  'VoxFlow',
  'Kubernetes',
  'PostgreSQL',
  'TypeScript',
  'Telegram',
];

export const DEFAULT_SNIPPETS: VoiceSnippet[] = [
  {
    id: 'snip-1',
    trigger: 'моя почта',
    expansion: 'alex.ivanov@company.com',
    enabled: true,
  },
  {
    id: 'snip-2',
    trigger: 'ссылка на созвон',
    expansion: 'https://meet.google.com/new',
    enabled: true,
  },
  {
    id: 'snip-3',
    trigger: 'подпись',
    expansion: 'С уважением,\nАлексей',
    enabled: true,
  },
];

export interface KeyboardEventLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export function formatShortcut(shortcut: ShortcutConfig): string {
  if (shortcut.isChordOnly && shortcut.meta && shortcut.keyLabel === 'Win') {
    const parts: string[] = [];
    if (shortcut.ctrl) parts.push('Ctrl');
    if (shortcut.alt) parts.push('Alt');
    if (shortcut.shift) parts.push('Shift');
    parts.push('Win');
    return parts.join(' + ');
  }

  const parts: string[] = [];
  if (shortcut.ctrl) parts.push('Ctrl');
  if (shortcut.alt) parts.push('Alt');
  if (shortcut.shift) parts.push('Shift');
  if (shortcut.meta) parts.push('Win');
  parts.push(shortcut.keyLabel);
  return parts.join(' + ');
}

export function isWinKeyCode(code: string): boolean {
  return code === 'MetaLeft' || code === 'MetaRight' || code === 'OSLeft' || code === 'OSRight';
}

export function isCtrlKeyCode(code: string): boolean {
  return code === 'ControlLeft' || code === 'ControlRight';
}

export function matchesShortcut(
  event: KeyboardEventLike,
  shortcut: ShortcutConfig,
): boolean {
  if (shortcut.isChordOnly && shortcut.ctrl && shortcut.meta) {
    if (event.altKey || event.shiftKey) return false;
    const ctrlActive = event.ctrlKey || isCtrlKeyCode(event.code);
    const winActive = event.metaKey || isWinKeyCode(event.code);
    return (
      ctrlActive &&
      winActive &&
      (isWinKeyCode(event.code) || isCtrlKeyCode(event.code))
    );
  }

  if (
    event.ctrlKey !== shortcut.ctrl ||
    event.altKey !== shortcut.alt ||
    event.shiftKey !== shortcut.shift ||
    event.metaKey !== shortcut.meta
  ) {
    return false;
  }

  // Match physical key code first so shortcuts work even when Russian/Cyrillic layout is active
  if (shortcut.code && event.code) {
    return event.code === shortcut.code;
  }

  return event.key.toUpperCase() === shortcut.keyLabel.toUpperCase();
}

export function matchesReleasedChordKey(
  code: string,
  shortcut: ShortcutConfig,
): boolean {
  if (shortcut.isChordOnly && shortcut.ctrl && shortcut.meta) {
    return isWinKeyCode(code) || isCtrlKeyCode(code);
  }
  return code === shortcut.code;
}

export function shortcutFromKeyboardEvent(
  event: KeyboardEventLike,
): ShortcutConfig | null {
  // Support Ctrl + Windows key chord
  const ctrlWithWin =
    (isWinKeyCode(event.code) && event.ctrlKey && !event.altKey && !event.shiftKey) ||
    (isCtrlKeyCode(event.code) && event.metaKey && !event.altKey && !event.shiftKey);

  if (ctrlWithWin) {
    return {
      code: 'MetaLeft',
      keyLabel: 'Win',
      ctrl: true,
      alt: false,
      shift: false,
      meta: true,
      isChordOnly: true,
    };
  }

  const modifierOnlyCodes = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
    'OSLeft',
    'OSRight',
  ]);
  if (modifierOnlyCodes.has(event.code)) {
    return null;
  }

  let keyLabel = event.key;
  if (event.code.startsWith('Key')) {
    keyLabel = event.code.slice(3);
  } else if (event.code.startsWith('Digit')) {
    keyLabel = event.code.slice(5);
  } else if (event.code === 'Space') {
    keyLabel = 'Space';
  } else if (keyLabel.length === 1) {
    keyLabel = keyLabel.toUpperCase();
  }

  return {
    code: event.code,
    keyLabel,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
    isChordOnly: false,
  };
}

export function applySnippets(text: string, snippets: VoiceSnippet[]): string {
  let result = text;
  for (const snippet of snippets) {
    if (!snippet.enabled) continue;
    const trigger = snippet.trigger.trim();
    if (!trigger) continue;
    const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[\\s.,!?;:("«])${escaped}(?=$|[\\s.,!?;:)"»])`, 'gi');
    result = result.replace(regex, (_, prefix: string) => `${prefix}${snippet.expansion}`);
  }
  return result;
}

export function cleanTranscriptBasic(text: string): string {
  const normalized = text.replace(/[^\S\r\n]+/g, ' ').trim();
  const fixedPunctuation = normalized.replace(/ +([,!?;]|\.(?= |$))/g, '$1');
  return fixedPunctuation.charAt(0).toUpperCase() + fixedPunctuation.slice(1);
}

export function formatLocalDictation(text: string, style: FlowStyle, dictionary: string[]): string {
  if (style === 'raw') return text.trim();
  const formatted = cleanTranscriptBasic(
    text.replace(/(^|[\s,])(?:э{2,}|м{2,}|u+m+|u+h+)(?:,|(?=\s|$))/giu, '$1'),
  );
  if (!formatted || !dictionary.length) return formatted;
  const terms = new Map(dictionary.map((term) => [term.toLowerCase(), term]));
  const alternatives = [...terms.keys()].filter(Boolean).sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&'));
  if (!alternatives.length) return formatted;
  const pattern = new RegExp('(^|[^\\p{L}\\p{N}_])(' + alternatives.join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
  return formatted.replace(pattern, (_, prefix: string, term: string) => prefix + (terms.get(term.toLowerCase()) ?? term));
}

export function resolveDictationInput(
  engine: DictationEngine,
  speechSupported: boolean,
  geminiEnabled: boolean,
): 'speech' | 'cloud' | 'unsupported' | 'needs-gemini' {
  if (engine === 'instant') return speechSupported ? 'speech' : 'unsupported';
  if (!geminiEnabled) return 'needs-gemini';
  return engine === 'hybrid' && speechSupported ? 'speech' : 'cloud';
}

export function smartInsertText(
  existing: string,
  insertion: string,
  selectionStart: number,
  selectionEnd: number,
): { nextText: string; nextCursor: number } {
  const trimmedInsertion = insertion.trim();
  if (!trimmedInsertion) {
    return { nextText: existing, nextCursor: selectionEnd };
  }

  const start = Math.max(0, Math.min(selectionStart, existing.length));
  const end = Math.max(start, Math.min(selectionEnd, existing.length));
  const before = existing.slice(0, start);
  const after = existing.slice(end);

  const needsLeadingSpace =
    before.length > 0 && !/[\s(\["«\n]$/.test(before);
  const needsTrailingSpace =
    after.length > 0 && !/^[\s.,!?;:)\]"»\n]/.test(after);

  const middle =
    (needsLeadingSpace ? ' ' : '') +
    trimmedInsertion +
    (needsTrailingSpace ? ' ' : '');

  const nextText = before + middle + after;
  const nextCursor = before.length + middle.length - (needsTrailingSpace ? 1 : 0);

  return { nextText, nextCursor };
}

export function computeDictationStats(
  text: string,
  durationMs: number,
): { words: number; chars: number; wpm: number } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { words: 0, chars: 0, wpm: 0 };
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const chars = trimmed.length;
  const minutes = Math.max(durationMs / 60000, 1 / 60);
  const wpm = Math.round(words / minutes);
  return { words, chars, wpm };
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimeSavedMinutes(totalWords: number): number {
  if (totalWords <= 0) return 0;
  const typingMinutes = totalWords / 40;
  const dictatingMinutes = totalWords / 135;
  return Math.max(1, Math.round(typingMinutes - dictatingMinutes));
}

export function getStyleLabel(style: FlowStyle): string {
  switch (style) {
    case 'clean':
      return 'Чистый текст';
    case 'chat':
      return 'Мессенджер';
    case 'email':
      return 'Деловое письмо';
    case 'list':
      return 'Список задач';
    case 'raw':
      return 'Без обработки';
  }
}

export function getLanguageLabel(lang: DictationLanguage): string {
  switch (lang) {
    case 'auto':
      return 'Язык браузера';
    case 'ru-RU':
      return 'Русский';
    case 'en-US':
      return 'English';
    case 'de-DE':
      return 'Deutsch';
    case 'es-ES':
      return 'Español';
    case 'fr-FR':
      return 'Français';
  }
}

export function splitTextIntoSpeechChunks(
  text: string,
  maxChunkLength = 180,
): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];

  for (const para of paragraphs) {
    const sentences = para.match(/[^.!?…]+(?:[.!?…]+|$)/g) ?? [para];
    let current = '';

    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;

      if (sentence.length > maxChunkLength) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        const words = sentence.split(/\s+/);
        let slice = '';
        for (const word of words) {
          if (slice && slice.length + 1 + word.length > maxChunkLength) {
            chunks.push(slice);
            slice = word;
          } else {
            slice = slice ? `${slice} ${word}` : word;
          }
        }
        if (slice) chunks.push(slice);
      } else if (current && current.length + 1 + sentence.length > maxChunkLength) {
        chunks.push(current);
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }

    if (current) {
      chunks.push(current);
    }
  }

  return chunks;
}

export function pcmInt16BytesToFloat32(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }
  return float32;
}

export type ContextualShortcutAction =
  | 'dictation-start'
  | 'dictation-stop'
  | 'tts-play'
  | 'tts-pause'
  | 'tts-resume'
  | 'noop';

export function resolveContextualShortcutAction(params: {
  activeTab: AppTab;
  hotkeyTargetMode: HotkeyTargetMode;
  dictationPhase: 'idle' | 'listening' | 'processing';
  ttsPhase: TtsPhase;
}): ContextualShortcutAction {
  const { activeTab, hotkeyTargetMode, dictationPhase, ttsPhase } = params;

  if (dictationPhase === 'listening') {
    return 'dictation-stop';
  }
  if (dictationPhase === 'processing') {
    return 'noop';
  }

  const shouldControlTts =
    hotkeyTargetMode === 'tts-only' ||
    (hotkeyTargetMode === 'contextual' &&
      (activeTab === 'tts' || ttsPhase === 'playing' || ttsPhase === 'paused'));

  if (shouldControlTts) {
    if (ttsPhase === 'playing') return 'tts-pause';
    if (ttsPhase === 'paused') return 'tts-resume';
    if (ttsPhase === 'loading') return 'noop';
    return 'tts-play';
  }

  return 'dictation-start';
}

const BARE_SPEECH_LANG_MAP: Record<string, string> = {
  ru: 'ru-RU',
  be: 'ru-RU',
  en: 'en-US',
  de: 'de-DE',
  es: 'es-ES',
  fr: 'fr-FR',
  uk: 'uk-UA',
  kk: 'kk-KZ',
  pl: 'pl-PL',
  tr: 'tr-TR',
};

/**
 * Edge Web Speech rejects bare two-letter language tags (like "ru" from Russian Windows
 * navigator.language) with a "network" error; always return a region-qualified BCP-47 tag.
 */
export function resolveSpeechRecognitionLang(
  selectedLang: DictationLanguage,
  browserLang?: string,
): string {
  const candidate =
    selectedLang && selectedLang !== 'auto'
      ? selectedLang
      : (browserLang || '').trim();
  if (!candidate) return 'ru-RU';

  const parts = candidate.replace('_', '-').split('-').filter(Boolean);
  const primary = (parts[0] || '').toLowerCase();
  if (parts.length === 1) {
    return BARE_SPEECH_LANG_MAP[primary] || 'ru-RU';
  }
  const region = parts[1].toUpperCase();
  return `${primary}-${region}`;
}

export function getBridgeBaseUrl(search?: string): string {
  const query =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  const raw = new URLSearchParams(query).get('bridge');
  const port = raw && /^\d+$/.test(raw) ? Number(raw) : 38421;
  const safePort = port >= 1024 && port <= 65535 ? port : 38421;
  return `http://127.0.0.1:${safePort}`;
}

export interface DemoSample {
  id: string;
  label: string;
  rawText: string;
  durationMs: number;
}

export const DEMO_SAMPLES: DemoSample[] = [
  {
    id: 'demo-ru-meeting',
    label: 'Рабочий созвон и задачи',
    rawText:
      'эээ привет слушай давай завтра перенесём созвон по кубернетес на два часа ой нет лучше на три дня и нужно ещё первое проверить базу постгрес второе отправить ссылку на созвон и скинуть отчёт на моя почта короче всё',
    durationMs: 9200,
  },
  {
    id: 'demo-en-product',
    label: 'Быстрая заметка на английском',
    rawText:
      'um hey team so like we should probably ship the typescript refactor tomorrow morning actually wait make it thursday at 10 am and also remember to check the api latency before release',
    durationMs: 7600,
  },
];

export const TTS_DEMO_TEXT =
  'Добро пожаловать в VoxFlow. Эта система работает полностью онлайн без установки локальных моделей. Нажмите Ctrl + Win, чтобы запустить потоковое воспроизведение, поставить чтение на паузу или продолжить с того же места.';
