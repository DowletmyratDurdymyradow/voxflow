import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DictationEngine,
  DictationLanguage,
  FlowStyle,
} from '../types/flow';
import {
  formatLocalDictation,
  resolveDictationInput,
  getBridgeBaseUrl,
  resolveSpeechRecognitionLang,
} from '../utils/flowLogic';

export type EnginePhase = 'idle' | 'listening' | 'processing';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface WindowWithSpeech extends Window {
  SpeechRecognition?: new () => SpeechRecognitionInstance;
  webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
}

export interface DictationResult {
  rawText: string;
  formattedText: string;
  durationMs: number;
  usedFallback?: boolean;
  target?: string;
}

interface UseDictationEngineOptions {
  engine: DictationEngine;
  style: FlowStyle;
  language: DictationLanguage;
  dictionary: string[];
  soundFeedback: boolean;
  geminiEnabled: boolean;
  desktopBridgeEnabled: boolean;
  onComplete: (result: DictationResult) => void;
}

function playFeedbackTone(type: 'start' | 'stop') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(type === 'start' ? 520 : 390, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(
      type === 'start' ? 680 : 300,
      ctx.currentTime + 0.08,
    );
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.11);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 180);
  } catch {
    // Ignore audio context restrictions
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать аудиофайл.'));
    reader.readAsDataURL(blob);
  });
}

