import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DictationEngine,
  DictationLanguage,
  FlowStyle,
} from '../types/flow';
import {
  cleanTranscriptBasic,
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
}

interface UseDictationEngineOptions {
  engine: DictationEngine;
  style: FlowStyle;
  language: DictationLanguage;
  dictionary: string[];
  soundFeedback: boolean;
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
  const cancelledRef = useRef<boolean>(false);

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
      forceLocalOnly = false,
    ): Promise<DictationResult> => {
      const { style, language, dictionary } = optionsRef.current;
      const trimmed = rawText.trim();
      if (!trimmed) {
        return { rawText: '', formattedText: '', durationMs };
      }

      if (style === 'raw' || forceLocalOnly) {
        return {
          rawText: trimmed,
          formattedText: style === 'raw' ? trimmed : cleanTranscriptBasic(trimmed),
          durationMs,
        };
      }

      try {
        const res = await fetch('/api/polish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(2500),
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
            formattedText: cleanTranscriptBasic(trimmed),
            durationMs,
            usedFallback: true,
          };
        }
        const data = (await res.json()) as { formattedText?: string };
        return {
          rawText: trimmed,
          formattedText: data.formattedText?.trim() || cleanTranscriptBasic(trimmed),
          durationMs,
        };
      } catch {
        return {
          rawText: trimmed,
          formattedText: cleanTranscriptBasic(trimmed),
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

  const finalizeSpeechSession = useCallback(async () => {
    const durationMs = Math.max(500, Date.now() - startTimeRef.current);
    const combinedRaw = [
      finalTranscriptRef.current.trim(),
      interimTranscriptRef.current.trim(),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    cleanupMedia();
    setInterimText('');

    if (cancelledRef.current || !combinedRaw) {
      updatePhase('idle');
      return;
    }

    updatePhase('processing');
    const forceLocalOnly = optionsRef.current.engine === 'instant';
    const result = await polishViaApiOrFallback(
      combinedRaw,
      durationMs,
      forceLocalOnly,
    );
    updatePhase('idle');
    if (result.formattedText) {
      optionsRef.current.onComplete(result);
    }
  }, [cleanupMedia, polishViaApiOrFallback]);

  const startCloudRecorder = useCallback(
    (stream: MediaStream) => {
      activeModeRef.current = 'cloud';
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const durationMs = Math.max(500, Date.now() - startTimeRef.current);
        cleanupMedia();
        if (cancelledRef.current) {
          updatePhase('idle');
          return;
        }

        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 250) {
          updatePhase('idle');
          setError('Запись слишком короткая. Попробуйте говорить чуть дольше.');
          return;
        }

        updatePhase('processing');
        try {
          const audioBase64 = await blobToBase64(blob);
          const { style, language, dictionary } = optionsRef.current;
          const response = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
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
          const formatted = (data.formattedText || data.rawText || '').trim();
          if (!formatted) {
            setError('Речь не распознана. Попробуйте говорить ближе к микрофону.');
          } else {
            optionsRef.current.onComplete({
              rawText: (data.rawText || formatted).trim(),
              formattedText: formatted,
              durationMs,
            });
          }
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : 'Не удалось распознать аудио через сервер.',
          );
        } finally {
          updatePhase('idle');
        }
      };

      recorder.start(250);
    },
    [cleanupMedia],
  );

  const start = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;
    setError(null);
    setMicBlocked(false);
    cancelledRef.current = false;
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setInterimText('');
    setElapsedMs(0);

    const requestDesktopFocusIfBackground = () => {
      if (!document.hasFocus()) {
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

    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (perm.state === 'prompt' || perm.state === 'denied') {
          requestDesktopFocusIfBackground();
        }
      }
    } catch {
      // Permissions API optional
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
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

    const isElectron = Boolean(
      (window as { voxflowDesktop?: { isElectron?: boolean } }).voxflowDesktop?.isElectron,
    );
    const speechSupported = isWebSpeechSupported();
    const useSpeechEngine =
      speechSupported &&
      optionsRef.current.engine !== 'cloud' &&
      !(isElectron && optionsRef.current.engine === 'hybrid');

    if (useSpeechEngine) {
      activeModeRef.current = 'speech';
      const w = window as WindowWithSpeech;
      const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (SpeechCtor) {
        const recognition = new SpeechCtor();
        recognitionRef.current = recognition;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = resolveSpeechRecognitionLang(
          optionsRef.current.language,
          navigator.language,
        );

        let hadSpeechResult = false;
        let handedOffToCloud = false;

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          let interim = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const segment = event.results[i][0]?.transcript ?? '';
            if (segment.trim()) {
              hadSpeechResult = true;
            }
            if (event.results[i].isFinal) {
              finalTranscriptRef.current = `${finalTranscriptRef.current} ${segment}`.trim();
            } else {
              interim += segment;
            }
          }
          interimTranscriptRef.current = interim.trim();
          const preview = [finalTranscriptRef.current, interimTranscriptRef.current]
            .filter(Boolean)
            .join(' ');
          setInterimText(preview);
        };

        recognition.onerror = (ev: SpeechRecognitionErrorEventLike) => {
          if (ev.error === 'no-speech' || ev.error === 'aborted') return;

          const fatalSpeechError =
            ev.error === 'network' ||
            ev.error === 'service-not-allowed' ||
            ev.error === 'language-not-supported' ||
            ev.error === 'audio-capture';

          if (
            fatalSpeechError &&
            !hadSpeechResult &&
            optionsRef.current.engine === 'hybrid' &&
            !cancelledRef.current &&
            phaseRef.current === 'listening'
          ) {
            handedOffToCloud = true;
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
          if (handedOffToCloud) return;
          if (phaseRef.current === 'listening' && !cancelledRef.current) {
            finalizeSpeechSession();
          }
        };

        try {
          recognition.start();
          return;
        } catch {
          // Fall through to cloud MediaRecorder if SpeechRecognition fails to start
        }
      }
    }

    startCloudRecorder(stream);
  }, [finalizeSpeechSession, startCloudRecorder, startVisualizer]);

  const stop = useCallback(() => {
    if (phaseRef.current !== 'listening') return;
    if (optionsRef.current.soundFeedback) {
      playFeedbackTone('stop');
    }

    if (activeModeRef.current === 'speech' && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        finalizeSpeechSession();
      }
      // Safety timeout in case onend doesn't fire promptly
      window.setTimeout(() => {
        if (phaseRef.current === 'listening') {
          finalizeSpeechSession();
        }
      }, 450);
    } else if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    } else {
      cleanupMedia();
      updatePhase('idle');
    }
  }, [cleanupMedia, finalizeSpeechSession]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    cleanupMedia();
    setInterimText('');
    setElapsedMs(0);
    updatePhase('idle');
  }, [cleanupMedia]);

  const runPolishOrDemo = useCallback(
    async (rawText: string, durationMs = 6000) => {
      if (phaseRef.current !== 'idle') return;
      setError(null);
      updatePhase('processing');
      const result = await polishViaApiOrFallback(rawText, durationMs, false);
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
    updatePhase('processing');
    try {
      const audioBase64 = await blobToBase64(file);
      const { style, language, dictionary } = optionsRef.current;
      const mimeType = file.type || 'audio/webm';
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      const formatted = (data.formattedText || data.rawText || '').trim();
      if (!formatted) {
        setError('В загруженном файле речь не обнаружена.');
      } else {
        optionsRef.current.onComplete({
          rawText: (data.rawText || formatted).trim(),
          formattedText: formatted,
          durationMs: 8000,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Ошибка загрузки аудиофайла.',
      );
    } finally {
      updatePhase('idle');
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
      cleanupMedia();
    };
  }, [cleanupMedia]);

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
