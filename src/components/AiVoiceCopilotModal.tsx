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
  Wifi,
  GripHorizontal,
} from 'lucide-react';
import { midiEngine } from '../services/midiEngine';
import { CustomPadButton, MaqamPreset, NoteName } from '../types';
import { NOTE_NAMES, MAQAMAT_PRESETS, KORG_SOUND_LIBRARY } from '../data/korgPresets';
import {
  loadSavedSmartModelId,
  resolveUnifiedSoundRouting,
  getSmartModelSpec,
} from '../services/protocolRouter';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  runBuiltInSmartCopilot,
  buildLocalFallbackHelpReply,
  buildOfflineNonMusicMessage,
  queryFreePublicGeneralAi,
  matchOfflineEncyclopediaOnly,
  detectMessageLanguage,
  loadSavedStageSoundPads,
} from '../services/localCopilotEngine';

interface AiVoiceCopilotModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'ar' | 'en';
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  autoStartVoice?: boolean;
  onApplyMaqam: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq: () => void;
  onPanic: () => void;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

interface CopilotToolCall {
  name: string;
  args: Record<string, unknown>;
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

const ARABIC_NOTE_ALIASES: Array<{ pattern: RegExp; note: NoteName }> = [
  { pattern: /\b(c#|do#|دو\s*دييز|دو#)\b/i, note: 'C#' },
  { pattern: /\b(d#|re#|ري\s*دييز|ري#|مي\s*بيمول|eb)\b/i, note: 'D#' },
  { pattern: /\b(f#|fa#|فا\s*دييز|فا#)\b/i, note: 'F#' },
  { pattern: /\b(g#|sol#|صول\s*دييز|صول#|ab)\b/i, note: 'G#' },
  { pattern: /\b(a#|la#|لا\s*دييز|لا#|سي\s*بيمول|bb)\b/i, note: 'A#' },
  { pattern: /\b(c|do|دو|راست)\b/i, note: 'C' },
  { pattern: /\b(d|re|ري|دوكاه)\b/i, note: 'D' },
  { pattern: /\b(e|mi|مي|سيكاه)\b/i, note: 'E' },
  { pattern: /\b(f|fa|فا|جهاركاه)\b/i, note: 'F' },
  { pattern: /\b(g|sol|صول|نوى)\b/i, note: 'G' },
  { pattern: /\b(a|la|لا|حسيني)\b/i, note: 'A' },
  { pattern: /\b(b|si|سي|عراق|أوج)\b/i, note: 'B' },
];

const ARABIC_SOUND_ALIASES: Record<string, string[]> = {
  عود: ['oud'],
  ناي: ['nay', 'kawala'],
  كوالا: ['kawala', 'nay'],
  قانون: ['kanun', 'qanun'],
  كمان: ['violin', 'string'],
  وتريات: ['string'],
  سترينج: ['string'],
  سترينغ: ['string'],
  أكورديون: ['accord'],
  اكورديون: ['accord'],
  بزق: ['bouzouk'],
  مجوز: ['mejwez', 'mizmar'],
  مزمار: ['zourna', 'mizmar', 'mejwez'],
  زورنة: ['zourna'],
  بيانو: ['piano'],
  اورغ: ['organ'],
  أورج: ['organ'],
  ساكس: ['sax'],
  ترامبت: ['trumpet', 'brass'],
  نحاس: ['brass'],
  جيتار: ['guitar'],
  غيتار: ['guitar'],
};

function normalizeSearchToken(s: string): string {
  return s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

function findMatchingStageSound(
  pads: CustomPadButton[],
  soundQuery?: string,
  bankNumber?: number,
  performanceNumber?: number
): CustomPadButton | null {
  if (typeof bankNumber === 'number' && !Number.isNaN(bankNumber)) {
    const safeBank = Math.max(0, Math.min(7, Math.round(bankNumber)));
    const safePerf =
      typeof performanceNumber === 'number' && !Number.isNaN(performanceNumber)
        ? Math.max(1, Math.min(8, Math.round(performanceNumber)))
        : 1;
    const bySlot = pads.find(
      (p) => (p.bankNumber ?? (p.page ? p.page - 1 : 0)) === safeBank && (p.performanceNumber ?? p.slotIndex + 1) === safePerf
    );
    if (bySlot) return bySlot;
  }

  if (!soundQuery || !soundQuery.trim()) return null;
  const qNorm = normalizeSearchToken(soundQuery);

  const searchTokens = [qNorm];
  for (const [arKey, enAliases] of Object.entries(ARABIC_SOUND_ALIASES)) {
    if (qNorm.includes(normalizeSearchToken(arKey))) {
      searchTokens.push(...enAliases);
    }
  }

  let bestPad: CustomPadButton | null = null;
  let bestScore = 0;

  for (const pad of pads) {
    const pNorm = normalizeSearchToken(pad.name || '');
    if (!pNorm) continue;
    let score = 0;
    if (pNorm === qNorm) score = 100;
    else if (pNorm.includes(qNorm)) score = 75;
    else {
      for (const tok of searchTokens) {
        if (tok && pNorm.includes(tok)) {
          score = Math.max(score, 60);
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPad = pad;
    }
  }

  return bestPad;
}

function normalizeNoteName(raw: string): NoteName | null {
  const trimmed = raw.trim().toUpperCase();
  if (NOTE_NAMES.includes(trimmed as NoteName)) {
    return trimmed as NoteName;
  }
  for (const alias of ARABIC_NOTE_ALIASES) {
    if (alias.pattern.test(raw)) {
      return alias.note;
    }
  }
  return null;
}

export const AiVoiceCopilotModal: React.FC<AiVoiceCopilotModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeBrand,
  keyboardMode,
  activeQuarterNotes,
  autoStartVoice = false,
  onApplyMaqam,
  onResetTashreeq,
  onPanic,
}) => {
  const isAr = lang === 'ar';
  const [voiceLang, setVoiceLang] = useState<'ar' | 'en'>('ar');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      sender: 'assistant',
      text: 'أهلاً بك في المساعد الذكي! اكتب أو تكلّم بالعربية (أو اللهجة التونسية) لتطبيق المقامات، فتح الأصوات، أو طرح أي سؤال موسيقي وعام — وسأجيبك بالعربية دائماً (وبالإنجليزية فقط عندما تسأل بالإنجليزية).',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputText, setInputText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [voiceStatusNote, setVoiceStatusNote] = useState<string | null>(null);
  const [isSpeakingEnabled, setIsSpeakingEnabled] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [viewportMetrics, setViewportMetrics] = useState<{ width: number; height: number; offsetTop: number } | null>(null);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const autoListenTriggeredRef = useRef<boolean>(false);
  const silenceTimerRef = useRef<number | null>(null);
  const lastTranscriptRef = useRef<string>('');
  const committedVoiceRef = useRef<boolean>(false);

  const clampPanelPosition = (
    rawX: number,
    rawY: number,
    metrics?: { width: number; height: number; offsetTop: number } | null
  ): { x: number; y: number } => {
    if (typeof window === 'undefined') return { x: rawX, y: rawY };
    const vw = metrics?.width ?? window.visualViewport?.width ?? window.innerWidth;
    const vh = metrics?.height ?? window.visualViewport?.height ?? window.innerHeight;
    const offsetTop = metrics?.offsetTop ?? window.visualViewport?.offsetTop ?? 0;

    const rect = panelRef.current?.getBoundingClientRect();
    const panelW = rect?.width && rect.width > 0 ? rect.width : Math.min(Math.round(vw * 0.92), 430);
    const panelH = rect?.height && rect.height > 0 ? rect.height : Math.max(250, Math.min(Math.round(vh * 0.68), 520));

    const minX = 8;
    const maxX = Math.max(minX, Math.round(vw - panelW - 8));
    const minY = Math.round(offsetTop + 8);
    const maxY = Math.max(minY, Math.round(offsetTop + vh - panelH - 8));

    return {
      x: Math.min(maxX, Math.max(minX, Math.round(rawX))),
      y: Math.min(maxY, Math.max(minY, Math.round(rawY))),
    };
  };

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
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
    if (!isOpen || typeof window === 'undefined') return;
    const syncViewport = () => {
      const vv = window.visualViewport;
      const nextMetrics = vv
        ? {
            width: Math.round(vv.width),
            height: Math.round(vv.height),
            offsetTop: Math.round(vv.offsetTop),
          }
        : {
            width: window.innerWidth,
            height: window.innerHeight,
            offsetTop: 0,
          };
      setViewportMetrics(nextMetrics);
      setPanelPos((prev) => {
        if (!prev) {
          const initW = Math.min(Math.round(nextMetrics.width * 0.92), 430);
          const initH = Math.max(250, Math.min(Math.round(nextMetrics.height * 0.68), 520));
          return clampPanelPosition(
            Math.round((nextMetrics.width - initW) / 2),
            Math.round(nextMetrics.offsetTop + Math.max(12, (nextMetrics.height - initH) / 2)),
            nextMetrics
          );
        }
        return clampPanelPosition(prev.x, prev.y, nextMetrics);
      });
    };
    syncViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isDragging || typeof window === 'undefined') return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = e.clientX - dragStartRef.current.pointerX;
      const dy = e.clientY - dragStartRef.current.pointerY;
      setPanelPos(clampPanelPosition(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy));
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!dragStartRef.current || e.touches.length === 0) return;
      e.preventDefault();
      const touch = e.touches[0];
      const dx = touch.clientX - dragStartRef.current.pointerX;
      const dy = touch.clientY - dragStartRef.current.pointerY;
      setPanelPos(clampPanelPosition(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy));
    };

    const stopDrag = () => {
      setIsDragging(false);
      dragStartRef.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', stopDrag);
    window.addEventListener('touchcancel', stopDrag);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', stopDrag);
      window.removeEventListener('touchcancel', stopDrag);
    };
  }, [isDragging]);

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
    setIsListening(false);
  };

  useEffect(() => {
    if (!isOpen) {
      autoListenTriggeredRef.current = false;
      stopSpeechAndListening();
      return;
    }

    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);

    if (autoStartVoice && !autoListenTriggeredRef.current) {
      autoListenTriggeredRef.current = true;
      handleStartListening(true);
    }

    return () => {
      stopSpeechAndListening();
    };
  }, [isOpen, autoStartVoice]);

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

  const handleStartListening = (silentUnsupported = false) => {
    if (typeof window === 'undefined') return;
    // Immediately silence any active TTS playback on mic press
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}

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

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (!silentUnsupported) {
        setVoiceStatusNote(
          voiceLang === 'ar' || isAr
            ? 'الإملاء الصوتي غير مدعوم في هذا المتصفح — يمكنك الكتابة مباشرة بالأسفل.'
            : 'Voice dictation is not supported in this browser — type your command below.'
        );
      }
      return;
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
          }, 700);
        }
      };

      recognition.onerror = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        setIsListening(false);
        recognitionRef.current = null;
        if (!silentUnsupported && !committedVoiceRef.current) {
          setVoiceStatusNote(
            isAr
              ? 'تعذر التقاط الصوت — تأكد من إذن الميكروفون أو اكتب الطلب مباشرة.'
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

  const executeToolCalls = (toolCalls: CopilotToolCall[], replyLang: 'ar' | 'en' = 'ar'): string[] => {
    const replyIsAr = replyLang === 'ar';
    const executedSummaries: string[] = [];
    const savedPads = loadSavedStageSoundPads();
    const smartId = loadSavedSmartModelId();
    const routing = resolveUnifiedSoundRouting(smartId, activeBrand, keyboardMode);

    for (const tc of toolCalls) {
      const args = tc.args || {};

      if (tc.name === 'selectSound') {
        const soundQuery = typeof args.soundQuery === 'string' ? args.soundQuery : undefined;
        const bankNum = typeof args.bankNumber === 'number' ? args.bankNumber : undefined;
        const perfNum = typeof args.performanceNumber === 'number' ? args.performanceNumber : undefined;

        const matchedPad = findMatchingStageSound(savedPads, soundQuery, bankNum, perfNum);
        if (matchedPad) {
          const targetBank = matchedPad.bankNumber ?? (matchedPad.page ? matchedPad.page - 1 : 0);
          const targetPerf = matchedPad.performanceNumber ?? (matchedPad.slotIndex ?? 0) + 1;

          midiEngine.sendUnifiedSoundBurst({
            mode: routing.mode,
            modelLabel: routing.modelLabel,
            bankNumber: targetBank,
            performanceNumber: targetPerf,
            soundId: matchedPad.id,
            soundName: matchedPad.name,
            octaveShift: matchedPad.octave,
          });

          try {
            localStorage.setItem('korg_stage_active_sound_id', matchedPad.id);
            localStorage.setItem('korg_stage_active_sound_bank', String((matchedPad.page ?? targetBank + 1)));
            window.dispatchEvent(
              new CustomEvent('korg-stage-select-pad', {
                detail: { padId: matchedPad.id, page: matchedPad.page ?? targetBank + 1 },
              })
            );
          } catch {}

          executedSummaries.push(
            replyIsAr
              ? `تم فتح صوت "${matchedPad.name}" (Bank ${targetBank} · #${targetPerf}) وإرساله للأورج بنجاح، تفضل بالعزف!`
              : `Opened "${matchedPad.name}" (Bank ${targetBank} · #${targetPerf}) and sent it to the keyboard!`
          );
        } else if (typeof bankNum === 'number') {
          const safeBank = Math.max(0, Math.min(15, Math.round(bankNum)));
          const safePerf = Math.max(1, Math.min(32, Math.round(perfNum || 1)));
          const fallbackName = soundQuery || `Bank ${safeBank} #${safePerf}`;
          midiEngine.sendUnifiedSoundBurst({
            mode: routing.mode,
            modelLabel: routing.modelLabel,
            bankNumber: safeBank,
            performanceNumber: safePerf,
            soundName: fallbackName,
          });
          executedSummaries.push(
            replyIsAr
              ? `تم إرسال أمر الصوت (Bank ${safeBank} · #${safePerf}) إلى الأورج بنجاح، تفضل بالعزف!`
              : `Sent sound command (Bank ${safeBank} · #${safePerf}) to the keyboard!`
          );
        } else {
          // Search KORG_SOUND_LIBRARY fallback
          const qNorm = normalizeSearchToken(soundQuery || '');
          const libSound = KORG_SOUND_LIBRARY.find(
            (s) =>
              normalizeSearchToken(s.nameAr).includes(qNorm) ||
              normalizeSearchToken(s.nameEn).includes(qNorm)
          );
          if (libSound) {
            const safeBank = libSound.lsb & 0x0f;
            const safePerf = (libSound.pc % 8) + 1;
            midiEngine.sendUnifiedSoundBurst({
              mode: routing.mode,
              modelLabel: routing.modelLabel,
              bankNumber: safeBank,
              performanceNumber: safePerf,
              soundName: libSound.nameEn,
            });
            executedSummaries.push(
              replyIsAr
                ? `تم اختيار الصوت "${libSound.nameAr}" وإرساله للأورج، تفضل بالعزف!`
                : `Selected "${libSound.nameEn}" and sent it to the keyboard!`
            );
          } else {
            executedSummaries.push(
              replyIsAr
                ? `لم أجد صوتاً محفوظاً باسم "${soundQuery || ''}" في بنوك المسرح. جرّب ذكر اسم الصوت كما يظهر على الباد أو رقم البنك واليوزر.`
                : `Could not find a saved sound matching "${soundQuery || ''}". Try saying the pad name or Bank/Slot number.`
            );
          }
        }
      } else if (tc.name === 'setMaqamScale') {
        const query = normalizeSearchToken(String(args.maqamName || 'Bayati'));
        let matchedPreset: MaqamPreset | undefined = MAQAMAT_PRESETS.find(
          (p) =>
            normalizeSearchToken(p.nameAr).includes(query) ||
            normalizeSearchToken(p.nameEn).includes(query) ||
            p.id.toLowerCase().includes(query)
        );
        if (!matchedPreset) {
          matchedPreset = MAQAMAT_PRESETS[0];
        }
        onApplyMaqam(matchedPreset.quarterNotes, matchedPreset.nameAr);
        executedSummaries.push(
          replyIsAr
            ? `تم ضبط مقام ${matchedPreset.nameAr} وتشريق الأورج، تفضل بالعزف!`
            : `Applied ${matchedPreset.nameEn} maqam tuning to the keyboard!`
        );
      } else if (tc.name === 'tuneQuarterNotes') {
        const rawNotes = Array.isArray(args.notes) ? args.notes : [];
        const parsedNotes = rawNotes
          .map((item) => normalizeNoteName(String(item)))
          .filter((n): n is NoteName => n !== null);
        const mode = String(args.mode || 'replace').toLowerCase();
        const combined =
          mode === 'add'
            ? Array.from(new Set([...activeQuarterNotes, ...parsedNotes]))
            : Array.from(new Set(parsedNotes));
        if (combined.length > 0) {
          onApplyMaqam(combined, combined.join(' + '));
          executedSummaries.push(
            replyIsAr
              ? `تم تطبيق تشريق (-50¢) على علامات (${combined.join(', ')}) بنجاح، تفضل بالعزف!`
              : `Applied -50¢ quarter-tone tuning to (${combined.join(', ')}).`
          );
        }
      } else if (tc.name === 'resetMaqamScale') {
        onResetTashreeq();
        executedSummaries.push(
          replyIsAr ? 'تمت إعادة التشريق إلى الوضع الطبيعي (0¢).' : 'Scale tuning reset to Natural (0¢).'
        );
      } else if (tc.name === 'sendMidiPanic') {
        onPanic();
        executedSummaries.push(
          replyIsAr ? 'تم إرسال MIDI Panic وإسكات أي نوتات عالقة.' : 'Sent MIDI Panic (All Notes Off).'
        );
      }
    }

    return executedSummaries;
  };

  const handleSendMessage = async (overrideText?: string) => {
    const textToSend = (overrideText !== undefined ? overrideText : inputText).trim();
    if (!textToSend || isLoading) return;

    if (overrideText === undefined) {
      setInputText('');
    }
    setVoiceStatusNote(null);

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text: textToSend,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const recentHistory = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-6)
      .map((m) => ({ sender: m.sender, text: m.text }));

    setMessages((prev) => [...prev, userMessage]);

    const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const msgLang = detectMessageLanguage(textToSend);

    // 1. Run Built-in Smart Engine immediately (handles short commands & offline encyclopedia; routes questions/long prompts to Online AI)
    const localResult = runBuiltInSmartCopilot(textToSend, {
      lang: msgLang,
      activeBrand,
      keyboardMode,
      activeQuarterNotes,
      skipEncyclopediaWhenOnline: currentlyOnline,
      onApplyMaqam,
      onResetTashreeq,
      onPanic,
    });

    if (localResult.handled && localResult.replyText) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_local`,
          sender: 'assistant',
          text: localResult.replyText!,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(localResult.replyText);
      return;
    }

    // 2. Non-music / open-ended questions: check connectivity first
    if (!currentlyOnline) {
      const offlineMsg = buildOfflineNonMusicMessage(msgLang);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_offline`,
          sender: 'assistant',
          text: offlineMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(offlineMsg);
      return;
    }

    setIsLoading(true);

    try {
      // 3a. Free public AI (Pollinations OpenAI Chat Completions with 6-turn memory + GET + Wikipedia API fallback, zero API key required)
      const publicAiReply = await queryFreePublicGeneralAi(textToSend, msgLang, recentHistory);
      if (publicAiReply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_public_ai`,
            sender: 'assistant',
            text: publicAiReply,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        speakText(publicAiReply);
        return;
      }

      // 3b. Optional server-side Gemini fallback (only if configured on server)
      const savedPads = loadSavedStageSoundPads();
      const soundsCatalog = savedPads.map((p) => ({
        id: p.id,
        name: p.name,
        bankNumber: p.bankNumber ?? (p.page ? p.page - 1 : 0),
        performanceNumber: p.performanceNumber ?? (p.slotIndex ?? 0) + 1,
      }));
      const smartSpec = getSmartModelSpec(loadSavedSmartModelId());

      const response = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: textToSend,
          history: recentHistory,
          soundsCatalog,
          activeContext: {
            lang: msgLang,
            smartModelLabel: smartSpec.label,
            activeBrand,
            activeQuarterNotes,
          },
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP_${response.status}`);
      }

      const payload = (await response.json()) as {
        available?: boolean;
        fallback?: boolean;
        text?: string;
        functionCalls?: CopilotToolCall[];
      };

      if (payload.available === false || payload.fallback) {
        const fallbackText =
          matchOfflineEncyclopediaOnly(textToSend, msgLang) || buildLocalFallbackHelpReply(msgLang);
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_fallback`,
            sender: 'assistant',
            text: fallbackText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        speakText(fallbackText);
        return;
      }

      const toolSummaries =
        Array.isArray(payload.functionCalls) && payload.functionCalls.length > 0
          ? executeToolCalls(payload.functionCalls, msgLang)
          : [];

      const replyParts = [...toolSummaries];
      if (payload.text && payload.text.trim()) {
        if (toolSummaries.length === 0 || !toolSummaries.some((s) => payload.text?.includes(s))) {
          replyParts.push(payload.text.trim());
        }
      }

      const assistantReplyText =
        replyParts.join('\n') ||
        matchOfflineEncyclopediaOnly(textToSend, msgLang) ||
        buildLocalFallbackHelpReply(msgLang);

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_ai`,
          sender: 'assistant',
          text: assistantReplyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(assistantReplyText);
    } catch {
      const fallbackText =
        matchOfflineEncyclopediaOnly(textToSend, msgLang) || buildLocalFallbackHelpReply(msgLang);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_fallback`,
          sender: 'assistant',
          text: fallbackText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(fallbackText);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    stopSpeechAndListening();
    onClose();
  };

  const startDragAt = (clientX: number, clientY: number, target: EventTarget | null) => {
    if (target instanceof HTMLElement && target.closest('button, a, input, select, textarea')) {
      return;
    }
    const rect = panelRef.current?.getBoundingClientRect();
    const currentX = panelPos?.x ?? (rect ? Math.round(rect.left) : 16);
    const currentY = panelPos?.y ?? (rect ? Math.round(rect.top) : 48);
    dragStartRef.current = {
      pointerX: clientX,
      pointerY: clientY,
      startX: currentX,
      startY: currentY,
    };
    setIsDragging(true);
  };

  const modalMaxHeightPx = viewportMetrics
    ? Math.max(250, Math.min(Math.round(viewportMetrics.height * 0.68), viewportMetrics.height - 16, 540))
    : undefined;

  return (
    <div
      style={{ pointerEvents: 'none' }}
      className="fixed inset-0 z-[10050] pointer-events-none"
    >
      <div
        ref={panelRef}
        dir="rtl"
        style={{
          unicodeBidi: 'plaintext',
          pointerEvents: 'auto',
          position: 'fixed',
          left: panelPos ? `${panelPos.x}px` : '50%',
          top: panelPos ? `${panelPos.y}px` : '50%',
          ...(panelPos ? {} : { transform: 'translate(-50%, -50%)' }),
          ...(modalMaxHeightPx ? { height: `${modalMaxHeightPx}px`, maxHeight: `${modalMaxHeightPx}px` } : {}),
        }}
        className={`bg-gradient-to-b from-[#0B0D14] to-[#050608] border border-[#F5D061]/55 rounded-2xl w-[min(92vw,430px)] h-[68dvh] max-h-[calc(100dvh-16px)] flex flex-col shadow-[0_24px_64px_rgba(0,0,0,0.92)] overflow-hidden ${
          isDragging ? 'ring-2 ring-[#F5D061]/60' : ''
        }`}
      >
        {/* Draggable Header */}
        <div
          onMouseDown={(e) => startDragAt(e.clientX, e.clientY, e.target)}
          onTouchStart={(e) => {
            if (e.touches.length > 0) {
              startDragAt(e.touches[0].clientX, e.touches[0].clientY, e.target);
            }
          }}
          style={{ touchAction: 'none' }}
          title="اسحب لتحريك النافذة في أي مكان"
          className="px-3.5 py-2.5 bg-gradient-to-r from-[#1A1608] via-[#241D0B] to-[#0E0D08] border-b border-[#F5D061]/25 flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#F5D061]/15 border border-[#F5D061]/45 flex items-center justify-center text-[#F5D061] shadow-[0_0_12px_rgba(245,208,97,0.28)] shrink-0">
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 dir="rtl" style={{ unicodeBidi: 'plaintext' }} className="text-sm font-black text-white flex items-center gap-1.5 leading-tight">
                <GripHorizontal className="w-3.5 h-3.5 text-[#F5D061]/75 shrink-0" />
                <span className="truncate">المساعد الذكي الشامل</span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                    isOnline ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  <Wifi className="w-2.5 h-2.5" />
                  {isOnline ? 'DUAL AI' : 'OFFLINE MUSIC'}
                </span>
              </h2>
              <p dir="rtl" className="text-[10px] text-amber-200/80 truncate" style={{ unicodeBidi: 'plaintext' }}>
                اسحب الشريط لتحريك النافذة · Offline & Online
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setVoiceLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="px-2 py-1 rounded-lg border bg-[#000000] border-[#F5D061]/40 text-[#F5D061] text-[10px] font-bold transition-all"
              title="تبديل لغة الميكروفون (عربي / إنجليزي)"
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
              className={`p-1.5 rounded-lg border transition-all ${
                isSpeakingEnabled
                  ? 'bg-[#F5D061]/20 border-[#F5D061]/50 text-[#F5D061]'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-400'
              }`}
              title={isSpeakingEnabled ? 'إيقاف الرد الصوتي' : 'تفعيل الرد الصوتي'}
            >
              {isSpeakingEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Chat Messages */}
        <div ref={chatScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 text-xs">
          {messages.map((m) => {
            const isUser = m.sender === 'user';
            const msgDir = detectMessageLanguage(m.text) === 'ar' ? 'rtl' : 'ltr';
            return (
              <div key={m.id} className={`flex gap-2.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
                <div
                  className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                    isUser ? 'bg-[#38BDF8]/20 text-[#38BDF8]' : 'bg-[#F5D061]/20 text-[#F5D061]'
                  }`}
                >
                  {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                </div>

                <div
                  dir={msgDir}
                  style={{ unicodeBidi: 'plaintext' }}
                  className={`max-w-[82%] p-3 rounded-2xl shadow-md leading-relaxed ${
                    isUser
                      ? 'bg-[#14233C] text-white border border-[#38BDF8]/30 rounded-ee-none'
                      : 'bg-[#12141C] text-neutral-200 border border-neutral-800 rounded-es-none'
                  }`}
                >
                  <p className="whitespace-pre-wrap" style={{ unicodeBidi: 'plaintext' }}>
                    {m.text}
                  </p>
                  <span className="text-[9px] text-neutral-500 mt-1 block text-start">{m.timestamp}</span>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="flex gap-2.5 items-center text-neutral-400 text-xs py-2">
              <div className="w-7 h-7 rounded-xl bg-[#F5D061]/20 text-[#F5D061] flex items-center justify-center shrink-0">
                <Bot className="w-3.5 h-3.5" />
              </div>
              <div className="bg-[#12141C] border border-neutral-800 px-3 py-2 rounded-xl flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F5D061]" />
                <span>جاري التحضير والرد...</span>
              </div>
            </div>
          )}
        </div>

        {/* Quick Command Chips */}
        <div dir="rtl" style={{ unicodeBidi: 'plaintext' }} className="px-3 py-1.5 bg-[#08090E] border-t border-[#1E2230] flex gap-1.5 overflow-x-auto text-[10px] shrink-0">
          <button
            type="button"
            onClick={() => void handleSendMessage('بياتي لا')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-[#BAE6FD] border border-[#38BDF8]/30 whitespace-nowrap active:scale-95 transition-all"
          >
            بياتي لا
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('شغل إيقاع صعيدي')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-[#F5D061] border border-[#F5D061]/35 whitespace-nowrap active:scale-95 transition-all"
          >
            إيقاع صعيدي
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('ارفع صوت Upper 2 إلى 80%')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-emerald-300 border border-emerald-500/30 whitespace-nowrap active:scale-95 transition-all"
          >
            الميكسر Upper 2
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('فعّل ماسترينغ حفلات')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-purple-300 border border-purple-500/30 whitespace-nowrap active:scale-95 transition-all"
          >
            ماسترينغ حفلات
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('صفر البتش')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-sky-300 border border-sky-500/30 whitespace-nowrap active:scale-95 transition-all"
          >
            صفر البتش
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('نظف الميدي')}
            className="px-2.5 py-1 rounded-md bg-[#131824] hover:bg-[#1A2336] text-amber-200 border border-amber-500/30 whitespace-nowrap active:scale-95 transition-all"
          >
            نظف الميدي
          </button>
          <button
            type="button"
            onClick={() => void handleSendMessage('كتم الأصوات العالقة Panic')}
            className="px-2.5 py-1 rounded-md bg-rose-950/40 hover:bg-rose-900/40 text-rose-300 border border-rose-500/30 whitespace-nowrap active:scale-95 transition-all"
          >
            Panic
          </button>
        </div>

        {/* Input & Mic Bar (Pinned, high z-index, black + gold border) */}
        <div
          style={{ pointerEvents: 'auto' }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="relative z-30 p-3 bg-[#050608] border-t border-[#F5D061]/30 shrink-0"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
            style={{ pointerEvents: 'auto' }}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => handleStartListening(false)}
              className={`p-2.5 rounded-xl border transition-all active:scale-95 shrink-0 cursor-pointer ${
                isListening
                  ? 'bg-rose-600 border-rose-400 text-white animate-pulse shadow-[0_0_15px_rgba(244,63,94,0.7)]'
                  : 'bg-[#000000] border-[#F5D061]/70 text-[#F5D061] hover:bg-[#17150C]'
              }`}
              title={isAr ? 'التحدث بالصوت' : 'Speak Command'}
              aria-label={isAr ? 'التحدث بالصوت' : 'Speak Command'}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <input
              ref={inputRef}
              type="text"
              dir="auto"
              enterKeyHint="send"
              autoComplete="off"
              data-no-taptic="true"
              style={{
                unicodeBidi: 'plaintext',
                pointerEvents: 'auto',
                userSelect: 'text',
                WebkitUserSelect: 'text',
                zIndex: 40,
                position: 'relative',
              }}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onClick={() => inputRef.current?.focus()}
              placeholder="اكتب هنا بالعربية أو التونسية أو الإنجليزية (مثال: افتح صوت ناي، أو اسأل أي سؤال)..."
              className="flex-1 min-w-0 bg-[#000000] text-white text-sm font-medium placeholder:text-neutral-400 border-2 border-[#F5D061]/80 focus:border-[#FDE047] rounded-xl px-3.5 py-2.5 outline-none shadow-[0_0_12px_rgba(245,208,97,0.16)] transition-all select-text pointer-events-auto"
            />

            <button
              type="submit"
              disabled={!inputText.trim() || isLoading}
              className="px-3.5 py-2.5 rounded-xl bg-[#F5D061] hover:bg-amber-300 text-[#0B0D12] font-black text-xs disabled:opacity-45 transition-all active:scale-95 shrink-0 cursor-pointer flex items-center gap-1 shadow-[0_0_12px_rgba(245,208,97,0.3)]"
              aria-label="إرسال"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">إرسال</span>
            </button>
          </form>

          {isListening && (
            <div className="text-[10px] text-[#F5D061] text-center mt-1.5 animate-pulse">
              جاري الاستماع لصوتك الآن...
            </div>
          )}

          {voiceStatusNote && !isListening && (
            <div className="text-[10px] text-amber-300/90 text-center mt-1.5" style={{ unicodeBidi: 'plaintext' }}>
              {voiceStatusNote}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
