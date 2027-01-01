import { useCallback, useEffect, useRef, useState } from 'react';
import type { GeminiVoiceName, TtsEngine, TtsPhase } from '../types/flow';
import {
  pcmInt16BytesToFloat32,
  splitTextIntoSpeechChunks,
} from '../utils/flowLogic';

export interface BrowserVoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
}

interface UseTtsEngineOptions {
  ttsEngine: TtsEngine;
  geminiVoice: GeminiVoiceName;
  geminiEnabled: boolean;
  rate: number;
  pitch: number;
  styleHint: string;
  languageHint: string;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function useTtsEngine(options: UseTtsEngineOptions) {
  const [phase, setPhase] = useState<TtsPhase>('idle');
  const [chunks, setChunks] = useState<string[]>([]);
  const [activeChunkIndex, setActiveChunkIndex] = useState<number>(-1);
  const [browserVoices, setBrowserVoices] = useState<BrowserVoiceOption[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [downloadingWav, setDownloadingWav] = useState(false);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const phaseRef = useRef<TtsPhase>('idle');
  const abortControllerRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const speechSessionIdRef = useRef<number>(0);

  const updatePhase = (next: TtsPhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      const mapped: BrowserVoiceOption[] = voices.map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        localService: v.localService,
      }));
      setBrowserVoices(mapped);
      if (mapped.length > 0 && !selectedVoiceURI) {
        const preferred =
          mapped.find(
            (v) =>
              v.lang.toLowerCase().startsWith('ru') &&
              !v.localService,
          ) ||
          mapped.find((v) => v.lang.toLowerCase().startsWith('ru')) ||
          mapped[0];
        if (preferred) {
          setSelectedVoiceURI(preferred.voiceURI);
        }
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [selectedVoiceURI]);

  const stop = useCallback(() => {
    speechSessionIdRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current = [];
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    setActiveChunkIndex(-1);
    updatePhase('idle');
  }, []);

