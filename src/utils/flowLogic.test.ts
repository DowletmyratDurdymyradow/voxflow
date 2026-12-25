import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySnippets,
  cleanTranscriptBasic,
  computeDictationStats,
  DEFAULT_SHORTCUT,
  formatDuration,
  formatShortcut,
  getBridgeBaseUrl,
  matchesReleasedChordKey,
  matchesShortcut,
  pcmInt16BytesToFloat32,
  resolveContextualShortcutAction,
  resolveSpeechRecognitionLang,
  shortcutFromKeyboardEvent,
  smartInsertText,
  splitTextIntoSpeechChunks,
} from './flowLogic';

test('formatShortcut formats Ctrl + Win default and custom modifier combinations', () => {
  assert.equal(formatShortcut(DEFAULT_SHORTCUT), 'Ctrl + Win');
  assert.equal(
    formatShortcut({
      code: 'Space',
      keyLabel: 'Space',
      ctrl: false,
      alt: true,
      shift: true,
      meta: false,
    }),
    'Alt + Shift + Space',
  );
});

test('matchesShortcut matches Ctrl + Win regardless of key order and rejects single modifier', () => {
  const ctrlThenWin = {
    code: 'MetaLeft',
    key: 'Meta',
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: true,
  };
  assert.equal(matchesShortcut(ctrlThenWin, DEFAULT_SHORTCUT), true);

  const winThenCtrl = {
    code: 'ControlLeft',
    key: 'Control',
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: true,
  };
  assert.equal(matchesShortcut(winThenCtrl, DEFAULT_SHORTCUT), true);

  const winOnly = {
    code: 'MetaLeft',
    key: 'Meta',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: true,
  };
  assert.equal(matchesShortcut(winOnly, DEFAULT_SHORTCUT), false);

  assert.equal(matchesReleasedChordKey('MetaLeft', DEFAULT_SHORTCUT), true);
  assert.equal(matchesReleasedChordKey('ControlLeft', DEFAULT_SHORTCUT), true);
  assert.equal(matchesReleasedChordKey('KeyA', DEFAULT_SHORTCUT), false);
});

test('matchesShortcut matches physical key code across Cyrillic and Latin keyboard layouts for custom shortcuts', () => {
  const customCtrlK = {
    code: 'KeyK',
    keyLabel: 'K',
    ctrl: true,
    alt: false,
    shift: false,
    meta: false,
  };
  const cyrillicCtrlK = {
    code: 'KeyK',
    key: 'л',
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: false,
  };
  assert.equal(matchesShortcut(cyrillicCtrlK, customCtrlK), true);
});

test('shortcutFromKeyboardEvent captures Ctrl + Win chord and regular modifier+key combos', () => {
  const capturedChord = shortcutFromKeyboardEvent({
    code: 'MetaLeft',
    key: 'Meta',
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    metaKey: true,
  });
  assert.deepEqual(capturedChord, DEFAULT_SHORTCUT);

  assert.equal(
    shortcutFromKeyboardEvent({
      code: 'ControlLeft',
      key: 'Control',
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    }),
    null,
  );

  const parsed = shortcutFromKeyboardEvent({
    code: 'KeyJ',
    key: 'о',
    ctrlKey: false,
    altKey: true,
    shiftKey: false,
    metaKey: false,
  });
  assert.deepEqual(parsed, {
    code: 'KeyJ',
    keyLabel: 'J',
    ctrl: false,
    alt: true,
    shift: false,
    meta: false,
    isChordOnly: false,
  });
});

test('applySnippets expands enabled triggers case-insensitively without breaking adjacent words', () => {
  const snippets = [
    {
      id: '1',
      trigger: 'моя почта',
      expansion: 'user@example.com',
      enabled: true,
    },
    {
      id: '2',
      trigger: 'секрет',
      expansion: 'hidden',
      enabled: false,
    },
  ];
  const output = applySnippets('Отправь на Моя почта, и не трогай секрет.', snippets);
  assert.equal(output, 'Отправь на user@example.com, и не трогай секрет.');
});