export function isWebSpeechSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithSpeech;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function useDictationEngine(options: UseDictationEngineOptions) {
  const [phase, setPhase] = useState<EnginePhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [audioLevels, setAudioLevels] = useState<number[]>(() =>
    Array.from({ length: 20 }, () => 0.14),
  );
  const [error, setError] = useState<string | null>(null);
  const [micBlocked, setMicBlocked] = useState<boolean>(false);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const phaseRef = useRef<EnginePhase>('idle');
  const startTimeRef = useRef<number>(0);
  const timerIntervalRef = useRef<number | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const finalTranscriptRef = useRef<string>('');
  const interimTranscriptRef = useRef<string>('');
  const activeModeRef = useRef<'speech' | 'cloud'>('speech');
  const sessionRef = useRef<AbortController | null>(null);
  const awaitingMicRef = useRef(false);
  const sessionOptionsRef = useRef(options);
  const targetRef = useRef<string | undefined>(undefined);

  const updatePhase = (next: EnginePhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const cleanupMedia = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setAudioLevels(Array.from({ length: 20 }, () => 0.14));
  }, []);

  const polishViaApiOrFallback = useCallback(
    async (
      rawText: string,
      durationMs: number,
      session: AbortController,
      forceLocalOnly = false,
    ): Promise<DictationResult> => {
      const { style, language, dictionary, geminiEnabled } = sessionOptionsRef.current;
      const trimmed = rawText.trim();
      if (!trimmed) {
        return { rawText: '', formattedText: '', durationMs };
      }

      if (style === 'raw' || forceLocalOnly || !geminiEnabled) {
        return {
          rawText: trimmed,
          formattedText: formatLocalDictation(trimmed, style, dictionary),
          durationMs,
        };
      }

      try {
        const res = await fetch('/api/polish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' },
          signal: AbortSignal.any([session.signal, AbortSignal.timeout(12000)]),
          body: JSON.stringify({
            rawText: trimmed,
            style,
            language,
            dictionary,
          }),
        });
        if (!res.ok) {
          return {
            rawText: trimmed,
            formattedText: formatLocalDictation(trimmed, style, dictionary),
            durationMs,
            usedFallback: true,
          };
        }
        const data = (await res.json()) as { formattedText?: string };
        return {
          rawText: trimmed,
          formattedText: data.formattedText?.trim() || formatLocalDictation(trimmed, style, dictionary),
          durationMs,
        };
      } catch {
        return {
          rawText: trimmed,
          formattedText: formatLocalDictation(trimmed, style, dictionary),
          durationMs,
          usedFallback: true,
        };
      }
    },
    [],
  );

  const startVisualizer = useCallback((stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      let lastTick = 0;
      const tick = (now: number) => {
        if (phaseRef.current !== 'listening') return;
        if (now - lastTick > 45) {
          lastTick = now;
          analyser.getByteFrequencyData(dataArray);
          const bars: number[] = [];
          const step = Math.max(1, Math.floor(bufferLength / 20));
          for (let i = 0; i < 20; i++) {
            const val = dataArray[Math.min(i * step, bufferLength - 1)] || 0;
            bars.push(Math.max(0.14, Math.min(1, val / 200)));
          }
          setAudioLevels(bars);
        }
        analyserRafRef.current = window.requestAnimationFrame(tick);
      };
      analyserRafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Visualizer optional
    }
  }, []);

  const finalizeSpeechSession = useCallback(async (recognition: SpeechRecognitionInstance) => {
    if (recognitionRef.current !== recognition) return;
    recognitionRef.current = null;
    recognition.onresult = recognition.onerror = recognition.onend = null;
    try { recognition.abort(); } catch { /* Already ended */ }
    const session = sessionRef.current;
    const durationMs = Math.max(500, Date.now() - startTimeRef.current);
    const combinedRaw = [finalTranscriptRef.current, interimTranscriptRef.current]
      .filter(Boolean).join(' ').trim();
    cleanupMedia();
    setInterimText('');

    if (!session || session.signal.aborted || !combinedRaw) {
      updatePhase('idle');
      return;
    }

    updatePhase('processing');
    const result = await polishViaApiOrFallback(
      combinedRaw,
      durationMs,
      session,
      sessionOptionsRef.current.engine !== 'hybrid',
    );
    if (session.signal.aborted) return;
    updatePhase('idle');
    if (result.formattedText) {
      optionsRef.current.onComplete({ ...result, target: targetRef.current });
    }
  }, [cleanupMedia, polishViaApiOrFallback]);

  const startCloudRecorder = useCallback(
    (stream: MediaStream) => {
      const session = sessionRef.current;
      if (!session || session.signal.aborted) return;
      if (typeof MediaRecorder === 'undefined') {
        cleanupMedia();
        updatePhase('idle');
        setError('Этот браузер не поддерживает запись аудио для Gemini.');
        return;
      }
      activeModeRef.current = 'cloud';
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4';

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType });
      } catch {
        cleanupMedia();
        updatePhase('idle');
        setError('Формат записи этого браузера недоступен для Gemini.');
        return;
      }
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (!session.signal.aborted && recorder === mediaRecorderRef.current && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      const failRecording = () => {
        if (mediaRecorderRef.current !== recorder) return;
        mediaRecorderRef.current = null;
        audioChunksRef.current = [];
        cleanupMedia();
        updatePhase('idle');
        setError('Запись аудио завершилась с ошибкой. Проверьте подключение микрофона.');
      };

      recorder.onerror = failRecording;
      recorder.onstop = async () => {
        if (session.signal.aborted || mediaRecorderRef.current !== recorder) return;
        mediaRecorderRef.current = null;
        const durationMs = Math.max(500, Date.now() - startTimeRef.current);
        cleanupMedia();
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        if (blob.size < 250) {
          updatePhase('idle');
          setError('Запись слишком короткая. Попробуйте говорить чуть дольше.');
          return;
        }

        updatePhase('processing');
        try {
          const audioBase64 = await blobToBase64(blob);
          if (session.signal.aborted) return;
          const { style, language, dictionary } = sessionOptionsRef.current;
          const response = await fetch('/api/transcribe', {
            method: 'POST',
            signal: AbortSignal.any([session.signal, AbortSignal.timeout(60000)]),
            headers: { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' },
            body: JSON.stringify({
              audioBase64,
              mimeType: mimeType.split(';')[0],
              language,
              style,
              dictionary,
            }),
          });
          const data = (await response.json()) as {
            rawText?: string;
            formattedText?: string;
            error?: string;
          };
          if (!response.ok) {
            throw new Error(data.error || 'Ошибка облачной транскрибации.');
          }
          if (session.signal.aborted) return;
          const formatted = (data.formattedText || data.rawText || '').trim();
          if (!formatted) {
            setError('Речь не распознана. Попробуйте говорить ближе к микрофону.');
          } else {
            optionsRef.current.onComplete({
              rawText: (data.rawText || formatted).trim(),
              formattedText: formatted,
              durationMs,
              target: targetRef.current,
            });
          }
        } catch (err) {
          if (session.signal.aborted) return;
          setError(
            err instanceof Error
              ? err.message
              : 'Не удалось распознать аудио через сервер.',
          );
        } finally {
          if (!session.signal.aborted) updatePhase('idle');
        }
      };

      try {
        recorder.start(250);
      } catch {
        failRecording();
      }
    },
    [cleanupMedia],
  );

  const start = useCallback(async (target?: string) => {
    if (phaseRef.current !== 'idle') return;
    setError(null);
    setMicBlocked(false);
    const session = new AbortController();
    sessionRef.current = session;
    targetRef.current = target;
    sessionOptionsRef.current = optionsRef.current;
    const { engine, geminiEnabled, desktopBridgeEnabled } = sessionOptionsRef.current;
    const isElectron = Boolean(window.voxflowDesktop?.isElectron);
    const input = resolveDictationInput(engine, isWebSpeechSupported() && !isElectron, geminiEnabled);
    if (input === 'needs-gemini') {
      setError('Включите Gemini в настройках VoxFlow и добавьте ключ или выберите «Быстрый стрим».');
      return;
    }
    if (input === 'unsupported') {
      setError('Распознавание без ключа недоступно в этом окне. Откройте VoxFlow из меню «Пуск» в Microsoft Edge.');
      return;
    }
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setInterimText('');
    setElapsedMs(0);

    const requestDesktopFocusIfBackground = () => {
      if (desktopBridgeEnabled && !document.hasFocus()) {
        fetch(`${getBridgeBaseUrl()}/focus`, { method: 'POST' }).catch(() => {});
      }
    };

    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        'Браузер не предоставляет доступ к микрофону (проверьте HTTPS или разрешения). Вы можете проверить работу на демо-диктовке или загрузить аудиофайл.',
      );
      requestDesktopFocusIfBackground();
      return;
    }

    awaitingMicRef.current = true;
    updatePhase('processing');
    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (perm.state === 'prompt' || perm.state === 'denied') {
          if (!session.signal.aborted) requestDesktopFocusIfBackground();
        }
      }
    } catch {
      // Permissions API optional
    }

    if (session.signal.aborted) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (session.signal.aborted) return;
      awaitingMicRef.current = false;
      updatePhase('idle');
      const domErr = err as { name?: string };
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        setMicBlocked(true);
        setError(
          'Доступ к микрофону заблокирован. Нажмите «Разрешить микрофон в Edge» — откроется окно со значком замка 🔒 слева от адреса, переключите «Микрофон» на «Разрешить» и нажмите «Повторить».',
        );
      } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        setError(
          'Микрофон не найден. Подключите микрофон, загрузите аудиофайл или протестируйте поток на демо-фразе.',
        );
      } else {
        setError('Не удалось запустить микрофон. Проверьте разрешения устройства.');
      }
      requestDesktopFocusIfBackground();
      return;
    }

    if (session.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    awaitingMicRef.current = false;
    streamRef.current = stream;
    startTimeRef.current = Date.now();
    updatePhase('listening');
    if (optionsRef.current.soundFeedback) {
      playFeedbackTone('start');
    }

    startVisualizer(stream);
    timerIntervalRef.current = window.setInterval(() => {
      setElapsedMs(Date.now() - startTimeRef.current);
    }, 200);

    if (input === 'speech') {
      activeModeRef.current = 'speech';
      const w = window as WindowWithSpeech;
      const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (SpeechCtor) {
        const recognition = new SpeechCtor();
        recognitionRef.current = recognition;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = resolveSpeechRecognitionLang(
          sessionOptionsRef.current.language,
          navigator.language,
        );

        let hadSpeechResult = false;

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          let interim = '';
          if (recognitionRef.current !== recognition) return;
          finalTranscriptRef.current = '';
          for (let i = 0; i < event.results.length; i++) {
            const segment = event.results[i][0]?.transcript ?? '';
            if (segment.trim()) {
              hadSpeechResult = true;
            }
            if (event.results[i].isFinal) {
              finalTranscriptRef.current = `${finalTranscriptRef.current} ${segment}`.trim();
            } else {
              interim += ' ' + segment;
            }
          }
          interimTranscriptRef.current = interim.trim();
          const preview = [finalTranscriptRef.current, interimTranscriptRef.current]
            .filter(Boolean)
            .join(' ');
          setInterimText(preview);
        };

        recognition.onerror = (ev: SpeechRecognitionErrorEventLike) => {
          if (recognitionRef.current !== recognition || ev.error === 'aborted') return;
          if (ev.error === 'no-speech') {
            if (!hadSpeechResult) setError('Речь не распознана. Попробуйте ещё раз.');
            return;
          }

          const fatalSpeechError =
            ev.error === 'network' ||
            ev.error === 'service-not-allowed' ||
            ev.error === 'language-not-supported' ||
            ev.error === 'audio-capture';

          if (
            fatalSpeechError &&
            !hadSpeechResult &&
            engine === 'hybrid' && geminiEnabled &&
            !session.signal.aborted &&
            phaseRef.current === 'listening'
          ) {
            recognition.onresult = null;
            recognition.onend = null;
            recognition.onerror = null;
            recognitionRef.current = null;
            try {
              recognition.abort();
            } catch {
              // ignore
            }
            startCloudRecorder(stream);
            return;
          }

          if (ev.error === 'not-allowed') {
            setMicBlocked(true);
            setError('Доступ к распознаванию речи и микрофону отклонён браузером.');
          } else if (ev.error === 'network' || ev.error === 'service-not-allowed') {
            setError(
              isElectron
                ? 'В окне Electron потоковый движок Web Speech не поддерживается («' +
                    ev.error +
                    '»). Переключите движок на «Облачный аудио» или запустите VoxFlow через ярлык Windows.'
                : `Потоковое распознавание временно недоступно (${ev.error}). Проверьте интернет-соединение или выберите конкретный язык диктовки слева.`,
            );
          } else {
            setError(`Ошибка потокового распознавания: ${ev.error}`);
          }
        };

        recognition.onend = () => {
          if (recognitionRef.current !== recognition) return;
          if (!hadSpeechResult) {
            setError((previous) => previous || 'Речь не распознана. Попробуйте ещё раз.');
          }
          void finalizeSpeechSession(recognition);
        };

        try {
          recognition.start();
          return;
        } catch {
          recognitionRef.current = null;
          if (engine !== 'hybrid' || !geminiEnabled) {
            cleanupMedia();
            updatePhase('idle');
            setError('Не удалось запустить распознавание Edge. Проверьте микрофон и подключение к сети.');
            return;
          }
        }
      }
    }

    startCloudRecorder(stream);
  }, [cleanupMedia, finalizeSpeechSession, startCloudRecorder, startVisualizer]);

  const cancel = useCallback(() => {
    sessionRef.current?.abort();
    awaitingMicRef.current = false;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
    if (recognition) {
      try { recognition.abort(); } catch { /* Already ended */ }
    }
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    cleanupMedia();
    setInterimText('');
    setElapsedMs(0);
    updatePhase('idle');
  }, [cleanupMedia]);

  const stop = useCallback(() => {
    if (awaitingMicRef.current) {
      cancel();
      return;
    }
    if (phaseRef.current !== 'listening') return;
    if (sessionOptionsRef.current.soundFeedback) playFeedbackTone('stop');
    updatePhase('processing');

    const recognition = recognitionRef.current;
    if (activeModeRef.current === 'speech' && recognition) {
      try {
        recognition.stop();
        window.setTimeout(() => void finalizeSpeechSession(recognition), 800);
      } catch {
        void finalizeSpeechSession(recognition);
      }
    } else if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    } else {
      cancel();
    }
  }, [cancel, finalizeSpeechSession]);

  const runPolishOrDemo = useCallback(
    async (rawText: string, durationMs = 6000) => {
      if (phaseRef.current !== 'idle') return;
      setError(null);
      updatePhase('processing');
      const session = new AbortController();
      sessionRef.current = session;
      sessionOptionsRef.current = optionsRef.current;
      const result = await polishViaApiOrFallback(rawText, durationMs, session, true);
      if (session.signal.aborted) return;
      updatePhase('idle');
      if (result.formattedText) {
        optionsRef.current.onComplete(result);
      }
    },
    [polishViaApiOrFallback],
  );

  const transcribeUploadedFile = useCallback(async (file: File) => {
    if (phaseRef.current !== 'idle') return;
    setError(null);
    if (!optionsRef.current.geminiEnabled || optionsRef.current.engine === 'instant') {
      setError('Для загрузки аудио выберите облачный режим Gemini.');
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setError('Выберите аудиофайл размером до 16 МБ.');
      return;
    }
    const session = new AbortController();
    sessionRef.current = session;
    updatePhase('processing');
    try {
      const audioBase64 = await blobToBase64(file);
      if (session.signal.aborted) return;
      const { style, language, dictionary } = optionsRef.current;
      const mimeType = file.type || 'audio/webm';
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        signal: AbortSignal.any([session.signal, AbortSignal.timeout(60000)]),
        headers: { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          language,
          style,
          dictionary,
        }),
      });
      const data = (await response.json()) as {
        rawText?: string;
        formattedText?: string;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || 'Не удалось расшифровать аудиофайл.');
      }
      if (session.signal.aborted) return;
      const formatted = (data.formattedText || data.rawText || '').trim();
      if (!formatted) {
        setError('В загруженном файле речь не обнаружена.');
      } else {
        optionsRef.current.onComplete({
          rawText: (data.rawText || formatted).trim(),
          formattedText: formatted,
          durationMs: 0,
        });
      }
    } catch (err) {
      if (session.signal.aborted) return;
      setError(
        err instanceof Error ? err.message : 'Ошибка загрузки аудиофайла.',
      );
    } finally {
      if (!session.signal.aborted) updatePhase('idle');
    }
  }, []);

  useEffect(() => {
    let active = true;
    let statusRef: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (!active || !statusRef) return;
      if (statusRef.state === 'granted') {
        setMicBlocked(false);
        setError((prev) =>
          prev && prev.toLowerCase().includes('микрофон') ? null : prev,
        );
      } else if (statusRef.state === 'denied') {
        setMicBlocked(true);
      }
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (!active) return;
          statusRef = status;
          if (status.state === 'denied') {
            setMicBlocked(true);
          }
          status.addEventListener?.('change', handlePermChange);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      statusRef?.removeEventListener?.('change', handlePermChange);
      cancel();
    };
  }, [cancel]);

  return {
    phase,
    elapsedMs,
    interimText,
    audioLevels,
    error,
    micBlocked,
    clearError: () => {
      setError(null);
      setMicBlocked(false);
    },
    start,
    stop,
    cancel,
    runPolishOrDemo,
    transcribeUploadedFile,
  };
}