  const startGeminiStream = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        setError('Введите текст для озвучивания.');
        return;
      }

      stop();
      const sessionId = speechSessionIdRef.current;
      const textChunks = splitTextIntoSpeechChunks(trimmed, 240);
      setChunks(textChunks);
      setActiveChunkIndex(0);
      setError(null);
      updatePhase('loading');

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('AudioContext не поддерживается браузером.');
        }

        const audioCtx = new AudioCtx({ sampleRate: 24000 });
        audioCtxRef.current = audioCtx;
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        nextPlayTimeRef.current = audioCtx.currentTime + 0.05;

        const response = await fetch('/api/tts/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' },
          signal: controller.signal,
          body: JSON.stringify({
            text: trimmed,
            voiceName: optionsRef.current.geminiVoice,
            styleHint: optionsRef.current.styleHint,
          }),
        });

        if (!response.ok || !response.body) {
          const errJson = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(errJson.error || 'Не удалось запустить облачный поток.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let startedPlayback = false;
        let lastScheduledSource: AudioBufferSourceNode | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (speechSessionIdRef.current !== sessionId) return;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.trim()) continue;
            const parsed = JSON.parse(line) as {
              pcmBase64?: string;
              done?: boolean;
              error?: string;
            };
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            if (parsed.pcmBase64) {
              const bytes = base64ToUint8Array(parsed.pcmBase64);
              const float32 = pcmInt16BytesToFloat32(bytes);
              if (float32.length === 0) continue;

              const audioBuffer = audioCtx.createBuffer(1, float32.length, 24000);
              audioBuffer.copyToChannel(new Float32Array(float32), 0);

              const source = audioCtx.createBufferSource();
              source.buffer = audioBuffer;
              source.playbackRate.value = optionsRef.current.rate;
              source.connect(audioCtx.destination);

              const startAt = Math.max(
                audioCtx.currentTime + 0.02,
                nextPlayTimeRef.current,
              );
              source.start(startAt);
              const effectiveDuration =
                audioBuffer.duration / Math.max(0.5, optionsRef.current.rate);
              nextPlayTimeRef.current = startAt + effectiveDuration;

              activeSourcesRef.current.push(source);
              lastScheduledSource = source;

              if (!startedPlayback) {
                startedPlayback = true;
                updatePhase('playing');
              }
            }
          }
        }

        if (lastScheduledSource) {
          lastScheduledSource.onended = () => {
            if (speechSessionIdRef.current === sessionId) {
              setActiveChunkIndex(-1);
              updatePhase('idle');
            }
          };
        } else if (speechSessionIdRef.current === sessionId) {
          updatePhase('idle');
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError(
          err instanceof Error
            ? err.message
            : 'Ошибка потокового воспроизведения.',
        );
        stop();
      }
    },
    [stop],
  );

  const startBrowserStream = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        startGeminiStream(text);
        return;
      }

      const voices = window.speechSynthesis.getVoices();
      if (voices.length === 0) {
        startGeminiStream(text);
        return;
      }

      const speechChunks = splitTextIntoSpeechChunks(text, 180);
      if (speechChunks.length === 0) {
        setError('Введите текст для озвучивания.');
        setActiveChunkIndex(-1);
        updatePhase('idle');
        return;
      }

      stop();
      const sessionId = speechSessionIdRef.current;
      setChunks(speechChunks);
      setActiveChunkIndex(0);
      updatePhase('playing');

      const chosenVoice = voices.find((v) => v.voiceURI === selectedVoiceURI);

      const speakIndex = (idx: number) => {
        if (speechSessionIdRef.current !== sessionId) return;
        if (idx >= speechChunks.length) {
          setActiveChunkIndex(-1);
          updatePhase('idle');
          return;
        }

        setActiveChunkIndex(idx);
        const utterance = new SpeechSynthesisUtterance(speechChunks[idx]);
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang;
        } else if (optionsRef.current.languageHint !== 'auto') {
          utterance.lang = optionsRef.current.languageHint;
        } else {
          const hasCyrillic = /[а-яё]/i.test(speechChunks[idx]);
          utterance.lang = hasCyrillic ? 'ru-RU' : 'en-US';
        }
        utterance.rate = optionsRef.current.rate;
        utterance.pitch = optionsRef.current.pitch;

        utterance.onend = () => {
          if (speechSessionIdRef.current !== sessionId) return;
          speakIndex(idx + 1);
        };

        utterance.onerror = (ev) => {
          if (speechSessionIdRef.current !== sessionId) return;
          if (ev.error === 'interrupted' || ev.error === 'canceled') return;
          if (
            ev.error === 'synthesis-unavailable' ||
            ev.error === 'audio-hardware' ||
            ev.error === 'voice-unavailable'
          ) {
            startGeminiStream(text);
            return;
          }
          setError(`Ошибка потокового синтеза браузера: ${ev.error}`);
          setActiveChunkIndex(-1);
          updatePhase('idle');
        };

        window.speechSynthesis.speak(utterance);
      };

      speakIndex(0);
    },
    [selectedVoiceURI, startGeminiStream, stop],
  );

  const play = useCallback(
    (text: string) => {
      setError(null);
      if (optionsRef.current.ttsEngine === 'gemini-stream') {
        startGeminiStream(text);
      } else {
        startBrowserStream(text);
      }
    },
    [startBrowserStream, startGeminiStream],
  );

  const pause = useCallback(async () => {
    if (phaseRef.current !== 'playing') return;
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'running') {
        await audioCtxRef.current.suspend();
      }
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.pause();
    }
    updatePhase('paused');
  }, []);

  const resume = useCallback(async () => {
    if (phaseRef.current !== 'paused') return;
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.resume();
    }
    updatePhase('playing');
  }, []);

  const togglePlayPause = useCallback(
    (text: string) => {
      if (phaseRef.current === 'playing') {
        pause();
      } else if (phaseRef.current === 'paused') {
        resume();
      } else if (phaseRef.current === 'idle') {
        play(text);
      }
    },
    [pause, play, resume],
  );

  const downloadWav = useCallback(async (text: string) => {
    if (!optionsRef.current.geminiEnabled || optionsRef.current.ttsEngine !== 'gemini-stream') {
      setError('Для скачивания WAV включите Gemini и выберите Gemini TTS.');
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Введите текст для сохранения аудио.');
      return;
    }
    setError(null);
    setDownloadingWav(true);
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' },
        body: JSON.stringify({
          text: trimmed,
          voiceName: optionsRef.current.geminiVoice,
          styleHint: optionsRef.current.styleHint,
        }),
      });
      const data = (await response.json()) as {
        wavBase64?: string;
        error?: string;
      };
      if (!response.ok || !data.wavBase64) {
        throw new Error(data.error || 'Не удалось сгенерировать WAV файл.');
      }
      const bytes = base64ToUint8Array(data.wavBase64);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `voxflow-tts-${Date.now()}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Ошибка скачивания аудиофайла.',
      );
    } finally {
      setDownloadingWav(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      stop();
    };
  }, [stop]);

  return {
    phase,
    chunks,
    activeChunkIndex,
    browserVoices,
    selectedVoiceURI,
    setSelectedVoiceURI,
    error,
    clearError: () => setError(null),
    downloadingWav,
    play,
    pause,
    resume,
    stop,
    togglePlayPause,
    downloadWav,
  };
}
