import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, formatLocalDictation, resolveDictationInput } from './flowLogic';

test('fast dictation never falls through to a cloud recorder', () => {
  assert.equal(DEFAULT_SETTINGS.engine, 'instant');
  assert.equal(DEFAULT_SETTINGS.geminiEnabled, false);
  assert.equal(resolveDictationInput('instant', false, true), 'unsupported');
  assert.equal(resolveDictationInput('instant', true, true), 'speech');
  assert.equal(resolveDictationInput('hybrid', true, false), 'needs-gemini');
  assert.equal(resolveDictationInput('cloud', true, false), 'needs-gemini');
  assert.equal(resolveDictationInput('hybrid', true, true), 'speech');
  assert.equal(resolveDictationInput('hybrid', false, true), 'cloud');
  assert.equal(resolveDictationInput('cloud', true, true), 'cloud');
});

test('local formatting preserves URL, time, decimal and paragraph boundaries', () => {
  const draft = 'um check https://example.com at 10:30\n\nитого 3,14';
  assert.equal(formatLocalDictation(draft, 'clean', []), 'Check https://example.com at 10:30\n\nитого 3,14');
  assert.equal(formatLocalDictation(draft, 'raw', []), draft);
});

test('local dictionary restores Unicode names and escapes regex syntax', () => {
  const result = formatLocalDictation('ээ покажи волга и сверхволга, typescript, c++', 'clean', ['Волга', 'TypeScript', 'C++']);
  assert.equal(result, 'Покажи Волга и сверхволга, TypeScript, C++');
});
