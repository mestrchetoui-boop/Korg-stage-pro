import React, { useState, useEffect, useRef } from 'react';
import { AutoBassPattern, PadIndividualColorId } from '../types';
import {
  autoBassEngine,
  AutoBassState,
  BASS_MAQAM_PROFILES,
  BassMaqamId,
  BassRootKey,
  BassTadreekMode,
  clampSafeBassChannel,
  DEFAULT_AUTO_BASS_PATTERNS,
  DEFAULT_BASS_CHANNEL,
  formatBassEventsToText,
  getTadreekNotesPreview,
  parseBassNotesText,
  SAFE_BASS_CHANNELS,
} from '../services/autoBassEngine';
import {
  Activity,
  Square,
  Circle,
  Edit3,
  Check,
  X,
  Plus,
  Minus,
  Zap,
  Hand,
  RotateCcw,
  Layers,
} from 'lucide-react';
import { AutoSoloPanel } from './AutoSoloPanel';

interface AutoBassPageSectionProps {
  lang: 'ar' | 'en';
}

const AUTO_BASS_STORAGE_KEY = 'korg_auto_bass_patterns_v2';
const BASS_CHANNEL_STORAGE_KEY = 'korg_auto_bass_channel_v2';
const ROOT_KEYS: BassRootKey[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const MAQAM_LIST = Object.values(BASS_MAQAM_PROFILES);

interface BassColorTheme {
  id: PadIndividualColorId;
  swatch: string;
  idle: string;
  active: string;
  textIdle: string;
  textActive: string;
}

const BASS_COLOR_PALETTE: Record<PadIndividualColorId, BassColorTheme> = {
  gold: {
    id: 'gold',
    swatch: 'bg-gradient-to-br from-[#FFF08A] via-[#FACC15] to-[#B45309] border-[#FEF9C3]',
    idle: 'hardware-keycap-gold border-[0.5px]',
    active: 'hardware-keycap-gold-active border-[0.5px]',
    textIdle: 'text-[#000000]',
    textActive: 'text-[#000000]',
  },
  cyan: {
    id: 'cyan',
    swatch: 'bg-[#38BDF8] border-sky-200',
    idle: 'bg-gradient-to-b from-[#0EA5E9] to-[#0284C7] border-[0.5px] border-sky-300/60',
    active: 'bg-gradient-to-b from-[#BAE6FD] to-[#38BDF8] border border-white ring-2 ring-sky-300',
    textIdle: 'text-[#030712]',
    textActive: 'text-[#030712]',
  },
  emerald: {
    id: 'emerald',
    swatch: 'bg-[#10B981] border-emerald-200',
    idle: 'bg-gradient-to-b from-[#10B981] to-[#059669] border-[0.5px] border-emerald-300/60',
    active: 'bg-gradient-to-b from-[#A7F3D0] to-[#34D399] border border-white ring-2 ring-emerald-300',
    textIdle: 'text-[#022C22]',
    textActive: 'text-[#022C22]',
  },
  amber: {
    id: 'amber',
    swatch: 'bg-[#F97316] border-orange-200',
    idle: 'bg-gradient-to-b from-[#F97316] to-[#C2410C] border-[0.5px] border-orange-300/60',
    active: 'bg-gradient-to-b from-[#FED7AA] to-[#FB923C] border border-white ring-2 ring-orange-300',
    textIdle: 'text-[#1C0A00]',
    textActive: 'text-[#1C0A00]',
  },
  purple: {
    id: 'purple',
    swatch: 'bg-[#9333EA] border-purple-200',
    idle: 'bg-gradient-to-b from-[#9333EA] to-[#6B21A8] border-[0.5px] border-purple-300/60',
    active: 'bg-gradient-to-b from-[#C084FC] to-[#9333EA] border border-[#FDE047] ring-2 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  crimson: {
    id: 'crimson',
    swatch: 'bg-[#DC2626] border-rose-200',
    idle: 'bg-gradient-to-b from-[#DC2626] to-[#991B1B] border-[0.5px] border-rose-300/60',
    active: 'bg-gradient-to-b from-[#EF4444] to-[#DC2626] border border-[#FDE047] ring-2 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  silver: {
    id: 'silver',
    swatch: 'bg-[#CBD5E1] border-white',
    idle: 'bg-gradient-to-b from-[#CBD5E1] to-[#94A3B8] border-[0.5px] border-white/60',
    active: 'bg-gradient-to-b from-[#F8FAFC] to-[#CBD5E1] border border-[#38BDF8] ring-2 ring-white',
    textIdle: 'text-[#070B14]',
    textActive: 'text-[#070B14]',
  },
  magenta: {
    id: 'magenta',
    swatch: 'bg-[#DB2777] border-pink-200',
    idle: 'bg-gradient-to-b from-[#DB2777] to-[#9D174D] border-[0.5px] border-pink-300/60',
    active: 'bg-gradient-to-b from-[#F472B6] to-[#DB2777] border border-[#FDE047] ring-2 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
};

const QUICK_BASS_NOTE_CHIPS = [
  'C2:0.5', 'Eb2:0.5', 'E2:0.5', 'G2:0.5', 'Bb2:0.5', 'C3:0.5', 'R:0.25', 'R:0.5',
];

const loadBassPatterns = (): AutoBassPattern[] => {
  try {
    const raw = localStorage.getItem(AUTO_BASS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 6) {
        return parsed.map((p) => ({
          ...p,
          channel: clampSafeBassChannel(p.channel),
        }));
      }
    }
  } catch (_) {}
  return DEFAULT_AUTO_BASS_PATTERNS;
};

export const AutoBassPageSection: React.FC<AutoBassPageSectionProps> = ({ lang }) => {
  const isAr = lang === 'ar';
  const [patterns, setPatterns] = useState<AutoBassPattern[]>(loadBassPatterns);
  const [bassState, setBassState] = useState<AutoBassState>(() => autoBassEngine.getState());
  const [selectedRecordSlot, setSelectedRecordSlot] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [globalBassChannel, setGlobalBassChannel] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(BASS_CHANNEL_STORAGE_KEY));
      return clampSafeBassChannel(saved || DEFAULT_BASS_CHANNEL);
    } catch {
      return DEFAULT_BASS_CHANNEL;
    }
  });
  const [toast, setToast] = useState<string | null>(null);
  const [tapFlash, setTapFlash] = useState<boolean>(false);
  const [syncFlash, setSyncFlash] = useState<boolean>(false);

  // Edit modal
  const [editingPattern, setEditingPattern] = useState<AutoBassPattern | null>(null);
  const [editNotesText, setEditNotesText] = useState<string>('');
  const [originalNotesText, setOriginalNotesText] = useState<string>('');

  const pointerTriggeredRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = autoBassEngine.subscribe((next) => setBassState(next));
    return () => {
      unsub();
    };
  }, []);

  // Cleanly stop Bass hardware MIDI notes only on unmount
  useEffect(() => {
    return () => {
      autoBassEngine.stopBass(globalBassChannel);
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    };
  }, [globalBassChannel]);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200);
  };

  const persistPatterns = (next: AutoBassPattern[]) => {
    setPatterns(next);
    try {
      localStorage.setItem(AUTO_BASS_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {}
  };

  const handleGlobalChannelChange = (nextCh: number) => {
    const safeCh = clampSafeBassChannel(nextCh);
    setGlobalBassChannel(safeCh);
    try {
      localStorage.setItem(BASS_CHANNEL_STORAGE_KEY, String(safeCh));
    } catch (_) {}

    const updated = patterns.map((p) => ({ ...p, channel: safeCh }));
    persistPatterns(updated);

    const active = updated.find((p) => p.id === bassState.activePatternId);
    if (active) {
      autoBassEngine.updateActivePatternLive(active);
    }
    showToast(
      isAr
        ? `قناة الباز المستقلة: Ch ${safeCh} (Ch 1–4 و 16 محمية)`
        : `Independent Bass Channel: Ch ${safeCh} (Ch 1–4 & 16 untouched)`
    );
  };

  const handleTapTempo = () => {
    setTapFlash(true);
    window.setTimeout(() => setTapFlash(false), 110);

    const fallback = patterns[selectedRecordSlot - 1] || patterns[0];
    const res = autoBassEngine.tapTempo(fallback);
    if (res.locked) {
      showToast(
        isAr
          ? `تمت المزامنة من 3 نقرات! ${res.bpm} BPM`
          : `3-Tap Locked & Aligned: ${res.bpm} BPM`
      );
    }
  };

  const handleSyncDum = () => {
    setSyncFlash(true);
    window.setTimeout(() => setSyncFlash(false), 140);

    const fallback = patterns[selectedRecordSlot - 1] || patterns[0];
    autoBassEngine.syncToBeatOne(fallback);
    showToast(isAr ? 'SYNC: مطابقة ضربة الدم (Beat 1)' : 'SYNC: Aligned to Beat 1');
  };

  const handleTadreekSwitch = (mode: BassTadreekMode) => {
    autoBassEngine.setTadreekMode(mode);
    if (bassState.isPlaying && mode !== bassState.tadreekMode) {
      showToast(
        isAr
          ? `سيتم التبديل إلى تدربيك ${mode === '3f' ? '3 أصابع' : '4 أصابع'} على Beat 1`
          : `Queued ${mode === '3f' ? '3-Finger' : '4-Finger'} Tadreek for Beat 1`
      );
    } else {
      showToast(
        isAr
          ? `تدربيك الباز: ${mode === '3f' ? '3 أصابع (قرار + خامسة + أوكتاف)' : '4 أصابع (ثالثة + سابعة المقام)'}`
          : `Bass Tadreek: ${mode === '3f' ? '3-Finger (R+5+8)' : '4-Finger (+3rd/7th)'}`
      );
    }
  };

  const handleToggleRecordBass = async () => {
    if (bassState.isRecording) {
      const slot = autoBassEngine.getRecordTargetSlot();
      const targetPattern = patterns.find((p) => p.slotNumber === slot) || patterns[0];
      const recorded = autoBassEngine.stopRecording(targetPattern);
      if (recorded) {
        const next = patterns.map((p) => (p.slotNumber === slot ? recorded : p));
        persistPatterns(next);
        showToast(
          isAr
            ? `تم تسجيل وحفظ ${recorded.name} (${recorded.events.filter((e) => e.type === 'note_on').length} نوتة)`
            : `Recorded & saved ${recorded.name}`
        );
      } else {
        showToast(
          isAr
            ? 'لم يتم التقاط أي نوتة — اعزف بيدك اليسرى على الأورج عبر MIDI In'
            : 'No notes captured — play left-hand bass on keyboard MIDI In'
        );
      }
      return;
    }

    await autoBassEngine.startRecording(selectedRecordSlot);
    showToast(
      isAr
        ? `جاري تسجيل BASS ${selectedRecordSlot}... اعزف الباز من الأورج الآن`
        : `Recording BASS ${selectedRecordSlot}... Play on keyboard now`
    );
  };

  const handlePatternPress = (pattern: AutoBassPattern) => {
    if (bassState.isRecording) {
      showToast(isAr ? 'أوقف التسجيل أولاً' : 'Stop recording first');
      return;
    }
    setSelectedRecordSlot(pattern.slotNumber);
    const wasPlayingOther =
      bassState.isPlaying &&
      bassState.activePatternId !== null &&
      bassState.activePatternId !== pattern.id;

    autoBassEngine.triggerPattern({
      ...pattern,
      channel: clampSafeBassChannel(pattern.channel),
    });

    if (wasPlayingOther) {
      showToast(
        isAr
          ? `سيتم الانتقال إلى ${pattern.name} على رأس الميزان (Beat 1)`
          : `Queued ${pattern.name} for Beat 1`
      );
    } else if (!bassState.isPlaying) {
      showToast(
        isAr
          ? `تشغيل ${pattern.name} [Ch ${clampSafeBassChannel(pattern.channel)}]`
          : `Playing ${pattern.name} [Ch ${clampSafeBassChannel(pattern.channel)}]`
      );
    }
  };

  const openEditModal = (pattern: AutoBassPattern) => {
    const text = formatBassEventsToText(pattern.events);
    setEditingPattern({
      ...pattern,
      channel: clampSafeBassChannel(pattern.channel),
    });
    setEditNotesText(text);
    setOriginalNotesText(text);
  };

  const handleSaveEditedPattern = () => {
    if (!editingPattern) return;
    const notesChanged = editNotesText.trim() !== originalNotesText.trim();
    let finalEvents = editingPattern.events;
    let finalLength = editingPattern.lengthBeats;

    if (notesChanged || finalEvents.length === 0) {
      const parsed = parseBassNotesText(editNotesText);
      if (parsed.events.length === 0) {
        showToast(
          isAr
            ? 'أدخل نوتة واحدة على الأقل مثل: C2:0.5 G2:0.5'
            : 'Enter at least one note like: C2:0.5 G2:0.5'
        );
        return;
      }
      finalEvents = parsed.events;
      finalLength = Math.max(1, editingPattern.lengthBeats || parsed.lengthBeats);
    }

    const cleaned: AutoBassPattern = {
      ...editingPattern,
      name: editingPattern.name.trim() || `BASS ${editingPattern.slotNumber}`,
      channel: clampSafeBassChannel(editingPattern.channel),
      lengthBeats: Math.max(1, Number(finalLength) || 4),
      events: finalEvents,
    };

    const next = patterns.map((p) => (p.id === cleaned.id ? cleaned : p));
    persistPatterns(next);
    autoBassEngine.updateActivePatternLive(cleaned);
    setEditingPattern(null);
    showToast(isAr ? `تم حفظ ${cleaned.name}` : `Saved ${cleaned.name}`);
  };

  const handleResetDefaults = () => {
    autoBassEngine.stopBass(globalBassChannel);
    const withChannel = DEFAULT_AUTO_BASS_PATTERNS.map((p) => ({
      ...p,
      channel: clampSafeBassChannel(globalBassChannel),
    }));
    persistPatterns(withChannel);
    showToast(isAr ? 'تمت استعادة أنماط BASS 1–6 الافتراضية' : 'Restored Default BASS 1–6');
  };

  const effectivePreviewMode = bassState.pendingTadreekMode || bassState.tadreekMode;
  const activeTadreekNotes = getTadreekNotesPreview(
    bassState.rootKey,
    bassState.octaveShift,
    bassState.maqamId,
    effectivePreviewMode
  );
  const activeMaqam = BASS_MAQAM_PROFILES[bassState.maqamId] || BASS_MAQAM_PROFILES.bayati;

  return (
    <div className="space-y-3 select-none antialiased tabular-nums">
      {/* 1. Top Studio Header + Beat Indicator + Safe Independent Channel (Ch 5..15) + Record */}
      <div className="bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl hardware-keycap-gold flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-[#000000]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-[#FDE047] truncate">
              {isAr ? 'عازف الباز الحيّ (Auto-Bass)' : 'Auto-Bass Live Hardware Player'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                NOTE ON/OFF ONLY · NO PC · USB/BLE
              </span>
              <span>•</span>
              <span className="text-[#FFF08A]">
                {isAr
                  ? `Ch 1–4 & 16 محمية للـ Performance والإيقاع`
                  : `Ch 1–4 & 16 Protected (Zero Performance Interference)`}
              </span>
            </div>
          </div>
        </div>

        {/* 4-Beat Visual LED Bar + Safe Channel Selector (Ch 5..15) + Record Bass + Reset */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 4-Beat Bar Indicator */}
          <div dir="ltr" className="flex items-center gap-1 bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-xl px-2.5 py-1.5">
            {[1, 2, 3, 4].map((beat) => {
              const lit = bassState.isPlaying && bassState.beatNumber === beat;
              return (
                <div
                  key={beat}
                  className={`w-6 h-6 rounded-md font-mono font-black text-xs flex items-center justify-center border-[0.5px] transition-colors ${
                    lit
                      ? beat === 1
                        ? 'bg-[#FACC15] text-[#000000] border-[#FEF9C3]'
                        : 'bg-emerald-400 text-[#000000] border-emerald-200'
                      : 'bg-[#0C0C0C] text-neutral-500 border-neutral-800'
                  }`}
                >
                  {beat}
                </div>
              );
            })}
          </div>

          {/* Safe Empty Bass MIDI Channel Selector (STRICTLY Ch 5..15) */}
          <div dir="ltr" className="flex items-center gap-1.5 bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-xl px-2 py-1">
            <span className="text-[10px] font-mono font-bold text-[#FACC15]">BASS CH</span>
            <select
              value={globalBassChannel}
              onChange={(e) => handleGlobalChannelChange(Number(e.target.value))}
              className="bg-[#000000] text-[#FFF08A] font-mono font-black text-xs px-1.5 py-1 rounded border-[0.5px] border-[#FACC15]/40 focus:outline-none"
              title={isAr ? 'قنوات فارغة مستقلة Ch 5..15' : 'Independent empty channels Ch 5..15'}
            >
              {SAFE_BASS_CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch} {ch === 5 ? (isAr ? '(افتراضي)' : '(Default)') : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Record Slot Picker + Record Bass Button */}
          <div className="flex items-center gap-1">
            <select
              dir="ltr"
              value={selectedRecordSlot}
              disabled={bassState.isRecording}
              onChange={(e) => setSelectedRecordSlot(Number(e.target.value) as 1 | 2 | 3 | 4 | 5 | 6)}
              className="bg-[#080808] text-rose-200 font-mono font-bold text-xs px-2 py-2 rounded-xl border-[0.5px] border-rose-500/40 focus:outline-none"
              title={isAr ? 'اختر رقم الزر للتسجيل فيه' : 'Select slot to record into'}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  BASS {n}
                </option>
              ))}
            </select>

            <button
              type="button"
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                pointerTriggeredRef.current = 'bass_rec';
                void handleToggleRecordBass();
              }}
              onClick={() => {
                if (pointerTriggeredRef.current === 'bass_rec') {
                  pointerTriggeredRef.current = null;
                  return;
                }
                void handleToggleRecordBass();
              }}
              className={`px-3 py-2 rounded-xl font-black text-xs flex items-center gap-1.5 border-[0.5px] active-press touch-manipulation ${
                bassState.isRecording
                  ? 'bg-rose-600 text-white border-rose-200 animate-pulse'
                  : 'bg-[#0A0A0A] hover:bg-[#141414] text-rose-300 border-rose-500/55'
              }`}
            >
              <Circle
                className={`w-3.5 h-3.5 ${
                  bassState.isRecording ? 'fill-white' : 'fill-rose-500 text-rose-500'
                }`}
              />
              <span>
                {bassState.isRecording
                  ? isAr
                    ? `حفظ BASS ${selectedRecordSlot} (${bassState.recordedNoteCount})`
                    : `Save BASS ${selectedRecordSlot} (${bassState.recordedNoteCount})`
                  : isAr
                  ? 'تسجيل نمط باز من الأورج'
                  : 'Record Bass'}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetDefaults}
            className="p-2 rounded-xl bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-neutral-700 text-neutral-400 hover:text-white"
            title={isAr ? 'استعادة الأنماط الافتراضية' : 'Restore Default Patterns'}
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Recording Active Banner */}
      {bassState.isRecording && (
        <div className="bg-rose-950/60 border-[0.5px] border-rose-400/70 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-100 font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
            <span>
              {isAr
                ? `جاري تسجيل عزف يدك اليسرى في BASS ${selectedRecordSlot} — اعزف نوتات الباز على الأورج ثم اضغط حفظ`
                : `Recording left-hand bass into BASS ${selectedRecordSlot} — play on keyboard then press Save`}
            </span>
          </div>
          <span className="font-mono font-black text-[#FDE047]">
            Notes: {bassState.recordedNoteCount}
          </span>
        </div>
      )}

      {/* 2. ONE-FINGER LIVE BAND FOLLOW DECK: TAP TEMPO | SYNC (الدم) | BPM -1/+1 | STOP BASS */}
      <div className="bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl p-3 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch">
          {/* Big TAP TEMPO Button */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              pointerTriggeredRef.current = 'tap_tempo';
              handleTapTempo();
            }}
            onClick={() => {
              if (pointerTriggeredRef.current === 'tap_tempo') {
                pointerTriggeredRef.current = null;
                return;
              }
              handleTapTempo();
            }}
            className={`md:col-span-4 min-h-[76px] rounded-2xl px-4 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-manipulation ${
              tapFlash
                ? 'hardware-keycap-gold-active text-[#000000]'
                : 'hardware-keycap-gold text-[#000000]'
            }`}
          >
            <div className="flex items-center gap-2 text-base sm:text-lg font-black tracking-wide">
              <Hand className="w-5 h-5" />
              <span>TAP TEMPO</span>
            </div>
            <div className="text-[11px] font-mono font-black mt-1 opacity-90">
              {bassState.tapCount > 0 && bassState.tapCount < 3
                ? isAr
                  ? `نقرة ${bassState.tapCount}/3 للمطابقة...`
                  : `Tap ${bassState.tapCount}/3 to lock...`
                : isAr
                ? `3 نقرات لمطابقة الطبال · ${bassState.bpm} BPM`
                : `3-Tap Beat Lock · ${bassState.bpm} BPM`}
            </div>
          </button>

          {/* Big SYNC (الدم) Button */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              pointerTriggeredRef.current = 'sync_dum';
              handleSyncDum();
            }}
            onClick={() => {
              if (pointerTriggeredRef.current === 'sync_dum') {
                pointerTriggeredRef.current = null;
                return;
              }
              handleSyncDum();
            }}
            className={`md:col-span-3 min-h-[76px] rounded-2xl px-4 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-manipulation ${
              syncFlash
                ? 'crystal-sapphire-jewel-active text-[#000000]'
                : 'crystal-sapphire-jewel text-white'
            }`}
          >
            <div className="flex items-center gap-1.5 text-base sm:text-lg font-black">
              <Zap className="w-5 h-5 fill-current" />
              <span>{isAr ? 'SYNC (الدم)' : 'SYNC (BEAT 1)'}</span>
            </div>
            <div className="text-[10px] font-bold opacity-85 mt-0.5">
              {isAr ? 'إعادة الميزان من Beat 1 فوراً' : 'Instant Beat 1 Restart'}
            </div>
          </button>

          {/* Fine BPM Control (-1 / +1 + Slider) */}
          <div
            dir="ltr"
            className="md:col-span-3 bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl px-3 py-2 flex flex-col justify-center gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  pointerTriggeredRef.current = 'bpm_dn';
                  autoBassEngine.setBpm(bassState.bpm - 1);
                }}
                onClick={() => {
                  if (pointerTriggeredRef.current === 'bpm_dn') {
                    pointerTriggeredRef.current = null;
                    return;
                  }
                  autoBassEngine.setBpm(bassState.bpm - 1);
                }}
                className="w-11 h-10 rounded-xl bg-[#0E0E0E] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-manipulation"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>

              <div className="text-center">
                <div className="text-xl font-mono font-black text-[#FDE047] leading-none">
                  {bassState.bpm}
                </div>
                <div className="text-[9px] font-mono text-neutral-400 uppercase mt-0.5">BPM</div>
              </div>

              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  pointerTriggeredRef.current = 'bpm_up';
                  autoBassEngine.setBpm(bassState.bpm + 1);
                }}
                onClick={() => {
                  if (pointerTriggeredRef.current === 'bpm_up') {
                    pointerTriggeredRef.current = null;
                    return;
                  }
                  autoBassEngine.setBpm(bassState.bpm + 1);
                }}
                className="w-11 h-10 rounded-xl bg-[#0E0E0E] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-manipulation"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>
            </div>
            <input
              type="range"
              min={40}
              max={240}
              value={bassState.bpm}
              onChange={(e) => autoBassEngine.setBpm(Number(e.target.value))}
              className="w-full accent-[#FACC15] h-1.5 cursor-pointer"
            />
          </div>

          {/* Big STOP BASS Button (CC#123 on Bass Channel ONLY) */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              pointerTriggeredRef.current = 'stop_bass';
              autoBassEngine.stopBass(globalBassChannel);
              showToast(
                isAr
                  ? `تم إيقاف الباز (All Notes Off · Ch ${globalBassChannel})`
                  : `Bass Stopped (All Notes Off · Ch ${globalBassChannel})`
              );
            }}
            onClick={() => {
              if (pointerTriggeredRef.current === 'stop_bass') {
                pointerTriggeredRef.current = null;
                return;
              }
              autoBassEngine.stopBass(globalBassChannel);
              showToast(
                isAr
                  ? `تم إيقاف الباز (All Notes Off · Ch ${globalBassChannel})`
                  : `Bass Stopped (All Notes Off · Ch ${globalBassChannel})`
              );
            }}
            className={`md:col-span-2 min-h-[76px] rounded-2xl px-3 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-manipulation ${
              bassState.isPlaying
                ? 'crystal-ruby-jewel text-white border-[#FDE047] ring-1 ring-rose-400'
                : 'bg-[#170407] hover:bg-[#27060C] text-rose-200 border-rose-500/60'
            }`}
          >
            <Square className="w-5 h-5 fill-current mb-1" />
            <span className="text-sm font-black tracking-wide">STOP BASS</span>
          </button>
        </div>

        {/* TADREEK VOICING DECK: 3 أصابع <-> 4 أصابع + MAQAM + LIVE NOTES */}
        <div className="pt-2.5 border-t-[0.5px] border-[#FACC15]/30 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 3-Finger <-> 4-Finger Toggle */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-black text-[#FFF08A] flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#FACC15]" />
                <span>{isAr ? 'تدربيك الباز:' : 'Bass Tadreek:'}</span>
              </span>

              <div className="inline-flex items-center gap-1.5 bg-[#060606] border-[0.5px] border-[#FACC15]/40 rounded-xl p-1">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    pointerTriggeredRef.current = 'tadreek_3f';
                    handleTadreekSwitch('3f');
                  }}
                  onClick={() => {
                    if (pointerTriggeredRef.current === 'tadreek_3f') {
                      pointerTriggeredRef.current = null;
                      return;
                    }
                    handleTadreekSwitch('3f');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black border-[0.5px] active-press touch-manipulation flex items-center gap-1.5 ${
                    bassState.tadreekMode === '3f'
                      ? 'hardware-keycap-gold-active text-[#000000]'
                      : bassState.pendingTadreekMode === '3f'
                      ? 'bg-[#FACC15]/25 text-[#FDE047] border-[#FACC15] animate-pulse'
                      : 'bg-[#0C0C0C] text-neutral-300 border-[#FACC15]/25 hover:text-white'
                  }`}
                >
                  <span>{isAr ? '3 أصابع (قرار+5+8)' : '3-Finger (R+5+8)'}</span>
                  {bassState.pendingTadreekMode === '3f' && (
                    <span className="text-[9px] font-mono bg-[#000000] text-[#FDE047] px-1 rounded">
                      BEAT 1
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    pointerTriggeredRef.current = 'tadreek_4f';
                    handleTadreekSwitch('4f');
                  }}
                  onClick={() => {
                    if (pointerTriggeredRef.current === 'tadreek_4f') {
                      pointerTriggeredRef.current = null;
                      return;
                    }
                    handleTadreekSwitch('4f');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black border-[0.5px] active-press touch-manipulation flex items-center gap-1.5 ${
                    bassState.tadreekMode === '4f'
                      ? 'hardware-keycap-gold-active text-[#000000]'
                      : bassState.pendingTadreekMode === '4f'
                      ? 'bg-[#FACC15]/25 text-[#FDE047] border-[#FACC15] animate-pulse'
                      : 'bg-[#0C0C0C] text-neutral-300 border-[#FACC15]/25 hover:text-white'
                  }`}
                >
                  <span>{isAr ? '4 أصابع (+3/+7 المقام)' : '4-Finger (+3rd/7th)'}</span>
                  {bassState.pendingTadreekMode === '4f' && (
                    <span className="text-[9px] font-mono bg-[#000000] text-[#FDE047] px-1 rounded">
                      BEAT 1
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Live Tadreek Notes Readout */}
            <div dir="ltr" className="flex items-center gap-1.5 bg-[#070707] border-[0.5px] border-[#FACC15]/35 rounded-xl px-2.5 py-1.5 text-[11px] font-mono">
              <span className="text-neutral-400">
                {isAr ? activeMaqam.labelAr : activeMaqam.labelEn}:
              </span>
              <span className="font-black text-[#FDE047]">
                {activeTadreekNotes.join(' · ')}
              </span>
            </div>
          </div>

          {/* Maqam Selector Row */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-neutral-400 me-1">
              {isAr ? 'المقام:' : 'Maqam:'}
            </span>
            {MAQAM_LIST.map((m) => {
              const isSelected = bassState.maqamId === m.id;
              const ptrKey = `maqam_${m.id}`;
              return (
                <button
                  key={m.id}
                  type="button"
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    pointerTriggeredRef.current = ptrKey;
                    autoBassEngine.setMaqamId(m.id);
                  }}
                  onClick={() => {
                    if (pointerTriggeredRef.current === ptrKey) {
                      pointerTriggeredRef.current = null;
                      return;
                    }
                    autoBassEngine.setMaqamId(m.id);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-black border-[0.5px] active-press touch-manipulation ${
                    isSelected
                      ? 'bg-[#38BDF8] text-[#000000] border-sky-200'
                      : 'bg-[#080808] hover:bg-[#141414] text-neutral-200 border-[#FACC15]/30'
                  }`}
                >
                  {isAr ? m.labelAr : m.labelEn}
                </button>
              );
            })}
          </div>

          {/* Instant Root Key Switcher: C D E F G A B + Octave Shift */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex items-center justify-between sm:justify-start gap-2 shrink-0">
              <span className="text-xs font-black text-[#FFF08A]">
                {isAr ? 'الدرجة الفورية (Root):' : 'Instant Root Key:'}
              </span>
              <div dir="ltr" className="inline-flex items-center gap-1 bg-[#080808] border-[0.5px] border-[#FACC15]/35 rounded-lg p-0.5">
                {([-1, 0, 1] as const).map((oct) => (
                  <button
                    key={oct}
                    type="button"
                    onClick={() => autoBassEngine.setOctaveShift(oct)}
                    className={`px-2 py-1 rounded text-[10px] font-mono font-black ${
                      bassState.octaveShift === oct
                        ? 'bg-[#FACC15] text-[#000000]'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {oct === 0 ? 'OCT 0' : oct > 0 ? `+${oct}` : oct}
                  </button>
                ))}
              </div>
            </div>

            <div dir="ltr" className="grid grid-cols-7 gap-1.5 flex-1">
              {ROOT_KEYS.map((keyName) => {
                const isSelected = bassState.rootKey === keyName;
                const ptrKey = `root_${keyName}`;
                return (
                  <button
                    key={keyName}
                    type="button"
                    onPointerDown={(e) => {
                      if (e.button !== 0 && e.pointerType === 'mouse') return;
                      pointerTriggeredRef.current = ptrKey;
                      autoBassEngine.setRootKey(keyName);
                    }}
                    onClick={() => {
                      if (pointerTriggeredRef.current === ptrKey) {
                        pointerTriggeredRef.current = null;
                        return;
                      }
                      autoBassEngine.setRootKey(keyName);
                    }}
                    className={`min-h-[52px] rounded-xl font-mono font-black text-base sm:text-lg border-[0.5px] flex items-center justify-center active-press touch-manipulation ${
                      isSelected
                        ? 'hardware-keycap-gold-active text-[#000000]'
                        : 'bg-[#080808] hover:bg-[#141414] text-[#FFF08A] border-[#FACC15]/40'
                    }`}
                  >
                    {keyName}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 3. SIX LARGE NUMBERED BASS PATTERN PADS (BASS 1 .. BASS 6) */}
      <div className="bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl p-3 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b-[0.5px] border-[#FACC15]/30">
          <span className="text-xs sm:text-sm font-black text-[#FDE047]">
            {isAr
              ? 'أنماط الباز المرقّمة (انتقال سلس على Beat 1 أثناء العزف)'
              : 'Numbered Bass Patterns (Seamless Beat-1 Transition)'}
          </span>
          <span className="text-[11px] font-mono text-neutral-400">
            {bassState.pendingPatternId || bassState.pendingTadreekMode
              ? isAr
                ? '⏳ بانتظار رأس الميزان Beat 1 للتبديل السلس...'
                : '⏳ Queued for Beat 1 transition...'
              : bassState.isPlaying
              ? `${bassState.activePatternName} · ${bassState.rootKey} (${isAr ? activeMaqam.labelAr : activeMaqam.labelEn} · ${bassState.tadreekMode === '3f' ? '3F' : '4F'})`
              : isAr
              ? 'اضغط أي زر لبدء الباز فوراً'
              : 'Tap any BASS button to start'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
          {patterns.map((pattern) => {
            const isActive =
              bassState.isPlaying && bassState.activePatternId === pattern.id;
            const isQueued =
              bassState.isPlaying && bassState.pendingPatternId === pattern.id;
            const palette = BASS_COLOR_PALETTE[pattern.color || 'gold'];
            const noteCount = pattern.events.filter((e) => e.type === 'note_on').length;
            const safeCh = clampSafeBassChannel(pattern.channel);
            const ptrKey = `bass_pad_${pattern.id}`;

            return (
              <div key={pattern.id} className="relative">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    pointerTriggeredRef.current = ptrKey;
                    handlePatternPress(pattern);
                  }}
                  onClick={() => {
                    if (pointerTriggeredRef.current === ptrKey) {
                      pointerTriggeredRef.current = null;
                      return;
                    }
                    handlePatternPress(pattern);
                  }}
                  className={`w-full min-h-[96px] sm:min-h-[110px] rounded-2xl px-4 py-3 flex flex-col items-center justify-center text-center active-press touch-manipulation ${
                    isActive
                      ? palette.active
                      : isQueued
                      ? `${palette.idle} ring-2 ring-[#FDE047] animate-pulse`
                      : palette.idle
                  }`}
                >
                  {/* Status LED */}
                  <span
                    className={`absolute top-2.5 start-2.5 w-2.5 h-2.5 rounded-full border-[0.5px] border-[#000000]/80 ${
                      isActive
                        ? 'bg-emerald-400 animate-pulse'
                        : isQueued
                        ? 'bg-[#FDE047] animate-ping'
                        : 'bg-[#000000]/45'
                    }`}
                  />

                  {isQueued && (
                    <span className="absolute top-2 start-7 px-1.5 py-0.5 rounded bg-[#000000]/85 border-[0.5px] border-[#FDE047] text-[#FDE047] font-mono font-black text-[9px]">
                      NEXT · BEAT 1
                    </span>
                  )}

                  <span
                    className={`text-lg sm:text-xl font-black tracking-wider truncate w-full px-4 ${
                      isActive ? palette.textActive : palette.textIdle
                    }`}
                  >
                    {pattern.name}
                  </span>

                  <span
                    className={`text-[11px] font-mono font-bold mt-1 opacity-85 ${
                      isActive ? palette.textActive : palette.textIdle
                    }`}
                  >
                    Ch {safeCh} · {pattern.lengthBeats} Beats · {noteCount}N
                  </span>
                </button>

                {/* Quick Edit Pencil */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(pattern);
                  }}
                  title={isAr ? `تعديل ${pattern.name}` : `Edit ${pattern.name}`}
                  className="absolute top-2 end-2 p-1.5 rounded-lg bg-[#000000]/80 border-[0.5px] border-[#FACC15]/55 text-[#FDE047] hover:border-[#FACC15] active-press"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. AUTO-SOLO & MIDI LOOP SECTION (Pure Hardware MIDI Out on Ch 1 or Selectable) */}
      <AutoSoloPanel lang={lang} defaultPlayChannel={1} onToast={showToast} />

      {/* Edit Bass Pattern Modal (Safe Channels Ch 5..15 Only) */}
      {editingPattern && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/60 rounded-2xl p-4 sm:p-5 max-w-lg w-full max-h-[92vh] overflow-y-auto space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#FACC15]/30">
              <h3 className="font-black text-[#FDE047] text-sm sm:text-base flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#FACC15]" />
                <span>
                  {isAr ? `تعديل نمط ${editingPattern.name}` : `Edit ${editingPattern.name}`}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingPattern(null)}
                className="text-neutral-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'الاسم المعروض على الزر:' : 'Button Name:'}
                </label>
                <input
                  type="text"
                  value={editingPattern.name}
                  onChange={(e) =>
                    setEditingPattern({ ...editingPattern, name: e.target.value })
                  }
                  className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-3 py-2 text-white font-bold focus:outline-none focus:border-[#FACC15]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'قناة الباز المستقلة (Ch 5–15):' : 'Independent Bass Ch (5–15):'}
                  </label>
                  <select
                    value={clampSafeBassChannel(editingPattern.channel)}
                    onChange={(e) =>
                      setEditingPattern({
                        ...editingPattern,
                        channel: clampSafeBassChannel(Number(e.target.value)),
                      })
                    }
                    className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-2.5 py-2 text-[#FDE047] font-mono font-bold focus:outline-none"
                  >
                    {SAFE_BASS_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        Ch {ch} {ch === 5 ? (isAr ? '(افتراضي)' : '(Default)') : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'عدد النبضات في الميزان (Beats):' : 'Bar Length (Beats):'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    step={1}
                    value={editingPattern.lengthBeats}
                    onChange={(e) =>
                      setEditingPattern({
                        ...editingPattern,
                        lengthBeats: Math.max(1, Number(e.target.value) || 4),
                      })
                    }
                    className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-2.5 py-2 text-white font-mono focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr
                    ? 'نوتات الباز (منسوبة إلى C2 كدرجة أساس، وتتبع الدرجات والمقام تلقائياً):'
                    : 'Bass Pattern Notes (relative to C2, auto-follows Root & Maqam Tadreek):'}
                </label>
                <textarea
                  dir="ltr"
                  rows={3}
                  value={editNotesText}
                  onChange={(e) => setEditNotesText(e.target.value)}
                  placeholder="C2:0.75 R:0.25 Eb2:0.5 G2:0.5 Bb2:0.5 C3:0.5"
                  className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-3 py-2 text-[#FFF08A] font-mono text-xs focus:outline-none focus:border-[#FACC15]"
                />
                <div dir="ltr" className="flex flex-wrap gap-1 mt-1.5">
                  {QUICK_BASS_NOTE_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() =>
                        setEditNotesText((prev) =>
                          prev.trim() ? `${prev.trim()} ${chip}` : chip
                        )
                      }
                      className="px-2 py-0.5 rounded bg-[#0C0C0C] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/35 text-[10px] font-mono font-bold text-[#FDE047]"
                    >
                      +{chip}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-neutral-300 font-bold block mb-1.5">
                  {isAr ? 'لون الزر:' : 'Pad Color:'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(BASS_COLOR_PALETTE) as PadIndividualColorId[]).map((cId) => {
                    const style = BASS_COLOR_PALETTE[cId];
                    const picked = (editingPattern.color || 'gold') === cId;
                    return (
                      <button
                        key={cId}
                        type="button"
                        onClick={() =>
                          setEditingPattern({ ...editingPattern, color: cId })
                        }
                        className={`w-6 h-6 rounded-full border ${style.swatch} ${
                          picked ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t-[0.5px] border-[#FACC15]/30">
              <button
                type="button"
                onClick={() => setEditingPattern(null)}
                className="px-3 py-2 rounded-xl bg-[#0A0A0A] border-[0.5px] border-neutral-700 text-neutral-300 font-bold text-xs"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleSaveEditedPattern}
                className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#000000] font-black text-xs flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isAr ? 'حفظ' : 'Save'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Feedback Toast */}
      {toast && (
        <div className="fixed bottom-6 end-6 z-50 bg-[#050505] border-[0.5px] border-[#FACC15]/70 text-[#FDE047] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
          <Check className="w-4 h-4 text-[#FACC15]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};
