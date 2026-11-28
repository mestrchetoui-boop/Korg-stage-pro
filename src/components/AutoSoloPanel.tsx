import React, { useState, useEffect, useRef } from 'react';
import {
  AutoSoloPreset,
  PadIndividualColorId,
} from '../types';
import {
  autoSoloEngine,
  AutoSoloPlaybackState,
} from '../services/autoSoloEngine';
import {
  DEFAULT_AUTO_SOLO_PRESETS,
  formatEventsToNoteText,
  parseMidiFileToSoloPreset,
  parseNoteSequenceText,
} from '../services/midiFileParser';
import {
  Play,
  Square,
  Repeat,
  Circle,
  Upload,
  Edit3,
  Trash2,
  Plus,
  Minus,
  ChevronDown,
  ChevronUp,
  X,
  Check,
  Music,
  Sliders,
} from 'lucide-react';

interface AutoSoloPanelProps {
  lang: 'ar' | 'en';
  defaultPlayChannel?: number; // Informational default (kept at Ch 1 unless edited)
  onToast?: (msg: string) => void;
}

const AUTO_SOLO_STORAGE_KEY = 'korg_stage_auto_solos_v1';
const SOLO_CHANNEL_STORAGE_KEY = 'korg_auto_solo_channel_v1';

interface SoloColorStyle {
  id: PadIndividualColorId;
  swatch: string;
  idle: string;
  active: string;
  textIdle: string;
  textActive: string;
}

const SOLO_COLOR_STYLES: Record<PadIndividualColorId, SoloColorStyle> = {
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
    active: 'bg-gradient-to-b from-[#BAE6FD] to-[#38BDF8] border border-white ring-1 ring-sky-300',
    textIdle: 'text-[#030712]',
    textActive: 'text-[#030712]',
  },
  emerald: {
    id: 'emerald',
    swatch: 'bg-[#10B981] border-emerald-200',
    idle: 'bg-gradient-to-b from-[#10B981] to-[#059669] border-[0.5px] border-emerald-300/60',
    active: 'bg-gradient-to-b from-[#A7F3D0] to-[#34D399] border border-white ring-1 ring-emerald-300',
    textIdle: 'text-[#022C22]',
    textActive: 'text-[#022C22]',
  },
  crimson: {
    id: 'crimson',
    swatch: 'bg-[#DC2626] border-rose-200',
    idle: 'bg-gradient-to-b from-[#DC2626] to-[#991B1B] border-[0.5px] border-rose-300/60',
    active: 'bg-gradient-to-b from-[#EF4444] to-[#DC2626] border border-[#FDE047] ring-1 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  purple: {
    id: 'purple',
    swatch: 'bg-[#9333EA] border-purple-200',
    idle: 'bg-gradient-to-b from-[#9333EA] to-[#6B21A8] border-[0.5px] border-purple-300/60',
    active: 'bg-gradient-to-b from-[#C084FC] to-[#9333EA] border border-[#FDE047] ring-1 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  amber: {
    id: 'amber',
    swatch: 'bg-[#F97316] border-orange-200',
    idle: 'bg-gradient-to-b from-[#F97316] to-[#C2410C] border-[0.5px] border-orange-300/60',
    active: 'bg-gradient-to-b from-[#FED7AA] to-[#FB923C] border border-white ring-1 ring-orange-300',
    textIdle: 'text-[#1C0A00]',
    textActive: 'text-[#1C0A00]',
  },
  silver: {
    id: 'silver',
    swatch: 'bg-[#CBD5E1] border-white',
    idle: 'bg-gradient-to-b from-[#CBD5E1] to-[#94A3B8] border-[0.5px] border-white/60',
    active: 'bg-gradient-to-b from-[#F8FAFC] to-[#CBD5E1] border border-[#38BDF8] ring-1 ring-white',
    textIdle: 'text-[#070B14]',
    textActive: 'text-[#070B14]',
  },
  magenta: {
    id: 'magenta',
    swatch: 'bg-[#DB2777] border-pink-200',
    idle: 'bg-gradient-to-b from-[#DB2777] to-[#9D174D] border-[0.5px] border-pink-300/60',
    active: 'bg-gradient-to-b from-[#F472B6] to-[#DB2777] border border-[#FDE047] ring-1 ring-white',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
};

