import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Send,
  Bot,
  User,
  X,
  Loader2,
  FileAudio,
  FileCode2,
  ArrowRight,
  ArrowLeft,
  ArrowDown,
  Music2,
  Square,
  Sliders,
  Download,
  FileArchive,
} from 'lucide-react';
import { NoteName } from '../types';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  runBuiltInSmartCopilot,
  buildLocalFallbackHelpReply,
  buildHybridAiContextPayload,
  executeUnifiedAppCommand,
  executeChoiceOption,
  executeSetChoiceOption,
  tryHandleSetManagerCopilotIntent,
  queryHybridGeminiBrain,
  matchOfflineEncyclopediaOnly,
  detectMessageLanguage,
  hasExplicitExecutionCommand,
  CopilotChoiceOption,
  ApplyMaqamActionPayload,
  CopilotDownloadPackPayload,
  HybridFunctionCall,
  HybridAttachmentPayload,
} from '../services/localCopilotEngine';
import { queryGeminiDirectClient } from '../services/geminiDirectClient';
import {
  analyzeSelectedFileForCopilot,
  AnalyzedAttachment,
  MediaInlineData,
} from '../services/synthMediaAnalyzer';
import {
  startLiveMusicalListening,
  LiveMusicalListenSession,
  LiveMusicalListenProgress,
  UNCLEAR_PLAYING_MESSAGE_AR,
} from '../services/musicalScaleAnalyzer';
import {
  getActiveLoadedKorgSet,
  indexLoadedKorgSetCatalog,
  subscribeActiveKorgSet,
  formatFileSize,
  saveOrShareBlobCrossPlatform,
  IndexedSetCatalog,
} from '../services/korgSetEngine';
import {
  createAndUnlockAudioContext,
  ensureNativeAudioPermission,
} from '../utils/microphonePermission';

export interface ProactiveGuideSeed {
  id: string;
  assistantText: string;
  autoListen?: boolean;
}

interface AiVoiceCopilotModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'ar' | 'en';
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  activeTab?: string;
  autoStartVoice?: boolean;
  proactiveGuideSeed?: ProactiveGuideSeed | null;
  onApplyMaqam: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq: () => void;
  onPanic: () => void;
}