test('smartInsertText handles empty editor, mid-sentence cursor, and trailing punctuation', () => {
  const emptyInsert = smartInsertText('', 'Привет мир.', 0, 0);
  assert.equal(emptyInsert.nextText, 'Привет мир.');
  assert.equal(emptyInsert.nextCursor, 11);

  const midInsert = smartInsertText('Привет, друг!', 'мой дорогой', 8, 8);
  assert.equal(midInsert.nextText, 'Привет, мой дорогой друг!');
});

test('cleanTranscriptBasic normalizes whitespace and capitalization', () => {
  assert.equal(cleanTranscriptBasic('   привет   мир  ,  как дела ? '), 'Привет мир, как дела?');
  assert.equal(cleanTranscriptBasic('   '), '');
});

test('computeDictationStats and formatDuration calculate tabular values accurately', () => {
  const stats = computeDictationStats('один два три четыре пять', 15000);
  assert.equal(stats.words, 5);
  assert.equal(stats.wpm, 20);
  assert.equal(formatDuration(65000), '01:05');
});

test('splitTextIntoSpeechChunks splits paragraphs and long sentences cleanly', () => {
  const text = 'Первое предложение. Второе предложение!\nТретье предложение длинное.';
  const chunks = splitTextIntoSpeechChunks(text, 42);
  assert.deepEqual(chunks, [
    'Первое предложение. Второе предложение!',
    'Третье предложение длинное.',
  ]);
  assert.deepEqual(splitTextIntoSpeechChunks('   '), []);
});

test('pcmInt16BytesToFloat32 decodes little-endian 16-bit PCM samples accurately', () => {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setInt16(0, 0, true);
  view.setInt16(2, -32768, true);
  const out = pcmInt16BytesToFloat32(new Uint8Array(buf));
  assert.equal(out.length, 2);
  assert.equal(out[0], 0);
  assert.equal(out[1], -1);
});

test('resolveContextualShortcutAction handles dictation and TTS pause/resume states', () => {
  assert.equal(
    resolveContextualShortcutAction({
      activeTab: 'dictation',
      hotkeyTargetMode: 'contextual',
      dictationPhase: 'idle',
      ttsPhase: 'idle',
    }),
    'dictation-start',
  );
  assert.equal(
    resolveContextualShortcutAction({
      activeTab: 'tts',
      hotkeyTargetMode: 'contextual',
      dictationPhase: 'idle',
      ttsPhase: 'idle',
    }),
    'tts-play',
  );
  assert.equal(
    resolveContextualShortcutAction({
      activeTab: 'tts',
      hotkeyTargetMode: 'contextual',
      dictationPhase: 'idle',
      ttsPhase: 'playing',
    }),
    'tts-pause',
  );
  assert.equal(
    resolveContextualShortcutAction({
      activeTab: 'dictation',
      hotkeyTargetMode: 'contextual',
      dictationPhase: 'idle',
      ttsPhase: 'paused',
    }),
    'tts-resume',
  );
});

test('resolveSpeechRecognitionLang expands bare navigator.language codes for Edge Web Speech', () => {
  assert.equal(resolveSpeechRecognitionLang('auto', 'ru'), 'ru-RU');
  assert.equal(resolveSpeechRecognitionLang('auto', 'en'), 'en-US');
  assert.equal(resolveSpeechRecognitionLang('auto', 'ru_ru'), 'ru-RU');
  assert.equal(resolveSpeechRecognitionLang('auto', ''), 'ru-RU');
  assert.equal(resolveSpeechRecognitionLang('en-US', 'ru'), 'en-US');
  assert.equal(resolveSpeechRecognitionLang('de-DE', 'ru'), 'de-DE');
});

test('getBridgeBaseUrl uses query parameter port when valid and falls back to 38421', () => {
  assert.equal(getBridgeBaseUrl('?desktop=1'), 'http://127.0.0.1:38421');
  assert.equal(getBridgeBaseUrl('?desktop=1&bridge=41234'), 'http://127.0.0.1:41234');
  assert.equal(getBridgeBaseUrl('?desktop=1&bridge=80'), 'http://127.0.0.1:38421');
});