const QUICK_NOTE_CHIPS = [
  'C4', 'D4', 'Eb4', 'E4', 'F4', 'F#4', 'G4', 'Ab4', 'A4', 'Bb4', 'B4', 'C5', 'D5', 'R:0.5',
];

const loadSavedSolos = (): AutoSoloPreset[] => {
  try {
    const raw = localStorage.getItem(AUTO_SOLO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (_) {}
  return DEFAULT_AUTO_SOLO_PRESETS;
};

export const AutoSoloPanel: React.FC<AutoSoloPanelProps> = ({
  lang,
  defaultPlayChannel = 1,
  onToast,
}) => {
  const isAr = lang === 'ar';
  const [selectedSoloChannel, setSelectedSoloChannel] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SOLO_CHANNEL_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 16) return Math.round(saved);
    } catch (_) {}
    return Math.max(1, Math.min(16, defaultPlayChannel || 1));
  });
  const [solos, setSolos] = useState<AutoSoloPreset[]>(loadSavedSolos);
  const [engineState, setEngineState] = useState<AutoSoloPlaybackState>(() =>
    autoSoloEngine.getState()
  );
  const [isExpanded, setIsExpanded] = useState<boolean>(true);

  // Edit modal state
  const [editingSolo, setEditingSolo] = useState<AutoSoloPreset | null>(null);
  const [editNotesText, setEditNotesText] = useState<string>('');
  const [originalNotesText, setOriginalNotesText] = useState<string>('');
  const [isNewSoloModal, setIsNewSoloModal] = useState<boolean>(false);

  const midFileInputRef = useRef<HTMLInputElement | null>(null);
  const pointerTriggeredRef = useRef<string | null>(null);

  useEffect(() => {
    const unsub = autoSoloEngine.subscribe((next) => {
      setEngineState(next);
    });
    return () => {
      unsub();
    };
  }, []);

  // Ensure no hung notes if the stage view unmounts
  useEffect(() => {
    return () => {
      autoSoloEngine.stopSolo();
    };
  }, []);

  const persistSolos = (next: AutoSoloPreset[]) => {
    setSolos(next);
    try {
      localStorage.setItem(AUTO_SOLO_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {}
  };

  const notifyUser = (msg: string) => {
    if (onToast) onToast(msg);
  };

  const handleSoloChannelChange = (nextCh: number) => {
    const safeCh = Math.max(1, Math.min(16, Math.round(nextCh || 1)));
    autoSoloEngine.stopSolo();
    setSelectedSoloChannel(safeCh);
    try {
      localStorage.setItem(SOLO_CHANNEL_STORAGE_KEY, String(safeCh));
    } catch (_) {}
    const updated = solos.map((s) => ({ ...s, channel: safeCh }));
    persistSolos(updated);
    notifyUser(
      isAr
        ? `قناة السولو: Ch ${safeCh} (MIDI خام للأورج)`
        : `Solo MIDI Channel: Ch ${safeCh} (Raw Hardware Out)`
    );
  };

  const handleSoloPadTrigger = (solo: AutoSoloPreset) => {
    if (engineState.isRecording) {
      notifyUser(isAr ? 'أوقف التسجيل أولاً' : 'Stop recording first');
      return;
    }
    if (engineState.isPlaying && engineState.activePresetId === solo.id) {
      autoSoloEngine.stopSolo();
      notifyUser(isAr ? `إيقاف: ${solo.name}` : `Stopped: ${solo.name}`);
      return;
    }
    autoSoloEngine.startSolo(solo);
    notifyUser(
      isAr
        ? `تشغيل سولو: ${solo.name} [Ch ${solo.channel}]`
        : `Playing Solo: ${solo.name} [Ch ${solo.channel}]`
    );
  };

  const handleStopSolo = () => {
    autoSoloEngine.stopSolo();
    notifyUser(isAr ? 'تم إيقاف السولو (All Notes Off)' : 'Solo Stopped (All Notes Off)');
  };

  const handleToggleRecord = async () => {
    if (engineState.isRecording) {
      const recIndex = solos.filter((s) => s.category === 'recorded').length + 1;
      const defaultName = isAr ? `سولو مسجل #${recIndex}` : `Recorded Solo #${recIndex}`;
      const recorded = autoSoloEngine.stopRecording(defaultName);
      if (recorded) {
        const tagged: AutoSoloPreset = { ...recorded, channel: selectedSoloChannel };
        persistSolos([tagged, ...solos]);
        notifyUser(
          isAr
            ? `تم حفظ السولو المسجل (${tagged.events.filter((e) => e.type === 'note_on').length} نوتة)`
            : `Saved recorded solo (${tagged.events.filter((e) => e.type === 'note_on').length} notes)`
        );
      } else {
        notifyUser(
          isAr
            ? 'لم يتم التقاط أي نوتة من الأورج — تأكد من توصيل MIDI In'
            : 'No MIDI notes captured — check MIDI In connection'
        );
      }
      return;
    }

    await autoSoloEngine.startRecording(engineState.bpm);
    notifyUser(
      isAr
        ? 'جاري تسجيل السولو من الأورج... اعزف الآن'
        : 'Recording MIDI Input... Play on your keyboard now'
    );
  };

  const handleImportMidiFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseMidiFileToSoloPreset(buffer, file.name);
      const imported: AutoSoloPreset = { ...parsed, channel: selectedSoloChannel };
      persistSolos([imported, ...solos]);
      notifyUser(
        isAr
          ? `تم استيراد ملف MIDI: ${imported.name} (${imported.events.filter((ev) => ev.type === 'note_on').length} نوتة)`
          : `Imported MIDI: ${imported.name}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyUser(isAr ? `تعذر قراءة ملف MIDI (${msg})` : `Invalid MIDI file (${msg})`);
    }
  };

  const openEditModal = (solo: AutoSoloPreset) => {
    const formatted = formatEventsToNoteText(solo.events);
    setEditingSolo({ ...solo });
    setEditNotesText(formatted);
    setOriginalNotesText(formatted);
    setIsNewSoloModal(false);
  };

  const openNewSoloModal = () => {
    const safeCh = Math.max(1, Math.min(16, selectedSoloChannel || 1));
    const draftText = 'D4:0.5 E4:0.5 F4:0.5 G4:0.5 A4:1 D4:1';
    const parsed = parseNoteSequenceText(draftText);
    const fresh: AutoSoloPreset = {
      id: `solo_custom_${Date.now()}`,
      name: isAr ? 'درجة مخصصة' : 'Custom Solo',
      category: 'preset',
      channel: safeCh,
      bpm: engineState.bpm || 112,
      lengthBeats: parsed.lengthBeats,
      color: 'gold',
      events: parsed.events,
    };
    setEditingSolo(fresh);
    setEditNotesText(draftText);
    setOriginalNotesText(draftText);
    setIsNewSoloModal(true);
  };

  const handleSaveEditedSolo = () => {
    if (!editingSolo) return;
    const notesChanged = editNotesText.trim() !== originalNotesText.trim();
    let finalEvents = editingSolo.events;
    let finalLength = editingSolo.lengthBeats;

    if (notesChanged || finalEvents.length === 0) {
      const parsed = parseNoteSequenceText(editNotesText);
      if (parsed.events.length === 0) {
        notifyUser(
          isAr
            ? 'أدخل نوتة واحدة على الأقل مثل: D4:0.5 Eb4:0.5 F#4:1'
            : 'Enter at least one note like: D4:0.5 Eb4:0.5 F#4:1'
        );
        return;
      }
      finalEvents = parsed.events;
      finalLength = Math.max(1, parsed.lengthBeats);
    }

    const cleaned: AutoSoloPreset = {
      ...editingSolo,
      name: editingSolo.name.trim() || (isAr ? 'سولو' : 'Solo'),
      channel: Math.max(1, Math.min(16, Math.round(editingSolo.channel || 1))),
      bpm: Math.max(40, Math.min(240, Math.round(editingSolo.bpm || 112))),
      lengthBeats: Math.max(0.5, Number(finalLength) || 4),
      events: finalEvents,
    };

    const exists = solos.some((s) => s.id === cleaned.id);
    const nextList = exists
      ? solos.map((s) => (s.id === cleaned.id ? cleaned : s))
      : [cleaned, ...solos];

    persistSolos(nextList);
    setEditingSolo(null);
    setIsNewSoloModal(false);
    notifyUser(isAr ? `تم حفظ: ${cleaned.name}` : `Saved: ${cleaned.name}`);
  };

  const handleDeleteSolo = (soloId: string) => {
    if (engineState.isPlaying && engineState.activePresetId === soloId) {
      autoSoloEngine.stopSolo();
    }
    const remaining = solos.filter((s) => s.id !== soloId);
    persistSolos(remaining.length > 0 ? remaining : DEFAULT_AUTO_SOLO_PRESETS);
    setEditingSolo(null);
    notifyUser(isAr ? 'تم حذف السولو' : 'Solo Deleted');
  };

  const handleResetDefaults = () => {
    autoSoloEngine.stopSolo();
    persistSolos(DEFAULT_AUTO_SOLO_PRESETS);
    notifyUser(isAr ? 'تمت استعادة درجات السولو الافتراضية' : 'Restored Default Solos');
  };

  const activeLoopPct =
    engineState.isPlaying && engineState.lengthBeats > 0
      ? Math.min(100, Math.round((engineState.progressBeat / engineState.lengthBeats) * 100))
      : 0;

  return (
    <div className="retina-gold-card rounded-2xl p-2.5 sm:p-3 space-y-2.5 antialiased tabular-nums">
      {/* Hidden Android-WebView-safe .mid file input */}
      <input
        ref={midFileInputRef}
        type="file"
        accept="*/*"
        onChange={handleImportMidiFile}
        className="sr-only"
      />

      {/* Top Workstation Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-[0.5px] border-[#FACC15]/30">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="p-1.5 rounded-lg bg-[#080808] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] hover:border-[#FACC15] active-press touch-manipulation shrink-0"
            title={isAr ? 'طي / فتح مشغل السولو' : 'Toggle Auto-Solo Panel'}
          >
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  engineState.isRecording
                    ? 'bg-rose-500 animate-pulse'
                    : engineState.isPlaying
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-[#FACC15]/50'
                }`}
              />
              <h3 className="text-xs sm:text-sm font-black text-[#FDE047] tracking-wide truncate">
                {isAr
                  ? 'عازف السولو والدرجات الآلي (Auto-Solo & MIDI Loop)'
                  : 'Auto-Solo & MIDI Loop Player'}
              </h3>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                PURE MIDI OUT ONLY · USB/BLE
              </span>
              <span>•</span>
              <span className="text-[#FACC15]">
                {engineState.isPlaying
                  ? `${engineState.activePresetName} [Ch ${engineState.activeChannel}]`
                  : isAr
                  ? `قناة السولو: Ch ${selectedSoloChannel}`
                  : `Solo Ch ${selectedSoloChannel}`}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons: SOLO CH | Record MIDI In | Import .mid | STOP SOLO */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            dir="ltr"
            className="flex items-center gap-1 bg-[#070707] border-[0.5px] border-[#FACC15]/40 rounded-xl px-2 py-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#FACC15]">SOLO CH</span>
            <select
              value={selectedSoloChannel}
              onChange={(e) => handleSoloChannelChange(Number(e.target.value))}
              className="bg-[#000000] text-[#FFF08A] font-mono font-black text-[11px] px-1.5 py-0.5 rounded border-[0.5px] border-[#FACC15]/40 focus:outline-none"
              title={isAr ? 'اختر قناة MIDI للسولو (Ch 1 افتراضياً)' : 'Select Solo MIDI Channel (Ch 1 default)'}
            >
              {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch} {ch === 1 ? (isAr ? '(افتراضي)' : '(Default)') : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              pointerTriggeredRef.current = 'solo_rec';
              void handleToggleRecord();
            }}
            onClick={() => {
              if (pointerTriggeredRef.current === 'solo_rec') {
                pointerTriggeredRef.current = null;
                return;
              }
              void handleToggleRecord();
            }}
            className={`px-2.5 py-1.5 rounded-xl font-black text-[11px] flex items-center gap-1.5 border-[0.5px] active-press touch-manipulation ${
              engineState.isRecording
                ? 'bg-rose-600 text-white border-rose-200 animate-pulse'
                : 'bg-[#0A0A0A] hover:bg-[#141414] text-rose-300 border-rose-500/50'
            }`}
          >
            <Circle className={`w-3 h-3 ${engineState.isRecording ? 'fill-white' : 'fill-rose-500 text-rose-500'}`} />
            <span>
              {engineState.isRecording
                ? isAr
                  ? `إيقاف وحفظ (${engineState.recordedNoteCount})`
                  : `Stop & Save (${engineState.recordedNoteCount})`
                : isAr
                ? 'تسجيل سولو من الأورج'
                : 'Record MIDI Input'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => midFileInputRef.current?.click()}
            className="px-2.5 py-1.5 rounded-xl bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-[#FACC15]/50 text-[#FFF08A] font-bold text-[11px] flex items-center gap-1 active-press touch-manipulation"
          >
            <Upload className="w-3.5 h-3.5 text-[#FACC15]" />
            <span>{isAr ? 'استيراد .mid' : 'Import .mid'}</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              pointerTriggeredRef.current = 'solo_stop';
              handleStopSolo();
            }}
            onClick={() => {
              if (pointerTriggeredRef.current === 'solo_stop') {
                pointerTriggeredRef.current = null;
                return;
              }
              handleStopSolo();
            }}
            className={`px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 border-[0.5px] active-press touch-manipulation ${
              engineState.isPlaying
                ? 'crystal-ruby-jewel text-white border-[#FDE047] ring-1 ring-rose-400/70'
                : 'bg-[#1A0508] hover:bg-[#2A080D] text-rose-200 border-rose-500/60'
            }`}
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>STOP SOLO</span>
          </button>
        </div>
      </div>

      {/* Live Recording Status Banner */}
      {engineState.isRecording && (
        <div className="bg-rose-950/60 border-[0.5px] border-rose-400/70 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-100 font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
            <span>
              {isAr
                ? 'في انتظار عزفك الحي من الأورج... يلتقط Note On/Off + Pitch Bend تلقائياً'
                : 'Listening for live keyboard MIDI input (Note On/Off + Pitch Bend)...'}
            </span>
          </div>
          <div className="font-mono text-[11px] text-[#FDE047] font-bold">
            Notes: {engineState.recordedNoteCount} · PitchBends: {engineState.recordedBendCount}
          </div>
        </div>
      )}

      {isExpanded && (
        <div className="space-y-2.5">
          {/* Transport Strip: Loop | BPM | Transpose | + Add */}
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/30 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2">
            {/* Loop Toggle */}
            <button
              type="button"
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                pointerTriggeredRef.current = 'solo_loop';
                autoSoloEngine.setLooping(!engineState.isLooping);
              }}
              onClick={() => {
                if (pointerTriggeredRef.current === 'solo_loop') {
                  pointerTriggeredRef.current = null;
                  return;
                }
                autoSoloEngine.setLooping(!engineState.isLooping);
              }}
              className={`px-2.5 py-1.5 rounded-lg font-black text-[11px] flex items-center gap-1.5 border-[0.5px] active-press touch-manipulation ${
                engineState.isLooping
                  ? 'hardware-keycap-gold-active text-[#000000]'
                  : 'bg-[#0A0A0A] text-neutral-300 border-[#FACC15]/35'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>
                {engineState.isLooping
                  ? isAr
                    ? 'Loop 🔁 مستمر'
                    : 'Loop 🔁 ON'
                  : isAr
                  ? 'مرة واحدة 1×'
                  : 'One-Shot 1×'}
              </span>
            </button>

            {/* BPM Slider + Buttons */}
            <div dir="ltr" className="flex items-center gap-1.5 flex-1 min-w-[180px] max-w-xs">
              <Sliders className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
              <span className="text-[10px] font-mono font-bold text-[#FFF08A] shrink-0">
                BPM
              </span>
              <button
                type="button"
                onClick={() => autoSoloEngine.setBpm(engineState.bpm - 2)}
                className="w-6 h-6 rounded bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] flex items-center justify-center active-press touch-manipulation"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="range"
                min={40}
                max={240}
                value={engineState.bpm}
                onChange={(e) => autoSoloEngine.setBpm(Number(e.target.value))}
                className="flex-1 accent-[#FACC15] h-1.5 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => autoSoloEngine.setBpm(engineState.bpm + 2)}
                className="w-6 h-6 rounded bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] flex items-center justify-center active-press touch-manipulation"
              >
                <Plus className="w-3 h-3" />
              </button>
              <span className="w-9 text-center font-mono font-black text-xs text-[#FDE047]">
                {engineState.bpm}
              </span>
            </div>

            {/* Transpose (-12 / +12) */}
            <div dir="ltr" className="flex items-center gap-1">
              <span className="text-[10px] font-mono font-bold text-neutral-400">TRP</span>
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  pointerTriggeredRef.current = 'solo_trp_dn';
                  autoSoloEngine.setTranspose(engineState.transpose - 1);
                }}
                onClick={() => {
                  if (pointerTriggeredRef.current === 'solo_trp_dn') {
                    pointerTriggeredRef.current = null;
                    return;
                  }
                  autoSoloEngine.setTranspose(engineState.transpose - 1);
                }}
                className="w-7 h-7 rounded-lg bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-black text-xs flex items-center justify-center active-press touch-manipulation"
              >
                -1
              </button>
              <button
                type="button"
                onClick={() => autoSoloEngine.setTranspose(0)}
                className={`min-w-[34px] h-7 px-1.5 rounded-lg font-mono font-black text-xs border-[0.5px] ${
                  engineState.transpose !== 0
                    ? 'bg-[#FACC15] text-[#000000] border-[#FEF9C3]'
                    : 'bg-[#0A0A0A] text-neutral-200 border-[#FACC15]/30'
                }`}
                title={isAr ? 'تصفير الطبقة' : 'Reset Transpose'}
              >
                {engineState.transpose > 0 ? `+${engineState.transpose}` : engineState.transpose}
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  pointerTriggeredRef.current = 'solo_trp_up';
                  autoSoloEngine.setTranspose(engineState.transpose + 1);
                }}
                onClick={() => {
                  if (pointerTriggeredRef.current === 'solo_trp_up') {
                    pointerTriggeredRef.current = null;
                    return;
                  }
                  autoSoloEngine.setTranspose(engineState.transpose + 1);
                }}
                className="w-7 h-7 rounded-lg bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-black text-xs flex items-center justify-center active-press touch-manipulation"
              >
                +1
              </button>
            </div>

            {/* New Custom Solo + Reset Defaults */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={openNewSoloModal}
                className="px-2 py-1.5 rounded-lg bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-bold text-[10px] flex items-center gap-1 active-press touch-manipulation"
              >
                <Plus className="w-3 h-3" />
                <span>{isAr ? 'جديد' : 'New'}</span>
              </button>
              <button
                type="button"
                onClick={handleResetDefaults}
                className="px-2 py-1.5 rounded-lg bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-neutral-700 text-neutral-400 hover:text-white font-mono text-[10px]"
                title={isAr ? 'استعادة الدرجات الجاهزة' : 'Restore Default Solos'}
              >
                ↺
              </button>
            </div>
          </div>

          {/* Live Beat Progress Bar when Playing */}
          {engineState.isPlaying && (
            <div className="w-full h-1 rounded-full bg-[#111111] overflow-hidden border-[0.5px] border-[#FACC15]/25">
              <div
                className="h-full bg-gradient-to-r from-[#FACC15] to-emerald-400 transition-all duration-75"
                style={{ width: `${activeLoopPct}%` }}
              />
            </div>
          )}

          {/* Solo & Darja Preset Buttons Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {solos.map((solo) => {
              const isActive =
                engineState.isPlaying && engineState.activePresetId === solo.id;
              const palette = SOLO_COLOR_STYLES[solo.color || 'gold'];
              const ptrKey = `solo_pad_${solo.id}`;
              const noteCount = solo.events.filter((e) => e.type === 'note_on').length;

              return (
                <div key={solo.id} className="relative group">
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      if (e.button !== 0 && e.pointerType === 'mouse') return;
                      pointerTriggeredRef.current = ptrKey;
                      handleSoloPadTrigger(solo);
                    }}
                    onClick={() => {
                      if (pointerTriggeredRef.current === ptrKey) {
                        pointerTriggeredRef.current = null;
                        return;
                      }
                      handleSoloPadTrigger(solo);
                    }}
                    className={`w-full min-h-[56px] rounded-xl px-2.5 py-2 flex flex-col items-center justify-center text-center active-press touch-manipulation ${
                      isActive ? palette.active : palette.idle
                    }`}
                  >
                    {/* Corner LED */}
                    <span
                      className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full border-[0.5px] border-[#000000]/80 ${
                        isActive ? 'bg-emerald-400 animate-pulse' : 'bg-[#000000]/45'
                      }`}
                    />

                    <span
                      className={`font-black text-xs sm:text-sm truncate w-full px-3 leading-tight ${
                        isActive ? palette.textActive : palette.textIdle
                      }`}
                    >
                      {solo.name}
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold mt-0.5 opacity-80 ${
                        isActive ? palette.textActive : palette.textIdle
                      }`}
                    >
                      Ch {solo.channel} · {solo.bpm} BPM · {noteCount}N
                    </span>
                  </button>

                  {/* Quick Edit Pencil */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEditModal(solo);
                    }}
                    title={isAr ? `تعديل ${solo.name}` : `Edit ${solo.name}`}
                    className="absolute top-1 end-1 p-1 rounded-md bg-[#000000]/80 border-[0.5px] border-[#FACC15]/50 text-[#FDE047] hover:border-[#FACC15] active-press"
                  >
                    <Edit3 className="w-2.5 h-2.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Edit / Create Solo Modal */}
      {editingSolo && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/60 rounded-2xl p-4 sm:p-5 max-w-lg w-full max-h-[92vh] overflow-y-auto space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#FACC15]/30">
              <h3 className="font-black text-[#FDE047] text-sm sm:text-base flex items-center gap-2">
                <Music className="w-4 h-4 text-[#FACC15]" />
                <span>
                  {isNewSoloModal
                    ? isAr
                      ? 'إضافة سولو / درجة جديدة'
                      : 'Add New Auto-Solo'
                    : isAr
                    ? 'تعديل السولو / الدرجة'
                    : 'Edit Auto-Solo Preset'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingSolo(null)}
                className="text-neutral-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Solo Name */}
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'الاسم المعروض على الزر:' : 'Button Name:'}
                </label>
                <input
                  type="text"
                  value={editingSolo.name}
                  onChange={(e) => setEditingSolo({ ...editingSolo, name: e.target.value })}
                  className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-3 py-2 text-white font-bold focus:outline-none focus:border-[#FACC15]"
                />
              </div>

              {/* Channel, BPM, Length */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'القناة (Ch):' : 'Channel (1–16):'}
                  </label>
                  <select
                    value={editingSolo.channel}
                    onChange={(e) =>
                      setEditingSolo({ ...editingSolo, channel: Number(e.target.value) })
                    }
                    className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-2 py-2 text-[#FDE047] font-mono font-bold focus:outline-none"
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>
                        Ch {ch} {ch === 1 ? (isAr ? '(رئيسية)' : '(Main)') : ch === 16 ? '(Arranger)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'السرعة (BPM):' : 'BPM:'}
                  </label>
                  <input
                    type="number"
                    min={40}
                    max={240}
                    value={editingSolo.bpm}
                    onChange={(e) =>
                      setEditingSolo({
                        ...editingSolo,
                        bpm: Math.max(40, Math.min(240, Number(e.target.value) || 112)),
                      })
                    }
                    className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-2.5 py-2 text-white font-mono focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'طول الدورة (Beats):' : 'Beats:'}
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={256}
                    step={0.5}
                    value={editingSolo.lengthBeats}
                    onChange={(e) =>
                      setEditingSolo({
                        ...editingSolo,
                        lengthBeats: Math.max(0.5, Number(e.target.value) || 4),
                      })
                    }
                    className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-2.5 py-2 text-white font-mono focus:outline-none"
                  />
                </div>
              </div>

              {editingSolo.channel === 16 && (
                <div className="bg-amber-950/50 border-[0.5px] border-amber-400/60 rounded-lg px-2.5 py-1.5 text-[11px] text-amber-200">
                  {isAr
                    ? 'تنبيه: القناة 16 مخصصة لإيقاعات الأورج — يُنصح باستخدام القناة 1 لعزف السولو بصوت Upper 1.'
                    : 'Note: Ch 16 is typically Arranger/Style control. Ch 1 is recommended for lead solo voice.'}
                </div>
              )}

              {/* Note Sequence Editor */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-neutral-300 font-bold">
                    {isAr ? 'النوتات والمدد (مثل D4:0.5 Eb4:0.5 F#4:1):' : 'Notes & Durations (e.g. D4:0.5 Eb4:0.5 F#4:1):'}
                  </label>
                  <span className="text-[10px] font-mono text-[#FACC15]">
                    {editingSolo.events.filter((e) => e.type === 'pitch_bend').length > 0
                      ? isAr
                        ? '+ PitchBend محفوظ'
                        : '+ PitchBend preserved'
                      : ''}
                  </span>
                </div>

                <textarea
                  dir="ltr"
                  rows={3}
                  value={editNotesText}
                  onChange={(e) => setEditNotesText(e.target.value)}
                  placeholder="D4:0.5 E4:0.5 F4:0.5 G4:0.5 A4:1"
                  className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-3 py-2 text-[#FFF08A] font-mono text-xs focus:outline-none focus:border-[#FACC15]"
                />

                {/* Quick Touch Note Insert Chips */}
                <div dir="ltr" className="flex flex-wrap gap-1 mt-1.5">
                  {QUICK_NOTE_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() =>
                        setEditNotesText((prev) => (prev.trim() ? `${prev.trim()} ${chip}` : chip))
                      }
                      className="px-2 py-0.5 rounded bg-[#0C0C0C] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/35 text-[10px] font-mono font-bold text-[#FDE047]"
                    >
                      +{chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Individual Color Picker */}
              <div>
                <label className="text-neutral-300 font-bold block mb-1.5">
                  {isAr ? 'لون الزر:' : 'Button Color:'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(SOLO_COLOR_STYLES) as PadIndividualColorId[]).map((cId) => {
                    const style = SOLO_COLOR_STYLES[cId];
                    const picked = (editingSolo.color || 'gold') === cId;
                    return (
                      <button
                        key={cId}
                        type="button"
                        onClick={() => setEditingSolo({ ...editingSolo, color: cId })}
                        className={`w-6 h-6 rounded-full border ${style.swatch} ${
                          picked ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t-[0.5px] border-[#FACC15]/30">
              {!isNewSoloModal ? (
                <button
                  type="button"
                  onClick={() => handleDeleteSolo(editingSolo.id)}
                  className="px-3 py-2 rounded-xl bg-rose-950/70 hover:bg-rose-900 border-[0.5px] border-rose-500/60 text-rose-200 font-bold text-xs flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حذف' : 'Delete'}</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const parsed =
                      editNotesText.trim() !== originalNotesText.trim()
                        ? parseNoteSequenceText(editNotesText)
                        : { events: editingSolo.events, lengthBeats: editingSolo.lengthBeats };
                    if (parsed.events.length > 0) {
                      autoSoloEngine.startSolo({
                        ...editingSolo,
                        events: parsed.events,
                        lengthBeats: parsed.lengthBeats,
                      });
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-bold text-xs flex items-center gap-1"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{isAr ? 'تجربة على الأورج' : 'Test on Keyboard'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveEditedSolo}
                  className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#000000] font-black text-xs flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حفظ' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
