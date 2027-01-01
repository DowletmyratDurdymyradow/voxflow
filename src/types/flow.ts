export type FlowStyle = 'clean' | 'chat' | 'email' | 'list' | 'raw';

export type DictationEngine = 'hybrid' | 'instant' | 'cloud';

export type TriggerMode = 'toggle' | 'hold';

export type DictationLanguage = 'auto' | 'ru-RU' | 'en-US' | 'de-DE' | 'es-ES' | 'fr-FR';

export type AppTab = 'dictation' | 'tts' | 'history' | 'dictionary' | 'windows';

export type TtsEngine = 'stream-browser' | 'gemini-stream';

export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type TtsPhase = 'idle' | 'loading' | 'playing' | 'paused';

export type HotkeyTargetMode = 'contextual' | 'dictation-only' | 'tts-only';

export interface ShortcutConfig {
  code: string;
  keyLabel: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  isChordOnly?: boolean;
}

export interface VoiceSnippet {
  id: string;
  trigger: string;
  expansion: string;
  enabled: boolean;
}

export interface DictationEntry {
  id: string;
  createdAt: string;
  durationMs: number;
  rawText: string;
  formattedText: string;
  style: FlowStyle;
  engine: DictationEngine;
  language: DictationLanguage;
  words: number;
  wpm: number;
}

export interface FlowSettings {
  shortcut: ShortcutConfig;
  ttsShortcut: ShortcutConfig;
  hotkeyTargetMode: HotkeyTargetMode;
  triggerMode: TriggerMode;
  engine: DictationEngine;
  style: FlowStyle;
  language: DictationLanguage;
  autoCopy: boolean;
  soundFeedback: boolean;
  theme: 'light' | 'dark';
  ttsEngine: TtsEngine;
  geminiVoice: GeminiVoiceName;
  ttsRate: number;
  ttsPitch: number;
  ttsStyleHint: string;
  desktopBridgeEnabled: boolean;
  geminiEnabled: boolean;
  saveHistory: boolean;
}