interface ChatMessageAttachment {
  kind: AnalyzedAttachment['kind'];
  fileName: string;
  badgeText: string;
  previewUrl?: string;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachment?: ChatMessageAttachment;
  choiceOptions?: CopilotChoiceOption[];
  applyMaqamAction?: ApplyMaqamActionPayload;
  downloadPack?: CopilotDownloadPackPayload;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous?: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const BUSY_ASSISTANT_AR = 'المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل';
const BUSY_ASSISTANT_EN = 'The smart assistant is currently busy, please try again shortly.';

export const AiVoiceCopilotModal: React.FC<AiVoiceCopilotModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeBrand,
  keyboardMode,
  activeQuarterNotes,
  activeTab = 'stage',
  autoStartVoice = false,
  proactiveGuideSeed = null,
  onApplyMaqam,
  onResetTashreeq,
  onPanic,
}) => {
  const isAr = lang === 'ar';
  const [voiceLang, setVoiceLang] = useState<'ar' | 'en'>(lang);
  const welcomeTextAr =
    'أهلاً بك في Maqam Stage Pro. يمكنك سؤالي عن أي مقام أو مسألة موسيقية، إرسال ملف أو مقطع صوتي (SET / MIDI / Audio)، أو الضغط على "عزف حي (12ث)" لتحليل عزفك وتطبيق التشريق على الأورج مباشرة.';
  const welcomeTextEn =
    'Welcome to Maqam Stage Pro. Ask me about any maqam or musical topic, attach a file or audio clip (SET / MIDI / Audio), or tap "Live Play (12s)" to analyze your playing and apply quarter-tone tuning directly to your keyboard.';
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      sender: 'assistant',
      text: lang === 'ar' ? welcomeTextAr : welcomeTextEn,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  useEffect(() => {
    setVoiceLang(lang);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === 'welcome'
          ? { ...m, text: lang === 'ar' ? welcomeTextAr : welcomeTextEn }
          : m
      )
    );
  }, [lang]);
  const [inputText, setInputText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isMusicListening, setIsMusicListening] = useState<boolean>(false);
  const [musicProgress, setMusicProgress] = useState<LiveMusicalListenProgress | null>(null);
  const [voiceStatusNote, setVoiceStatusNote] = useState<string | null>(null);
  const [isSpeakingEnabled, setIsSpeakingEnabled] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingAttachment, setPendingAttachment] = useState<AnalyzedAttachment | null>(null);
  const [isPreparingAttachment, setIsPreparingAttachment] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState<boolean>(false);
  const [viewportBox, setViewportBox] = useState<{ height: number; top: number } | null>(null);
  const [activeSetCatalog, setActiveSetCatalog] = useState<IndexedSetCatalog | null>(() => {
    const existing = getActiveLoadedKorgSet();
    return existing ? indexLoadedKorgSetCatalog(existing) : null;
  });
  const [downloadingPackId, setDownloadingPackId] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const isUserScrolledUpRef = useRef<boolean>(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const musicSessionRef = useRef<LiveMusicalListenSession | null>(null);
  const autoListenTriggeredRef = useRef<boolean>(false);
  const lastSeedIdRef = useRef<string | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const lastTranscriptRef = useRef<string>('');
  const committedVoiceRef = useRef<boolean>(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedAudioChunksRef = useRef<BlobPart[]>([]);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const cancelledRecordingRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      for (const url of objectUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      objectUrlsRef.current = [];
    };
  }, []);

  const scrollToBottom = (smooth = true) => {
    const el = chatScrollRef.current;
    if (!el) return;
    isUserScrolledUpRef.current = false;
    setShowScrollBottomBtn(false);
    try {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    } catch {
      el.scrollTop = el.scrollHeight;
    }
  };

  const handleChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 90) {
      isUserScrolledUpRef.current = true;
      setShowScrollBottomBtn(true);
    } else if (distanceFromBottom <= 45) {
      isUserScrolledUpRef.current = false;
      setShowScrollBottomBtn(false);
    }
  };

  useEffect(() => {
    if (!isUserScrolledUpRef.current) {
      scrollToBottom(true);
    }
  }, [messages, isLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, []);

  useEffect(() => {
    const initial = getActiveLoadedKorgSet();
    setActiveSetCatalog(initial ? indexLoadedKorgSetCatalog(initial) : null);
    return subscribeActiveKorgSet((loaded) => {
      setActiveSetCatalog(loaded ? indexLoadedKorgSetCatalog(loaded) : null);
    });
  }, [isOpen]);

  // Android WebView & iOS VisualViewport sync so soft keyboard never hides input/Send
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || !window.visualViewport) {
      setViewportBox(null);
      return;
    }
    const vv = window.visualViewport;
    const syncViewport = () => {
      setViewportBox({
        height: Math.max(260, Math.round(vv.height)),
        top: Math.max(0, Math.round(vv.offsetTop)),
      });
      if (!isUserScrolledUpRef.current) {
        window.setTimeout(() => scrollToBottom(false), 35);
      }
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [isOpen]);

  const stopSpeechAndListening = () => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    try {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    } catch {}
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelledRecordingRef.current = true;
        mediaRecorderRef.current.stop();
      }
      mediaRecorderRef.current = null;
    } catch {}
    try {
      if (voiceStreamRef.current) {
        voiceStreamRef.current.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
      }
    } catch {}
    try {
      if (musicSessionRef.current) {
        musicSessionRef.current.cancel();
        musicSessionRef.current = null;
      }
    } catch {}
    setIsListening(false);
    setIsMusicListening(false);
    setMusicProgress(null);
  };

  useEffect(() => {
    if (!isOpen) {
      autoListenTriggeredRef.current = false;
      stopSpeechAndListening();
      return;
    }

    isUserScrolledUpRef.current = false;
    setShowScrollBottomBtn(false);
    window.setTimeout(() => {
      scrollToBottom(false);
      inputRef.current?.focus();
    }, 60);

    if (proactiveGuideSeed && proactiveGuideSeed.id !== lastSeedIdRef.current) {
      lastSeedIdRef.current = proactiveGuideSeed.id;
      setMessages((prev) => [
        ...prev,
        {
          id: proactiveGuideSeed.id,
          sender: 'assistant',
          text: proactiveGuideSeed.assistantText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      if (proactiveGuideSeed.autoListen && !autoListenTriggeredRef.current) {
        autoListenTriggeredRef.current = true;
        handleStartListening(true);
      }
    } else if (autoStartVoice && !autoListenTriggeredRef.current) {
      autoListenTriggeredRef.current = true;
      handleStartListening(true);
    }

    return () => {
      stopSpeechAndListening();
    };
  }, [isOpen, autoStartVoice, proactiveGuideSeed]);

  if (!isOpen) return null;

  const speakText = (text: string) => {
    if (!isSpeakingEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/[*_#`]/g, '').trim();
      if (!clean) return;
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = detectMessageLanguage(clean) === 'ar' ? 'ar-SA' : 'en-US';
      utterance.rate = 1.05;
      window.speechSynthesis.speak(utterance);
    } catch {}
  };

  const handleStartListening = async (_silentUnsupported = false) => {
    if (typeof window === 'undefined') return;
    if (isMusicListening && musicSessionRef.current) {
      musicSessionRef.current.cancel();
      musicSessionRef.current = null;
      setIsMusicListening(false);
      setMusicProgress(null);
    }
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}

    // If already recording via MediaRecorder, stop and send audio blob to Gemini
    if (isListening && mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
      return;
    }

    if (isListening && recognitionRef.current) {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      const pending = lastTranscriptRef.current.trim();
      committedVoiceRef.current = true;
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
      if (pending) {
        void handleSendMessage(pending);
      }
      return;
    }

    // Instantly unlock Web AudioContext in user gesture for iOS WKWebView
    createAndUnlockAudioContext();
    void ensureNativeAudioPermission();

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      // Fallback for iOS WKWebView: Use MediaRecorder + getUserMedia
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceStatusNote(isAr ? 'الميكروفون غير مدعوم هنا — اكتب طلبك مباشرة.' : 'Microphone unavailable — type your request below.');
        return;
      }
      try {
        cancelledRecordingRef.current = false;
        setVoiceStatusNote(isAr ? 'جاري الاستماع... اضغط مجدداً للإرسال' : 'Listening... tap again to send');
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        voiceStreamRef.current = stream;

        const mimeCandidates = [
          'audio/mp4;codecs=mp4a.40.2',
          'audio/mp4',
          'audio/webm;codecs=opus',
          'audio/ogg;codecs=opus',
          'audio/webm',
        ];
        const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime, audioBitsPerSecond: 128000 })
          : new MediaRecorder(stream);

        recordedAudioChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedAudioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          if (voiceStreamRef.current) {
            voiceStreamRef.current.getTracks().forEach((t) => t.stop());
            voiceStreamRef.current = null;
          }
          mediaRecorderRef.current = null;
          setIsListening(false);
          setVoiceStatusNote(null);

          if (cancelledRecordingRef.current) {
            recordedAudioChunksRef.current = [];
            return;
          }

          const outMime = recorder.mimeType || chosenMime || 'audio/webm';
          const blob = new Blob(recordedAudioChunksRef.current, { type: outMime });
          recordedAudioChunksRef.current = [];

          if (blob.size < 800) {
            setVoiceStatusNote(isAr ? 'التسجيل قصير جداً، حاول مجدداً.' : 'Recording too short, try again.');
            return;
          }

          try {
            setIsLoading(true);
            setVoiceStatusNote(isAr ? 'جاري تحليل الصوت بالمساعد الذكي...' : 'Transcribing audio...');
            const reader = new FileReader();
            const base64Data = await new Promise<string>((resolve, reject) => {
              reader.onloadend = () => {
                const res = reader.result as string;
                const b64 = res.includes(',') ? res.split(',')[1] : res;
                resolve(b64);
              };
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });

            const directResult = await queryGeminiDirectClient({
              userMessage: isAr
                ? 'فرّغ الكلام المنطوق في هذا التسجيل الصوتي حرفياً فقط (بالعربية أو التونسية أو الإنجليزية) بدون أي شرح أو مقدمات أو علامات اقتباس. إذا لم تسمع كلاماً واضحاً أعد نصاً فارغاً فقط.'
                : 'Transcribe ONLY the exact spoken words in this audio recording with no explanation, quotes, or extra commentary. If no clear speech is heard, return empty string.',
              mediaAttachments: [
                {
                  mimeType: outMime.split(';')[0] || 'audio/mp4',
                  data: base64Data,
                  fileName: outMime.includes('mp4') ? 'voice_command.m4a' : 'voice_command.webm',
                  kind: 'audio',
                },
              ],
            });

            setIsLoading(false);
            setVoiceStatusNote(null);

            const rawTranscript = (directResult.text || '').replace(/^["'«»\s]+|["'«»\s]+$/g, '').trim();
            const looksLikeRefusal =
              !rawTranscript ||
              rawTranscript === BUSY_ASSISTANT_AR ||
              rawTranscript === BUSY_ASSISTANT_EN ||
              /(?:لم\s*(?:يتم\s*)?(?:ترفق|ارفاق|أرفق)|لا\s*يوجد\s*(?:ملف|مقطع|صوت)|عذراً.*(?:صوت|ملف|مقطع)|cannot\s*(?:hear|access|process)\s*(?:the\s*)?audio|no\s*audio\s*attached)/i.test(
                rawTranscript
              );

            if (!looksLikeRefusal) {
              void handleSendMessage(rawTranscript);
            } else {
              setVoiceStatusNote(
                isAr
                  ? 'تعذر تفريغ الكلام صوتياً — يمكنك الكتابة مباشرة أو استخدام زر "عزف حي".'
                  : 'Could not transcribe speech — type below or use Live Music.'
              );
            }
          } catch {
            setIsLoading(false);
            setVoiceStatusNote(isAr ? 'حدث خطأ أثناء معالجة الصوت.' : 'Error processing audio.');
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setIsListening(true);
        return;
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setVoiceStatusNote(isAr ? 'تم رفض إذن الميكروفون. يرجى السماح له من إعدادات الجهاز.' : 'Microphone permission denied.');
        } else {
          setVoiceStatusNote(isAr ? 'تعذر تشغيل الميكروفون في هذا المتصفح.' : 'Could not start microphone.');
        }
        setIsListening(false);
        return;
      }
    }

    const commitVoiceTranscript = () => {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (committedVoiceRef.current) return;
      const finalTxt = lastTranscriptRef.current.trim();
      committedVoiceRef.current = true;
      try {
        recognitionRef.current?.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
      if (finalTxt) {
        void handleSendMessage(finalTxt);
      }
    };

    try {
      setVoiceStatusNote(null);
      lastTranscriptRef.current = '';
      committedVoiceRef.current = false;
      const recognition = new SpeechRec();
      recognition.lang = voiceLang === 'en' ? 'en-US' : 'ar-SA';
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const t = event.results[i]?.[0]?.transcript;
          if (t) parts.push(t);
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          lastTranscriptRef.current = combined;
          setInputText(combined);
          if (silenceTimerRef.current !== null) {
            window.clearTimeout(silenceTimerRef.current);
          }
          silenceTimerRef.current = window.setTimeout(() => {
            commitVoiceTranscript();
          }, 800);
        }
      };

      recognition.onerror = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        setIsListening(false);
        recognitionRef.current = null;
        if (!_silentUnsupported && !committedVoiceRef.current) {
          setVoiceStatusNote(
            isAr
              ? 'تعذر التقاط الكلام — تأكد من إذن الميكروفون أو اكتب الطلب مباشرة.'
              : 'Could not capture audio — check mic permission or type below.'
          );
        }
      };

      recognition.onend = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (!committedVoiceRef.current && lastTranscriptRef.current.trim()) {
          commitVoiceTranscript();
          return;
        }
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognition.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
    }
  };

  const handleToggleMusicListening = async () => {
    if (isLoading || isPreparingAttachment) return;

    // Instantly unlock Web AudioContext in user gesture for iOS WKWebView
    createAndUnlockAudioContext();
    void ensureNativeAudioPermission();

    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
    }

    if (isMusicListening && musicSessionRef.current) {
      musicSessionRef.current.stopAndFinish();
      return;
    }

    setVoiceStatusNote(null);
    setIsMusicListening(true);
    setMusicProgress({
      elapsedMs: 0,
      totalMs: 12000,
      currentNoteLabel: null,
      detectedNotesCount: 0,
      levelRms: 0,
    });

    const session = startLiveMusicalListening({
      durationMs: 12000,
      onProgress: (p) => setMusicProgress(p),
    });
    musicSessionRef.current = session;

    const result = await session.resultPromise;
    musicSessionRef.current = null;
    setIsMusicListening(false);
    setMusicProgress(null);

    if (result.cancelled) return;

    const { telemetry, audioInlineData } = result;
    const typedHint = inputText.trim();
    if (typedHint) {
      setInputText('');
    }

    const effectiveLiveLang: 'ar' | 'en' = typedHint ? detectMessageLanguage(typedHint) : lang;
    const liveIsAr = effectiveLiveLang === 'ar';

    if (!telemetry.hasMusicalSignal) {
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const unclearMsg = liveIsAr
        ? UNCLEAR_PLAYING_MESSAGE_AR
        : 'Could not detect a clear musical melody. Please play louder or closer to the microphone and try again.';
      const listenLabel = liveIsAr
        ? `🎵 استماع مباشر للعزف (${telemetry.durationSec.toFixed(1)}ث)`
        : `🎵 Live Play Capture (${telemetry.durationSec.toFixed(1)}s)`;
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_mic_u`,
          sender: 'user',
          text: typedHint ? `${typedHint}\n${listenLabel}` : listenLabel,
          timestamp: nowTime,
        },
        {
          id: `${Date.now() + 1}_mic_empty`,
          sender: 'assistant',
          text: unclearMsg,
          timestamp: nowTime,
        },
      ]);
      speakText(unclearMsg);
      return;
    }

    const detectedSeqText = liveIsAr
      ? telemetry.bilingualSequenceText || telemetry.noteSequencePreview.join(' ← ')
      : telemetry.noteSequencePreview.join(' → ') || telemetry.bilingualSequenceText;
    const measuredReadoutLines = liveIsAr
      ? [
          detectedSeqText ? `• تتابع النوتات الملتقطة: ${detectedSeqText}` : '',
          telemetry.tonicLabelAr ? `• نغمة الركوز (Tonic): ${telemetry.tonicLabelAr}` : '',
          telemetry.detectedQuarterTones.length > 0
            ? `• علامات التشريق (-50¢): ${telemetry.detectedQuarterTones.join('، ')}`
            : '• علامات التشريق (-50¢): بدون ربع تون (0¢)',
          telemetry.topMaqam
            ? `• المقام / الطبع المطابق: ${telemetry.topMaqam.nameAr} (نسبة التطابق ${telemetry.topMaqam.confidencePct}%)`
            : '',
          telemetry.estimatedTempoBpm ? `• الإيقاع التقريبي: ~${telemetry.estimatedTempoBpm} BPM` : '',
        ].filter(Boolean)
      : [
          detectedSeqText ? `• Detected Notes: ${detectedSeqText}` : '',
          telemetry.tonicLabel ? `• Tonic Note: ${telemetry.tonicLabel}` : '',
          telemetry.detectedQuarterTones.length > 0
            ? `• Quarter-Tones (-50¢): ${telemetry.detectedQuarterTones.join(', ')}`
            : '• Quarter-Tones (-50¢): None (0¢)',
          telemetry.topMaqam
            ? `• Closest Maqam: ${telemetry.topMaqam.nameEn} (${telemetry.topMaqam.confidencePct}% match)`
            : '',
          telemetry.estimatedTempoBpm ? `• Estimated Tempo: ~${telemetry.estimatedTempoBpm} BPM` : '',
        ].filter(Boolean);
    const livePitchSummaryText = measuredReadoutLines.join('\n');

    const userBubbleText = liveIsAr
      ? typedHint
        ? `${typedHint}\n🎵 ${telemetry.uiSummaryAr}`
        : `🎵 استماع مباشر للعزف (${telemetry.durationSec.toFixed(1)}ث) — ${telemetry.uiSummaryAr}`
      : typedHint
        ? `${typedHint}\n🎵 ${telemetry.uiSummaryEn}`
        : `🎵 Live Play Capture (${telemetry.durationSec.toFixed(1)}s) — ${telemetry.uiSummaryEn}`;

    const promptForGemini = [
      typedHint ||
        (liveIsAr
          ? 'استمعت الآن إلى عزفي الحي من الميكروفون/الأورج. قدّم تعليقاً موسيقياً موجزاً ومفيداً بناءً على النوتات والمقام والتشريق والـ Tempo المقاسة، مع نصائح عملية للأداء.'
          : 'You just listened to my live playing from the mic/keyboard. Give a brief, helpful musical analysis based on the measured notes, maqam, quarter-tones, and tempo, with practical playing tips.'),
      '',
      telemetry.summaryTextForGemini,
    ].join('\n');

    await dispatchMessageWithPayload({
      displayUserText: userBubbleText,
      promptForModel: promptForGemini,
      mediaAttachments: audioInlineData
        ? [{ mimeType: audioInlineData.mimeType, data: audioInlineData.data, fileName: 'live_capture.wav', kind: 'audio' }]
        : undefined,
      technicalSummaryText: telemetry.summaryTextForGemini,
      livePitchSummaryText,
      liveApplyMaqamAction: telemetry.applyMaqamAction,
      msgLang: effectiveLiveLang,
    });
  };

  const executeToolCalls = (
    toolCalls: HybridFunctionCall[],
    replyLang: 'ar' | 'en' = 'ar',
    sourceUserMessage: string = ''
  ): string[] => {
    if (!hasExplicitExecutionCommand(sourceUserMessage)) {
      return [];
    }
    const executedSummaries: string[] = [];
    for (const tc of toolCalls) {
      const res = executeUnifiedAppCommand(
        tc,
        {
          lang: replyLang,
          activeBrand,
          keyboardMode,
          activeQuarterNotes,
          onApplyMaqam,
          onResetTashreeq,
          onPanic,
        },
        sourceUserMessage
      );
      if (res.handled && res.summaryText) {
        executedSummaries.push(res.summaryText);
      }
    }
    return executedSummaries;
  };

  const clearPendingAttachment = (revokeIfUnused = true) => {
    if (revokeIfUnused && pendingAttachment?.previewUrl) {
      try {
        URL.revokeObjectURL(pendingAttachment.previewUrl);
      } catch {}
    }
    setPendingAttachment(null);
    setAttachmentError(null);
  };

  const handleFilePicked = async (
    event: React.ChangeEvent<HTMLInputElement>,
    forcedKind?: 'image' | 'video' | 'auto'
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setAttachmentError(null);
    setIsPreparingAttachment(true);
    try {
      const analyzed = await analyzeSelectedFileForCopilot(file, forcedKind);
      if (pendingAttachment?.previewUrl) {
        try {
          URL.revokeObjectURL(pendingAttachment.previewUrl);
        } catch {}
      }
      if (analyzed.previewUrl) {
        objectUrlsRef.current.push(analyzed.previewUrl);
      }
      setPendingAttachment(analyzed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : (isAr ? 'تعذر قراءة الملف المختار.' : 'Could not read the selected file.');
      setAttachmentError(msg);
    } finally {
      setIsPreparingAttachment(false);
    }
  };

  const buildDefaultPromptForAttachment = (att: AnalyzedAttachment): string => {
    if (att.kind === 'image') {
      return isAr
        ? 'افحص هذه الصورة بدقة واقرأ النصوص أو الأزرار أو شاشة الأورج أو الكابلات الظاهرة وأخبرني بالتفاصيل والتوصيات المناسبة. إذا كانت غير واضحة فأخبرني بلطف لالتقاط صورة أوضح.'
        : 'Inspect this image carefully, read any visible text, buttons, keyboard screen or cables, and tell me the details and recommendations. If unclear, kindly ask for a clearer photo.';
    }
    if (att.kind === 'video') {
      return isAr
        ? 'حلل هذا الفيديو واستمع إلى صوته وعزفه وإطاراته المرفقة، وحدد المقام ونغمة الركوز والإيقاع والأداء بدقة دون تخمين.'
        : 'Analyze this video, listen to its audio and inspect attached frames to identify the maqam, tonic, rhythm, and performance accurately without guessing.';
    }
    if (att.kind === 'audio') {
      return isAr
        ? `استمع إلى هذا المقطع الصوتي (${att.fileName}) وحلّل المقام، نغمة الركوز، التشريق (-50 سنت)، ونقاوة الصوت.`
        : `Listen to this audio clip (${att.fileName}) and analyze the maqam, tonic note, quarter-tone tuning (-50 cents), and audio clarity.`;
    }
    return isAr
      ? `افحص هذا الملف الموسيقي (${att.fileName}) وقيّم توافقه وجودته وكيفية تشغيله أو تحميله على الأورج والتطبيق.`
      : `Inspect this musical file (${att.fileName}) and evaluate its compatibility, quality, and how to load or play it on the keyboard and app.`;
  };

  const dispatchMessageWithPayload = async (params: {
    displayUserText: string;
    promptForModel: string;
    uiAttachment?: ChatMessageAttachment;
    mediaAttachments?: Array<MediaInlineData & { fileName?: string; kind?: string }>;
    fileAnalysisReport?: Record<string, unknown>;
    technicalSummaryText?: string;
    livePitchSummaryText?: string;
    liveApplyMaqamAction?: ApplyMaqamActionPayload;
    hasIndexedSetAttachment?: boolean;
    hasEmptyPromptOnSetUpload?: boolean;
    msgLang: 'ar' | 'en';
  }) => {
    const {
      displayUserText,
      promptForModel,
      uiAttachment,
      mediaAttachments,
      fileAnalysisReport,
      technicalSummaryText,
      livePitchSummaryText,
      liveApplyMaqamAction,
      hasIndexedSetAttachment,
      hasEmptyPromptOnSetUpload,
      msgLang,
    } = params;

    isUserScrolledUpRef.current = false;
    setShowScrollBottomBtn(false);

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text: displayUserText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachment: uiAttachment,
    };

    const recentHistory = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-25)
      .map((m) => ({ sender: m.sender, text: m.text }));

    setMessages((prev) => [...prev, userMessage]);

    const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const hasMedia = Boolean(mediaAttachments && mediaAttachments.length > 0);

    // Run Set Manager & Combi Engine handler FIRST (works both offline & online inside local memory for .SET/.PCG/.KSC/.ZIP)
    if (!hasMedia && !livePitchSummaryText) {
      const setQuery = hasIndexedSetAttachment && hasEmptyPromptOnSetUpload
        ? 'اعطيني قائمة محتوى السيت'
        : promptForModel;
      if (hasIndexedSetAttachment || !fileAnalysisReport) {
        try {
          let setIntentRes = await tryHandleSetManagerCopilotIntent(setQuery, msgLang);
          if (hasIndexedSetAttachment && (!setIntentRes?.handled || !setIntentRes.replyText)) {
            setIntentRes = await tryHandleSetManagerCopilotIntent('اعطيني قائمة محتوى السيت', msgLang);
          }
          if (setIntentRes?.handled && setIntentRes.replyText) {
            setMessages((prev) => [
              ...prev,
              {
                id: `${Date.now()}_set_mgr`,
                sender: 'assistant',
                text: setIntentRes.replyText!,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                choiceOptions: setIntentRes.choiceOptions,
                downloadPack: setIntentRes.downloadPack,
              },
            ]);
            speakText(setIntentRes.replyText);
            return;
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : (msgLang === 'ar' ? 'تعذر استخراج الملف من السيت.' : 'Could not extract file from SET.');
          setMessages((prev) => [
            ...prev,
            {
              id: `${Date.now()}_set_err`,
              sender: 'assistant',
              text: errMsg,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            },
          ]);
          return;
        }
      }
    }

    // Run deterministic Stage/Bank-Lock & Maqam Engine BEFORE calling remote AI when no media/file is attached
    if (!hasMedia && !fileAnalysisReport && !livePitchSummaryText) {
      const localPrecheck = runBuiltInSmartCopilot(promptForModel, {
        lang: msgLang,
        activeBrand,
        keyboardMode,
        activeQuarterNotes,
        activeTab,
        skipEncyclopediaWhenOnline: currentlyOnline,
        onApplyMaqam,
        onResetTashreeq,
        onPanic,
      });
      if (localPrecheck.handled && localPrecheck.replyText) {
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_local`,
            sender: 'assistant',
            text: localPrecheck.replyText!,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            choiceOptions: localPrecheck.choiceOptions,
            applyMaqamAction: localPrecheck.applyMaqamAction,
            downloadPack: localPrecheck.downloadPack,
          },
        ]);
        speakText(localPrecheck.replyText);
        return;
      }
    }

    if (!currentlyOnline) {
      if (livePitchSummaryText) {
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_offline_pitch`,
            sender: 'assistant',
            text: livePitchSummaryText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            applyMaqamAction: liveApplyMaqamAction,
          },
        ]);
        return;
      }

      if (fileAnalysisReport) {
        const localSummary = technicalSummaryText || (msgLang === 'ar' ? BUSY_ASSISTANT_AR : BUSY_ASSISTANT_EN);
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_offline_file`,
            sender: 'assistant',
            text: localSummary,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        return;
      }

      if (hasMedia) {
        const busyOffline = msgLang === 'ar' ? BUSY_ASSISTANT_AR : BUSY_ASSISTANT_EN;
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_offline_media`,
            sender: 'assistant',
            text: busyOffline,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        return;
      }

      const localResult = runBuiltInSmartCopilot(promptForModel, {
        lang: msgLang,
        activeBrand,
        keyboardMode,
        activeQuarterNotes,
        activeTab,
        skipEncyclopediaWhenOnline: false,
        onApplyMaqam,
        onResetTashreeq,
        onPanic,
      });

      const offlineMsg =
        (localResult.handled && localResult.replyText) ||
        matchOfflineEncyclopediaOnly(promptForModel, msgLang, activeTab, activeQuarterNotes) ||
        buildLocalFallbackHelpReply(msgLang);

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_offline`,
          sender: 'assistant',
          text: offlineMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          choiceOptions: localResult.choiceOptions,
          applyMaqamAction: localResult.applyMaqamAction,
        },
      ]);
      speakText(offlineMsg);
      return;
    }

    setIsLoading(true);

    try {
      const attachmentPayload: HybridAttachmentPayload | undefined =
        mediaAttachments || fileAnalysisReport || technicalSummaryText
          ? {
              mediaAttachments,
              fileAnalysisReport,
              technicalSummaryText,
            }
          : undefined;

      const contextPayload = buildHybridAiContextPayload(msgLang, activeBrand, activeQuarterNotes, activeTab);
      const hybridReply = await queryHybridGeminiBrain(
        promptForModel,
        msgLang,
        recentHistory,
        contextPayload,
        attachmentPayload
      );

      if (hybridReply) {
        let toolSummaries: string[] = [];
        if (
          !hasMedia &&
          !fileAnalysisReport &&
          !livePitchSummaryText &&
          hybridReply.source === 'gemini' &&
          hybridReply.functionCalls.length > 0 &&
          hasExplicitExecutionCommand(promptForModel)
        ) {
          toolSummaries = executeToolCalls(hybridReply.functionCalls, msgLang, promptForModel);
        }

        const replyParts = [...toolSummaries];
        if (livePitchSummaryText) {
          replyParts.push(livePitchSummaryText);
        }
        const rawAiText = hybridReply.text?.trim() || '';
        const isGenericBusy = rawAiText === BUSY_ASSISTANT_AR || rawAiText === BUSY_ASSISTANT_EN;
        if (rawAiText && !(livePitchSummaryText && isGenericBusy)) {
          if (toolSummaries.length === 0 || !toolSummaries.some((s) => rawAiText.includes(s))) {
            replyParts.push(rawAiText);
          }
        }

        const assistantReplyText =
          replyParts.join('\n\n') || (msgLang === 'ar' ? BUSY_ASSISTANT_AR : BUSY_ASSISTANT_EN);

        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_ai`,
            sender: 'assistant',
            text: assistantReplyText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            applyMaqamAction: liveApplyMaqamAction,
          },
        ]);
        speakText(assistantReplyText);
        return;
      }

      const hasImageAttachment = Boolean(mediaAttachments?.some((m) => m.mimeType?.startsWith('image/')));
      const visionFallbackMsg =
        msgLang === 'ar'
          ? 'تعذر الوصول إلى نموذج الرؤية البصرية (Vision) لتحليل الصورة حالياً — تأكد من الاتصال بالخادم وحاول مجدداً.'
          : 'Could not reach the Vision model to analyze this image right now — please verify your server connection and try again.';
      const fallbackMsg = livePitchSummaryText || (hasImageAttachment ? visionFallbackMsg : msgLang === 'ar' ? BUSY_ASSISTANT_AR : BUSY_ASSISTANT_EN);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_online_err`,
          sender: 'assistant',
          text: fallbackMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          applyMaqamAction: liveApplyMaqamAction,
        },
      ]);
    } catch {
      const hasImageAttachment = Boolean(mediaAttachments?.some((m) => m.mimeType?.startsWith('image/')));
      const visionErrorText =
        msgLang === 'ar'
          ? 'تعذر الوصول إلى نموذج الرؤية البصرية (Vision) لتحليل الصورة حالياً.'
          : 'Unable to reach the Vision model for image analysis right now.';
      const errorText = livePitchSummaryText || (hasImageAttachment ? visionErrorText : msgLang === 'ar' ? BUSY_ASSISTANT_AR : BUSY_ASSISTANT_EN);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_err`,
          sender: 'assistant',
          text: errorText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          applyMaqamAction: liveApplyMaqamAction,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendMessage = async (overrideText?: string) => {
    const rawTypedText = (overrideText !== undefined ? overrideText : inputText).trim();
    const attached = overrideText === undefined ? pendingAttachment : null;
    if ((!rawTypedText && !attached) || isLoading || isPreparingAttachment) return;

    if (overrideText === undefined) {
      setInputText('');
      if (attached) {
        setPendingAttachment(null);
        setAttachmentError(null);
      }
    }
    setVoiceStatusNote(null);

    const displayUserText =
      rawTypedText ||
      (attached?.kind === 'image'
        ? (isAr ? `📷 فحص صورة: ${attached.fileName}` : `📷 Inspect Image: ${attached.fileName}`)
        : attached?.kind === 'video'
          ? (isAr ? `🎬 فحص فيديو: ${attached.fileName}` : `🎬 Inspect Video: ${attached.fileName}`)
          : attached?.kind === 'audio'
            ? (isAr ? `🎵 فحص صوت: ${attached.fileName}` : `🎵 Inspect Audio: ${attached.fileName}`)
            : (isAr ? `📂 فحص ملف: ${attached?.fileName || 'ملف موسيقي'}` : `📂 Inspect File: ${attached?.fileName || 'Music File'}`));

    const promptForModel = rawTypedText || (attached ? buildDefaultPromptForAttachment(attached) : '');
    const msgLang = rawTypedText ? detectMessageLanguage(promptForModel) : lang;

    const mediaParts: Array<MediaInlineData & { fileName?: string; kind?: string }> = [];
    if (attached?.inlineData) {
      mediaParts.push({
        ...attached.inlineData,
        fileName: attached.fileName,
        kind: attached.kind,
      });
    }
    if (attached?.additionalInlineData) {
      for (const extra of attached.additionalInlineData) {
        mediaParts.push({
          ...extra,
          fileName: attached.fileName,
          kind: extra.mimeType.startsWith('audio/') ? 'audio' : attached.kind,
        });
      }
    }

    await dispatchMessageWithPayload({
      displayUserText,
      promptForModel,
      uiAttachment: attached
        ? {
            kind: attached.kind,
            fileName: attached.fileName,
            badgeText: attached.badgeText,
            previewUrl: attached.previewUrl,
          }
        : undefined,
      mediaAttachments: mediaParts.length > 0 ? mediaParts : undefined,
      fileAnalysisReport: attached?.fileAnalysisReport
        ? (attached.fileAnalysisReport as unknown as Record<string, unknown>)
        : undefined,
      technicalSummaryText: attached?.technicalSummaryText,
      hasIndexedSetAttachment: Boolean(attached?.indexedCatalog),
      hasEmptyPromptOnSetUpload: Boolean(attached?.indexedCatalog && !rawTypedText),
      msgLang,
    });
  };

  const handleClose = () => {
    stopSpeechAndListening();
    onClose();
  };

  const handleDownloadPack = async (messageId: string, pack: CopilotDownloadPackPayload) => {
    setDownloadingPackId(messageId);
    try {
      await saveOrShareBlobCrossPlatform(
        pack.blob,
        pack.filename,
        isAr ? `تحميل / مشاركة ${pack.filename}` : `Save / Share ${pack.filename}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setAttachmentError(msg || (isAr ? 'تعذر تنزيل ملف .SET.zip.' : 'Failed downloading .SET.zip.'));
      }
    } finally {
      setDownloadingPackId(null);
    }
  };

  const handleChoiceSelect = async (opt: CopilotChoiceOption) => {
    if (opt.kind === 'set_item') {
      if (isLoading) return;
      setIsLoading(true);
      try {
        const res = await executeSetChoiceOption(opt, lang);
        if (res.handled && res.replyText) {
          setMessages((prev) => [
            ...prev,
            {
              id: `${Date.now()}_set_choice_ok`,
              sender: 'assistant',
              text: res.replyText!,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              downloadPack: res.downloadPack,
            },
          ]);
          speakText(res.replyText);
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : (isAr ? 'تعذر استخراج الملف المختار.' : 'Could not extract the selected file.');
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_set_choice_err`,
            sender: 'assistant',
            text: errMsg,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } finally {
        setIsLoading(false);
      }
      return;
    }

    const res = executeChoiceOption(opt, {
      lang,
      activeBrand,
      keyboardMode,
      activeQuarterNotes,
      activeTab,
      onApplyMaqam,
      onResetTashreeq,
      onPanic,
    });
    if (res.handled && res.replyText) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_choice_ok`,
          sender: 'assistant',
          text: res.replyText!,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(res.replyText);
    }
  };

  const handleApplyMaqamButton = (action: ApplyMaqamActionPayload) => {
    if (action.isNatural || action.quarterNotes.length === 0) {
      onResetTashreeq();
      const confirmTxt = isAr
        ? `تم إعادة ضبط التشريق إلى الوضع الطبيعي (0¢) — ${action.nameAr} على الأورج.`
        : `Scale tuning reset to Natural (0¢) — ${action.nameAr}.`;
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_maqam_reset`,
          sender: 'assistant',
          text: confirmTxt,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      return;
    }
    onApplyMaqam(action.quarterNotes, action.nameAr);
    const confirmTxt = isAr
      ? `تم تطبيق تشريق ${action.nameAr} (${action.quarterNotes.map((n) => `${n} -50¢`).join(' · ')}) على الأورج بنجاح.`
      : `Applied ${action.nameAr} quarter-tone tuning (${action.quarterNotes.map((n) => `${n} -50¢`).join(' · ')}) to keyboard.`;
    setMessages((prev) => [
      ...prev,
      {
        id: `${Date.now()}_maqam_applied`,
        sender: 'assistant',
        text: confirmTxt,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  };

  const listenPct = musicProgress
    ? Math.min(100, Math.round((musicProgress.elapsedMs / Math.max(1, musicProgress.totalMs)) * 100))
    : 0;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      style={{
        unicodeBidi: 'plaintext',
        ...(viewportBox ? { top: `${viewportBox.top}px`, height: `${viewportBox.height}px` } : {}),
      }}
      className="fixed inset-x-0 top-0 z-[10050] bg-[#05060A] text-white flex flex-col w-full h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-hidden"
    >
      {/* Dedicated Full-Screen Page Top Navigation Bar */}
      <header className="px-3 sm:px-5 py-2.5 bg-[#0B0D14]/95 border-b border-[#F5D061]/25 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] px-3 rounded-xl bg-[#131722] hover:bg-[#1B2130] border border-[#F5D061]/35 text-[#F5D061] font-bold text-xs flex items-center gap-1.5 active:scale-95 transition-all shrink-0 cursor-pointer"
            aria-label={isAr ? 'العودة للشاشة الرئيسية' : 'Back to Stage'}
          >
            {isAr ? <ArrowRight className="w-4 h-4 shrink-0" /> : <ArrowLeft className="w-4 h-4 shrink-0" />}
            <span>{isAr ? 'رجوع' : 'Back'}</span>
          </button>

          <div className="min-w-0 flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-[#F5D061]/15 border border-[#F5D061]/40 flex items-center justify-center text-[#F5D061] shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-black text-white truncate leading-tight">
                {isAr ? 'المساعد الذكي' : 'Smart Copilot'}
              </h1>
              <p className="text-[11px] text-neutral-400 truncate leading-tight">
                {activeSetCatalog
                  ? isAr
                    ? `السيت المتصل: ${activeSetCatalog.setName} (${activeSetCatalog.sounds.length} صوت · ${activeSetCatalog.combis.length} كومبي)`
                    : `SET: ${activeSetCatalog.setName} (${activeSetCatalog.sounds.length} sounds · ${activeSetCatalog.combis.length} combis)`
                  : isOnline
                    ? isAr
                      ? 'متصل · تحليل العزف والملفات والمقامات'
                      : 'Online · Live Musical & Files AI'
                    : isAr
                      ? 'وضع الأوفلاين · أوامر المسرح'
                      : 'Offline · Stage Controls'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setVoiceLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
            className="min-h-[44px] min-w-[48px] px-3 rounded-xl border bg-[#10131C] border-[#F5D061]/35 text-[#F5D061] text-xs font-bold active:scale-95 transition-all cursor-pointer"
            title={isAr ? 'تبديل لغة الإملاء الصوتي' : 'Switch Dictation Language'}
          >
            {voiceLang === 'ar' ? 'عربي' : 'EN'}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsSpeakingEnabled((prev) => {
                if (prev && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  try {
                    window.speechSynthesis.cancel();
                  } catch {}
                }
                return !prev;
              });
            }}
            className={`w-11 h-11 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
              isSpeakingEnabled
                ? 'bg-[#F5D061]/20 border-[#F5D061]/55 text-[#F5D061]'
                : 'bg-[#10131C] border-neutral-800 text-neutral-400 hover:text-neutral-200'
            }`}
            title={isSpeakingEnabled ? (isAr ? 'إيقاف الرد الصوتي' : 'Mute Voice Reply') : (isAr ? 'تفعيل الرد الصوتي' : 'Enable Voice Reply')}
            aria-label={isSpeakingEnabled ? (isAr ? 'إيقاف الرد الصوتي' : 'Mute Voice Reply') : (isAr ? 'تفعيل الرد الصوتي' : 'Enable Voice Reply')}
          >
            {isSpeakingEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Main Chat Canvas with Smart Auto-Scroll */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={chatScrollRef}
          onScroll={handleChatScroll}
          className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4"
        >
          <div className="max-w-3xl mx-auto w-full space-y-4 text-sm">
            {messages.map((m) => {
              const isUser = m.sender === 'user';
              const msgDir = detectMessageLanguage(m.text) === 'ar' ? 'rtl' : 'ltr';
              return (
                <div key={m.id} className={`flex gap-2.5 sm:gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isUser ? 'bg-[#38BDF8]/20 text-[#38BDF8]' : 'bg-[#F5D061]/20 text-[#F5D061]'
                    }`}
                  >
                    {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
                  </div>

                  <div
                    dir={msgDir}
                    style={{ unicodeBidi: 'plaintext' }}
                    className={`max-w-[85%] sm:max-w-[78%] px-4 py-3 rounded-2xl shadow-md leading-relaxed text-[14px] sm:text-[15px] ${
                      isUser
                        ? 'bg-[#14233C] text-white border border-[#38BDF8]/30 rounded-ee-none'
                        : 'bg-[#11141E] text-neutral-100 border border-neutral-800 rounded-es-none'
                    }`}
                  >
                    {m.attachment && (
                      <div className="mb-2.5">
                        {m.attachment.kind === 'image' && m.attachment.previewUrl ? (
                          <img
                            src={m.attachment.previewUrl}
                            alt={m.attachment.fileName}
                            className="max-h-56 w-auto rounded-xl border border-white/15 object-cover mb-1.5"
                          />
                        ) : m.attachment.kind === 'video' && m.attachment.previewUrl ? (
                          <video
                            src={m.attachment.previewUrl}
                            controls
                            playsInline
                            className="max-h-56 w-full rounded-xl border border-white/15 bg-black mb-1.5"
                          />
                        ) : null}
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/40 border border-white/15 text-[11px] text-[#FDE68A]">
                          <span>{m.attachment.badgeText}</span>
                        </div>
                      </div>
                    )}
                    <p className="whitespace-pre-wrap break-words" style={{ unicodeBidi: 'plaintext' }}>
                      {m.text}
                    </p>

                    {!isUser && m.choiceOptions && m.choiceOptions.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {m.choiceOptions.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void handleChoiceSelect(opt)}
                            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#161E31] hover:bg-[#1E2942] border border-[#38BDF8]/50 text-[#BAE6FD] text-xs font-bold active:scale-95 transition-all cursor-pointer text-start"
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {!isUser && m.downloadPack && (
                      <div className="mt-3 rounded-xl bg-[#090F1B] border border-[#F5D061]/55 p-3 space-y-2.5 shadow-[0_6px_18px_rgba(0,0,0,0.45)]">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-[#F5D061]/20 border border-[#F5D061]/45 flex items-center justify-center text-[#F5D061] shrink-0">
                              <FileArchive className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-white truncate" dir="ltr">
                                {m.downloadPack.filename}
                              </div>
                              <div className="text-[11px] text-amber-200/85 truncate">
                                {m.downloadPack.itemType === 'combi'
                                  ? isAr
                                    ? 'كومبي / أداء كامل (Combi / Perform)'
                                    : 'Combi / Performance Pack'
                                  : isAr
                                    ? 'صوت مفرد كامل (Program / Sound)'
                                    : 'Single Program / Sound Pack'}{' '}
                                · {formatFileSize(m.downloadPack.sizeBytes)}
                              </div>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold shrink-0">
                            .SET.zip
                          </span>
                        </div>

                        <div className="text-[11px] text-neutral-300 font-mono flex flex-wrap gap-x-3 gap-y-1" dir="ltr">
                          {m.downloadPack.soundFilesCount > 0 && <span>{m.downloadPack.soundFilesCount} PCG</span>}
                          {m.downloadPack.performFilesCount > 0 && <span>{m.downloadPack.performFilesCount} PRF/KST</span>}
                          <span>{m.downloadPack.kmpFilesCount} KMP</span>
                          <span>{m.downloadPack.pcmFilesCount} PCM</span>
                          <span>{m.downloadPack.totalFiles} files</span>
                        </div>

                        <button
                          type="button"
                          disabled={downloadingPackId === m.id}
                          onClick={() => void handleDownloadPack(m.id, m.downloadPack!)}
                          className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#F5D061] hover:bg-amber-300 text-[#0B0D12] font-black text-xs flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer disabled:opacity-50 shadow-[0_0_14px_rgba(245,208,97,0.3)]"
                        >
                          {downloadingPackId === m.id ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <Download className="w-4 h-4 shrink-0" />
                          )}
                          <span className="truncate">
                            {isAr
                              ? `تحميل ${m.downloadPack.filename}`
                              : `Download ${m.downloadPack.filename}`}
                          </span>
                        </button>
                      </div>
                    )}

                    {!isUser && m.applyMaqamAction && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => handleApplyMaqamButton(m.applyMaqamAction!)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#16281E] hover:bg-[#1E3829] border border-emerald-400/60 text-emerald-200 text-xs font-extrabold flex items-center gap-2 active:scale-95 transition-all cursor-pointer shadow-[0_0_12px_rgba(16,185,129,0.2)]"
                        >
                          <Sliders className="w-4 h-4 text-emerald-300 shrink-0" />
                          <span>
                            {m.applyMaqamAction.isNatural || m.applyMaqamAction.quarterNotes.length === 0
                              ? (isAr ? `تطبيق ${m.applyMaqamAction.nameAr} (0¢) على الأورج` : `Apply ${m.applyMaqamAction.nameAr} (0¢)`)
                              : (isAr ? `تطبيق تشريق ${m.applyMaqamAction.nameAr} على الأورج` : `Apply ${m.applyMaqamAction.nameAr} Tuning`)}
                          </span>
                        </button>
                      </div>
                    )}

                    <span className="text-[10px] text-neutral-500 mt-1.5 block text-start">{m.timestamp}</span>
                  </div>
                </div>
              );
            })}

            {isLoading && (
              <div className="flex gap-3 items-center text-neutral-300 text-sm py-2">
                <div className="w-8 h-8 rounded-xl bg-[#F5D061]/20 text-[#F5D061] flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="bg-[#11141E] border border-neutral-800 px-4 py-2.5 rounded-2xl flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-[#F5D061]" />
                  <span>{isAr ? 'جاري التحليل والرد...' : 'Thinking & analyzing...'}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Floating Scroll-to-Bottom Button when user scrolls up */}
        {showScrollBottomBtn && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 min-h-[40px] px-4 py-2 rounded-full bg-[#131826]/95 hover:bg-[#1B2235] border border-[#F5D061]/70 text-[#F5D061] text-xs font-bold shadow-[0_8px_24px_rgba(0,0,0,0.85)] flex items-center gap-1.5 backdrop-blur-md active:scale-95 transition-all cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>{isAr ? 'للأسفل' : 'Bottom'}</span>
          </button>
        )}
      </div>

      {/* Hidden File Picker (SET / MIDI / PDF / TXT / Audio) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="*/*"
        className="hidden"
        onChange={(e) => void handleFilePicked(e, 'auto')}
      />

      {/* Live Musical Listening Meter Banner */}
      {isMusicListening && musicProgress && (
        <div className="bg-[#0E1624] border-t border-emerald-400/40 px-3 sm:px-6 py-2.5 shrink-0">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center text-emerald-300 animate-pulse shrink-0">
                <Music2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-emerald-200 flex items-center gap-2">
                  <span>{isAr ? 'جاري الاستماع للعزف وتحليل المقام...' : 'Listening & analyzing Maqam...'}</span>
                  {musicProgress.currentNoteLabel && (
                    <span dir="ltr" className="px-2 py-0.5 rounded bg-emerald-500/25 text-white font-mono">
                      {musicProgress.currentNoteLabel}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 w-48 sm:w-64 h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-100"
                    style={{ width: `${listenPct}%` }}
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => musicSessionRef.current?.stopAndFinish()}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080D] font-black text-xs flex items-center gap-1.5 shrink-0 active:scale-95 transition-all cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{isAr ? 'تحليل الآن' : 'Analyze Now'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Attachment Preview Tray */}
      {(isPreparingAttachment || attachmentError || pendingAttachment) && (
        <div className="px-3 sm:px-6 py-2 bg-[#0C0F18] border-t border-[#F5D061]/25 shrink-0">
          <div className="max-w-3xl mx-auto">
            {isPreparingAttachment && (
              <div className="flex items-center gap-2 text-xs text-[#F5D061] py-1">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{isAr ? 'جاري تجهيز وضغط الملف وتحليله...' : 'Preparing, compressing & analyzing file...'}</span>
              </div>
            )}

            {attachmentError && !isPreparingAttachment && (
              <div className="flex items-center justify-between gap-2 text-xs text-rose-300 bg-rose-950/40 border border-rose-500/35 rounded-xl px-3 py-2">
                <span className="truncate">{attachmentError}</span>
                <button
                  type="button"
                  onClick={() => setAttachmentError(null)}
                  className="p-1 rounded-md hover:bg-white/10 text-rose-200 shrink-0"
                  aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss alert'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {pendingAttachment && !isPreparingAttachment && (
              <div className="flex items-center justify-between gap-2.5 bg-[#121624] border border-[#F5D061]/40 rounded-xl p-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {pendingAttachment.kind === 'image' && pendingAttachment.previewUrl ? (
                    <img
                      src={pendingAttachment.previewUrl}
                      alt={pendingAttachment.fileName}
                      className="w-12 h-12 rounded-lg object-cover border border-white/15 shrink-0"
                    />
                  ) : pendingAttachment.kind === 'video' && pendingAttachment.previewUrl ? (
                    <div className="w-12 h-12 rounded-lg bg-black border border-[#38BDF8]/40 flex items-center justify-center text-[#38BDF8] shrink-0 overflow-hidden relative">
                      <video
                        src={pendingAttachment.previewUrl}
                        muted
                        playsInline
                        className="w-full h-full object-cover opacity-80"
                      />
                    </div>
                  ) : pendingAttachment.kind === 'audio' ? (
                    <div className="w-11 h-11 rounded-lg bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0">
                      <FileAudio className="w-5 h-5" />
                    </div>
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-[#F5D061]/15 border border-[#F5D061]/45 flex items-center justify-center text-[#F5D061] shrink-0">
                      <FileCode2 className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{pendingAttachment.fileName}</div>
                    <div className="text-[11px] text-amber-200/85 truncate">
                      {isAr && pendingAttachment.fileAnalysisReport
                        ? pendingAttachment.fileAnalysisReport.summaryLinesAr[0] || pendingAttachment.badgeText
                        : pendingAttachment.badgeText}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => clearPendingAttachment(true)}
                  className="w-9 h-9 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  title={isAr ? 'إلغاء المرفق' : 'Remove attachment'}
                  aria-label={isAr ? 'إلغاء المرفق' : 'Remove attachment'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Thumb-Zone Bottom Bar: File Picker + Android-Safe Input & Send + Spacious Voice/Live Music Buttons */}
      <footer className="bg-[#08090E] border-t border-[#F5D061]/25 shrink-0">
        <div className="max-w-3xl mx-auto w-full px-3 sm:px-5 pt-2.5 pb-3.5 space-y-3">
          {/* File Attachment Bar (SET / MIDI / PDF / TXT / Audio only — no Camera/Image/Video) */}
          <div className="flex items-center">
            <button
              type="button"
              disabled={isLoading || isPreparingAttachment || isMusicListening}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 rounded-xl bg-[#19150B] hover:bg-[#261F10] text-[#FDE68A] border border-[#F5D061]/40 text-xs font-bold whitespace-nowrap active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
            >
              <FileCode2 className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'ملف (SET / MIDI / صوت / مستند)' : 'File (SET / MIDI / Audio / Doc)'}</span>
            </button>
          </div>

          {/* Row 1: Full-Width Text Input + Clear w-11 h-11 Send Button */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
            className="flex items-center gap-3"
          >
            <input
              ref={inputRef}
              type="text"
              inputMode="text"
              dir="auto"
              enterKeyHint="send"
              autoComplete="off"
              data-no-taptic="true"
              style={{
                unicodeBidi: 'plaintext',
                userSelect: 'text',
                WebkitUserSelect: 'text',
                pointerEvents: 'auto',
              }}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={() => inputRef.current?.focus()}
              onFocus={() => {
                window.setTimeout(() => scrollToBottom(true), 120);
              }}
              placeholder={isAr ? 'اكتب رسالتك أو اسأل عن أي شيء...' : 'Type your message or ask anything...'}
              className="flex-1 min-w-0 h-11 bg-[#000000] text-white text-sm font-medium placeholder:text-neutral-400 border border-[#F5D061]/70 focus:border-[#FDE047] rounded-xl px-4 outline-none transition-all select-text"
            />

            <button
              type="submit"
              disabled={(!inputText.trim() && !pendingAttachment) || isLoading || isPreparingAttachment || isMusicListening}
              className="w-11 h-11 sm:w-auto sm:px-5 rounded-xl bg-[#F5D061] hover:bg-amber-300 text-[#0B0D12] font-black text-xs disabled:opacity-45 transition-all active:scale-95 shrink-0 cursor-pointer flex items-center justify-center gap-1.5 shadow-[0_0_12px_rgba(245,208,97,0.28)]"
              aria-label={isAr ? 'إرسال' : 'Send'}
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">{isAr ? 'إرسال' : 'Send'}</span>
            </button>
          </form>

          {/* Row 2: Dedicated Spacious Voice Dictation & Live Musical Listening Buttons */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={isLoading || isPreparingAttachment || isMusicListening}
              onClick={() => handleStartListening(false)}
              className={`min-h-[46px] px-4 rounded-xl border font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                isListening
                  ? 'bg-rose-600 border-rose-400 text-white animate-pulse shadow-[0_0_16px_rgba(244,63,94,0.7)]'
                  : 'bg-[#0D1017] border-[#F5D061]/65 text-[#F5D061] hover:bg-[#17150C]'
              }`}
              title={isAr ? 'الإملاء الصوتي بالكلام' : 'Voice Dictation'}
              aria-label={isAr ? 'صوت' : 'Voice'}
            >
              {isListening ? <MicOff className="w-4 h-4 shrink-0" /> : <Mic className="w-4 h-4 shrink-0" />}
              <span>{isListening ? (isAr ? 'إيقاف الصوت' : 'Stop Voice') : (isAr ? 'صوت (إملاء)' : 'Voice (Dictate)')}</span>
            </button>

            <button
              type="button"
              disabled={isLoading || isPreparingAttachment}
              onClick={() => void handleToggleMusicListening()}
              className={`min-h-[46px] px-4 rounded-xl border font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                isMusicListening
                  ? 'bg-emerald-500 border-emerald-300 text-[#05080D] animate-pulse shadow-[0_0_16px_rgba(16,185,129,0.65)]'
                  : 'bg-[#0C1513] border-emerald-400/55 text-emerald-300 hover:bg-[#12221D]'
              }`}
              title={isAr ? 'استماع حي للعزف لمدة 12 ثانية وتحديد المقام والتشريق' : 'Listen to Live Playing & Detect Maqam'}
              aria-label={isAr ? 'عزف حي' : 'Live Music'}
            >
              <Music2 className="w-4 h-4 shrink-0" />
              <span>{isMusicListening ? (isAr ? 'تحليل الآن' : 'Analyze Now') : (isAr ? 'عزف حي (12ث)' : 'Live Play (12s)')}</span>
            </button>
          </div>

          {isListening && (
            <div className="text-[11px] text-[#F5D061] text-center animate-pulse">
              {isAr ? 'جاري الاستماع لصوتك الآن...' : 'Listening to your voice...'}
            </div>
          )}

          {voiceStatusNote && !isListening && !isMusicListening && (
            <div className="text-[11px] text-amber-300/90 text-center" style={{ unicodeBidi: 'plaintext' }}>
              {voiceStatusNote}
            </div>
          )}
        </div>
      </footer>
    </div>
  );
};
