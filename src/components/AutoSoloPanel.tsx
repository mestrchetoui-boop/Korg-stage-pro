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
  formatEventsToNoteText,
  parseMidiFileToSoloPreset,
  parseNoteSequenceText,
} from '../services/midiFileParser';
import {
  SoloAudioRecord,
  listSoloAudioClips,
  getSoloAudioClipById,
  saveSoloAudioClip,
  deleteSoloAudioClip,
} from '../services/soloAudioDb';
import { convertAudioClipToMidiSolo } from '../services/audioToMidi';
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
  Scissors,
  Wand2,
  FileAudio,
} from 'lucide-react';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { midiEngine } from '../services/midiEngine';
import { midiNoteToName } from '../services/midiFileParser';

interface AutoSoloPanelProps {
  lang: 'ar' | 'en';
  defaultPlayChannel?: number;
  onToast?: (msg: string) => void;
}

const AUTO_SOLO_STORAGE_KEY_V2 = 'korg_stage_auto_solos_v2';
const AUTO_SOLO_STORAGE_KEY_V1 = 'korg_stage_auto_solos_v1';
const SOLO_CHANNEL_STORAGE_KEY = 'korg_auto_solo_channel_v2_global6';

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

const BUILTIN_PRESET_IDS = new Set([
  'solo_bayati_d',
  'solo_hijaz_d',
  'solo_rast_c',
  'solo_kurd_d',
  'solo_saba_d',
  'solo_chaabi',
  'solo_nay_taqsim',
  'solo_arp_strings',
]);

/**
 * Loads ONLY user-recorded, .mid-imported, or user-created solos.
 * All built-in presets are intentionally omitted.
 */
const loadSavedSolos = (): AutoSoloPreset[] => {
  try {
    const rawV2 = localStorage.getItem(AUTO_SOLO_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) return parsed;
    }

    const rawV1 = localStorage.getItem(AUTO_SOLO_STORAGE_KEY_V1);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        const userOnly = parsedV1.filter(
          (s: AutoSoloPreset) => s && !BUILTIN_PRESET_IDS.has(s.id)
        );
        localStorage.setItem(AUTO_SOLO_STORAGE_KEY_V2, JSON.stringify(userOnly));
        return userOnly;
      }
    }
  } catch (_) {}
  return [];
};

const formatClipSec = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
};

interface Mp3TrimmerDraft {
  id?: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  previewUrl: string;
  duration: number;
  startTime: number;
  endTime: number;
  speed: number;
  color: PadIndividualColorId;
  isExisting: boolean;
}

export const AutoSoloPanel: React.FC<AutoSoloPanelProps> = ({
  lang,
  defaultPlayChannel = 6,
  onToast,
}) => {
  const isAr = lang === 'ar';
  const [selectedSoloChannel, setSelectedSoloChannel] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SOLO_CHANNEL_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 16) return Math.round(saved);
    } catch (_) {}
    return Math.max(1, Math.min(16, defaultPlayChannel || 6));
  });
  const [solos, setSolos] = useState<AutoSoloPreset[]>(loadSavedSolos);
  const [engineState, setEngineState] = useState<AutoSoloPlaybackState>(() =>
    autoSoloEngine.getState()
  );
  const [isExpanded, setIsExpanded] = useState<boolean>(true);

  // MIDI Solo Edit modal state
  const [editingSolo, setEditingSolo] = useState<AutoSoloPreset | null>(null);
  const [editNotesText, setEditNotesText] = useState<string>('');
  const [originalNotesText, setOriginalNotesText] = useState<string>('');
  const [isNewSoloModal, setIsNewSoloModal] = useState<boolean>(false);

  // MP3 Solo Trimmer & Offline IndexedDB Library State
  const [mp3Clips, setMp3Clips] = useState<SoloAudioRecord[]>([]);
  const [activeMp3Id, setActiveMp3Id] = useState<string | null>(null);
  const [isMp3Playing, setIsMp3Playing] = useState<boolean>(false);
  const [mp3CurrentTime, setMp3CurrentTime] = useState<number>(0);
  const [mp3Speed, setMp3Speed] = useState<number>(1.0);
  const [trimmerDraft, setTrimmerDraft] = useState<Mp3TrimmerDraft | null>(null);
  const [isPreviewingTrim, setIsPreviewingTrim] = useState<boolean>(false);
  const [convertingClipId, setConvertingClipId] = useState<string | null>(null);

  const midFileInputRef = useRef<HTMLInputElement | null>(null);
  const mp3FileInputRef = useRef<HTMLInputElement | null>(null);
  const mp3AudioRef = useRef<HTMLAudioElement | null>(null);
  const trimPreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeMp3ObjectUrlRef = useRef<string | null>(null);
  const activeClipBoundsRef = useRef<{ start: number; end: number; loop: boolean }>({
    start: 0,
    end: 10,
    loop: true,
  });
  const mp3RafRef = useRef<number | null>(null);
  const { getPressProps } = useScrollSafePress();

  const [soloMidiInFlash, setSoloMidiInFlash] = useState<boolean>(false);
  const [soloRxInfo, setSoloRxInfo] = useState<string>('');
  const soloMidiInTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = autoSoloEngine.subscribe((next) => {
      setEngineState(next);
    });
    const unsubNotes = midiEngine.subscribeNotes((note, _vel, isNoteOn, ch) => {
      setSoloMidiInFlash(true);
      if (isNoteOn) {
        setSoloRxInfo(`${midiNoteToName(note)}${ch ? ` Ch${ch}` : ''}`);
      }
      if (soloMidiInTimerRef.current !== null) {
        clearTimeout(soloMidiInTimerRef.current);
      }
      soloMidiInTimerRef.current = window.setTimeout(() => {
        setSoloMidiInFlash(false);
      }, 200);
    });
    return () => {
      unsub();
      unsubNotes();
      if (soloMidiInTimerRef.current !== null) {
        clearTimeout(soloMidiInTimerRef.current);
      }
    };
  }, []);

  // Load saved offline MP3 solo clips from IndexedDB
  useEffect(() => {
    let mounted = true;
    listSoloAudioClips().then((clips) => {
      if (mounted) setMp3Clips(clips);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Keep loop flag synced with ref for smooth audio loop clamping
  useEffect(() => {
    activeClipBoundsRef.current.loop = engineState.isLooping;
  }, [engineState.isLooping]);

  useEffect(() => {
    if (mp3AudioRef.current) {
      mp3AudioRef.current.playbackRate = mp3Speed;
    }
  }, [mp3Speed]);

  // Ensure clean stop on unmount
  useEffect(() => {
    return () => {
      autoSoloEngine.stopSolo();
      stopMp3Playback();
      if (activeMp3ObjectUrlRef.current) {
        try { URL.revokeObjectURL(activeMp3ObjectUrlRef.current); } catch {}
      }
    };
  }, []);

  const persistSolos = (next: AutoSoloPreset[]) => {
    setSolos(next);
    try {
      localStorage.setItem(AUTO_SOLO_STORAGE_KEY_V2, JSON.stringify(next));
    } catch (_) {}
  };

  const notifyUser = (msg: string) => {
    if (onToast) onToast(msg);
  };

  const stopMp3Playback = () => {
    if (mp3RafRef.current !== null) {
      cancelAnimationFrame(mp3RafRef.current);
      mp3RafRef.current = null;
    }
    if (mp3AudioRef.current) {
      mp3AudioRef.current.pause();
    }
    setIsMp3Playing(false);
  };

  const stopTrimPreview = () => {
    if (trimPreviewAudioRef.current) {
      trimPreviewAudioRef.current.pause();
    }
    setIsPreviewingTrim(false);
  };

  const closeTrimmerModal = () => {
    stopTrimPreview();
    if (trimmerDraft?.previewUrl) {
      try { URL.revokeObjectURL(trimmerDraft.previewUrl); } catch {}
    }
    setTrimmerDraft(null);
  };

  const handleSoloChannelChange = (nextCh: number) => {
    const safeCh = Math.max(1, Math.min(16, Math.round(nextCh || 6)));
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
    stopMp3Playback();
    setActiveMp3Id(null);

    if (engineState.isPlaying && engineState.activePresetId === solo.id) {
      autoSoloEngine.stopSolo();
      notifyUser(isAr ? `إيقاف: ${solo.name}` : `Stopped: ${solo.name}`);
      return;
    }
    const resolvedSolo: AutoSoloPreset = {
      ...solo,
      channel: solo.channel || selectedSoloChannel || 6,
    };
    autoSoloEngine.startSolo(resolvedSolo);
    notifyUser(
      isAr
        ? `تشغيل سولو: ${resolvedSolo.name} [Ch ${resolvedSolo.channel}]`
        : `Playing Solo: ${resolvedSolo.name} [Ch ${resolvedSolo.channel}]`
    );
  };

  const handleStopAllSolo = () => {
    autoSoloEngine.stopSolo();
    stopMp3Playback();
    setActiveMp3Id(null);
    notifyUser(isAr ? 'تم إيقاف السولو' : 'Solo Stopped');
  };

  const handleToggleRecord = async () => {
    if (engineState.isRecording) {
      const recIndex = solos.filter((s) => s.category === 'recorded').length + 1;
      const defaultName = isAr ? `سولو مسجل #${recIndex}` : `Recorded Solo #${recIndex}`;
      const recorded = autoSoloEngine.stopRecording(defaultName);
      if (recorded) {
        const targetCh = Math.max(1, Math.min(16, selectedSoloChannel || 6));
        const tagged: AutoSoloPreset = { ...recorded, channel: targetCh };
        persistSolos([tagged, ...solos]);
        notifyUser(
          isAr
            ? `تم حفظ السولو الصافي Ch ${targetCh} (${tagged.events.filter((e) => e.type === 'note_on').length} نوتة بدون باص/إيقاع)`
            : `Saved pure Monophonic Lead Ch ${targetCh} (${tagged.events.filter((e) => e.type === 'note_on').length} notes)`
        );
      } else {
        notifyUser(
          isAr
            ? 'لم يتم التقاط نوتات سولو — تأكد من توصيل USB MIDI IN'
            : 'No solo notes captured — check USB MIDI IN connection'
        );
      }
      return;
    }

    stopMp3Playback();
    setActiveMp3Id(null);
    await autoSoloEngine.startRecording(engineState.bpm);
    notifyUser(
      isAr
        ? 'جاري تسجيل السولو (Omni Ch 1..16)... اعزف الآن على الأورج'
        : 'Recording Solo MIDI (Omni Ch 1..16)... Play now'
    );
  };

  const handleImportMidiFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseMidiFileToSoloPreset(buffer, file.name);
      const targetCh = Math.max(1, Math.min(16, selectedSoloChannel || 6));
      const imported: AutoSoloPreset = { ...parsed, channel: targetCh };
      persistSolos([imported, ...solos]);
      notifyUser(
        isAr
          ? `تم استيراد اللحن الصافي (Ch ${targetCh} Monophonic Lead): ${imported.name} (${imported.events.filter((ev) => ev.type === 'note_on').length} نوتة)`
          : `Imported clean Lead MIDI (Ch ${targetCh}): ${imported.name}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyUser(isAr ? `تعذر قراءة ملف MIDI (${msg})` : `Invalid MIDI file (${msg})`);
    }
  };

  // Pick MP3 / WAV / M4A from Phone & open Trimmer Modal
  const handleSelectMp3File = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const previewUrl = URL.createObjectURL(file);
    try {
      const duration = await new Promise<number>((resolve, reject) => {
        const probe = document.createElement('audio');
        probe.preload = 'metadata';
        const cleanup = () => {
          probe.onloadedmetadata = null;
          probe.onerror = null;
        };
        probe.onloadedmetadata = () => {
          const d = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 30;
          cleanup();
          resolve(d);
        };
        probe.onerror = () => {
          cleanup();
          reject(new Error('Unsupported audio format'));
        };
        probe.src = previewUrl;
        probe.load();
      });

      const cleanName = file.name.replace(/\.[^/.]+$/, '').trim() || 'MP3 Solo';
      setTrimmerDraft({
        name: cleanName.slice(0, 28),
        mimeType: file.type || 'audio/mpeg',
        size: file.size,
        blob: file,
        previewUrl,
        duration,
        startTime: 0,
        endTime: Number(Math.min(duration, Math.max(1, duration)).toFixed(2)),
        speed: 1.0,
        color: 'amber',
        isExisting: false,
      });
    } catch {
      URL.revokeObjectURL(previewUrl);
      notifyUser(
        isAr
          ? 'تعذر قراءة الملف الصوتي — اختر ملف MP3 أو WAV أو M4A'
          : 'Could not load audio file — select MP3, WAV, or M4A'
      );
    }
  };

  const openEditMp3TrimModal = (clip: SoloAudioRecord) => {
    stopTrimPreview();
    const previewUrl = URL.createObjectURL(clip.blob);
    setTrimmerDraft({
      id: clip.id,
      name: clip.name,
      mimeType: clip.mimeType,
      size: clip.size,
      blob: clip.blob,
      previewUrl,
      duration: clip.duration,
      startTime: clip.startTime,
      endTime: clip.endTime,
      speed: clip.speed || 1.0,
      color: clip.color || 'amber',
      isExisting: true,
    });
  };

  const handleToggleTrimPreview = async () => {
    const audio = trimPreviewAudioRef.current;
    if (!audio || !trimmerDraft) return;

    if (isPreviewingTrim) {
      stopTrimPreview();
      return;
    }

    audio.muted = false;
    audio.defaultMuted = false;
    audio.volume = 1.0;
    audio.playbackRate = trimmerDraft.speed;
    audio.currentTime = trimmerDraft.startTime;
    try {
      await audio.play();
      setIsPreviewingTrim(true);
    } catch {
      setIsPreviewingTrim(false);
    }
  };

  const handleSaveTrimmedMp3 = async () => {
    if (!trimmerDraft) return;
    const safeStart = Math.max(0, Math.min(trimmerDraft.duration - 0.2, trimmerDraft.startTime));
    const safeEnd = Math.max(safeStart + 0.2, Math.min(trimmerDraft.duration, trimmerDraft.endTime));

    const record: SoloAudioRecord = {
      id: trimmerDraft.id || `solo_mp3_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmerDraft.name.trim() || 'MP3 Solo',
      mimeType: trimmerDraft.mimeType,
      size: trimmerDraft.size,
      blob: trimmerDraft.blob,
      duration: trimmerDraft.duration,
      startTime: Number(safeStart.toFixed(2)),
      endTime: Number(safeEnd.toFixed(2)),
      speed: trimmerDraft.speed,
      color: trimmerDraft.color,
      addedAt: Date.now(),
    };

    try {
      await saveSoloAudioClip(record);
      setMp3Clips((prev) => {
        const exists = prev.some((c) => c.id === record.id);
        return exists ? prev.map((c) => (c.id === record.id ? record : c)) : [record, ...prev];
      });
      if (activeMp3Id === record.id) {
        activeClipBoundsRef.current = {
          start: record.startTime,
          end: record.endTime,
          loop: engineState.isLooping,
        };
      }
      closeTrimmerModal();
      notifyUser(
        isAr
          ? `تم حفظ سولو MP3 أوفلاين: ${record.name} (${formatClipSec(record.startTime)} → ${formatClipSec(record.endTime)})`
          : `Saved offline MP3 solo: ${record.name}`
      );
    } catch {
      notifyUser(isAr ? 'تعذر حفظ المقطع في ذاكرة الجهاز' : 'Failed to save clip to IndexedDB');
    }
  };

  const handleDeleteMp3Clip = async (clipId: string) => {
    if (activeMp3Id === clipId) {
      stopMp3Playback();
      setActiveMp3Id(null);
    }
    await deleteSoloAudioClip(clipId).catch(() => {});
    setMp3Clips((prev) => prev.filter((c) => c.id !== clipId));
    closeTrimmerModal();
    notifyUser(isAr ? 'تم حذف مقطع MP3' : 'MP3 Solo Deleted');
  };

  const startMp3LoopMonitor = () => {
    if (mp3RafRef.current !== null) cancelAnimationFrame(mp3RafRef.current);
    const tickMonitor = () => {
      const audio = mp3AudioRef.current;
      if (!audio || audio.paused) {
        mp3RafRef.current = null;
        return;
      }
      const { start, end, loop } = activeClipBoundsRef.current;
      const nowTime = audio.currentTime;
      setMp3CurrentTime(nowTime);

      if (nowTime >= end - 0.03) {
        if (loop) {
          audio.currentTime = start;
          setMp3CurrentTime(start);
        } else {
          stopMp3Playback();
          audio.currentTime = start;
          setMp3CurrentTime(start);
          return;
        }
      }
      mp3RafRef.current = requestAnimationFrame(tickMonitor);
    };
    mp3RafRef.current = requestAnimationFrame(tickMonitor);
  };

  const handlePlayMp3Clip = async (clip: SoloAudioRecord) => {
    if (engineState.isRecording) {
      notifyUser(isAr ? 'أوقف التسجيل أولاً' : 'Stop recording first');
      return;
    }

    // Stop any running MIDI solo first
    autoSoloEngine.stopSolo();

    if (activeMp3Id === clip.id && isMp3Playing) {
      stopMp3Playback();
      return;
    }

    const audio = mp3AudioRef.current;
    if (!audio) return;

    // Re-fetch fresh blob from IndexedDB if needed so URL is never stale
    const freshClip = (await getSoloAudioClipById(clip.id)) || clip;
    const nextUrl = URL.createObjectURL(freshClip.blob);
    if (activeMp3ObjectUrlRef.current) {
      try { URL.revokeObjectURL(activeMp3ObjectUrlRef.current); } catch {}
    }
    activeMp3ObjectUrlRef.current = nextUrl;

    activeClipBoundsRef.current = {
      start: freshClip.startTime,
      end: freshClip.endTime,
      loop: engineState.isLooping,
    };
    setActiveMp3Id(freshClip.id);
    setMp3Speed(freshClip.speed || 1.0);
    setMp3CurrentTime(freshClip.startTime);

    audio.muted = false;
    audio.defaultMuted = false;
    audio.volume = 1.0;
    audio.src = nextUrl;
    audio.load();

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        audio.removeEventListener('loadeddata', finish);
        audio.removeEventListener('canplay', finish);
        audio.removeEventListener('error', finish);
        resolve();
      };
      audio.addEventListener('loadeddata', finish, { once: true });
      audio.addEventListener('canplay', finish, { once: true });
      audio.addEventListener('error', finish, { once: true });
      window.setTimeout(finish, 1500);
    });

    audio.muted = false;
    audio.defaultMuted = false;
    audio.volume = 1.0;
    audio.playbackRate = freshClip.speed || mp3Speed || 1.0;
    audio.currentTime = freshClip.startTime;

    try {
      await audio.play();
      setIsMp3Playing(true);
      startMp3LoopMonitor();
      notifyUser(
        isAr
          ? `🎧 تشغيل سولو MP3: ${freshClip.name} (${formatClipSec(freshClip.startTime)} → ${formatClipSec(freshClip.endTime)})`
          : `🎧 Playing MP3 Solo: ${freshClip.name}`
      );
    } catch {
      setIsMp3Playing(false);
      notifyUser(isAr ? 'تعذر تشغيل المقطع الصوتي' : 'Could not play audio clip');
    }
  };

  const handleConvertMp3ToMidi = async (clip: SoloAudioRecord) => {
    setConvertingClipId(clip.id);
    try {
      const freshClip = (await getSoloAudioClipById(clip.id)) || clip;
      const targetCh = Math.max(1, Math.min(16, selectedSoloChannel || 6));
      const convertedPreset = await convertAudioClipToMidiSolo(
        freshClip.blob,
        freshClip.name,
        freshClip.startTime,
        freshClip.endTime,
        targetCh
      );
      persistSolos([convertedPreset, ...solos]);
      notifyUser(
        isAr
          ? `✨ تم تحويل "${freshClip.name}" إلى صولو Legato صافي (${convertedPreset.events.filter((e) => e.type === 'note_on').length} نوتة على Ch ${convertedPreset.channel})`
          : `✨ Converted "${freshClip.name}" to Monophonic Legato Lead (Ch ${convertedPreset.channel})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyUser(
        isAr ? `تعذر التحويل إلى MIDI (${msg})` : `Could not convert clip to MIDI (${msg})`
      );
    } finally {
      setConvertingClipId(null);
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
    const safeCh = Math.max(1, Math.min(16, selectedSoloChannel || 6));
    const draftText = 'D4:0.5 E4:0.5 F4:0.5 G4:0.5 A4:1 D4:1';
    const parsed = parseNoteSequenceText(draftText);
    const fresh: AutoSoloPreset = {
      id: `solo_custom_${Date.now()}`,
      name: isAr ? 'سولو جديد' : 'Custom Solo',
      category: 'recorded',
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

    const cleanEvents = finalEvents.filter(
      (ev) => ev.type === 'note_on' || ev.type === 'note_off' || ev.type === 'pitch_bend'
    );

    const cleaned: AutoSoloPreset = {
      ...editingSolo,
      name: editingSolo.name.trim() || (isAr ? 'سولو' : 'Solo'),
      channel: Math.max(1, Math.min(16, Math.round(editingSolo.channel || 6))),
      bpm: Math.max(40, Math.min(240, Math.round(editingSolo.bpm || 112))),
      lengthBeats: Math.max(0.5, Number(finalLength) || 4),
      events: cleanEvents,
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
    persistSolos(remaining);
    setEditingSolo(null);
    notifyUser(isAr ? 'تم حذف السولو' : 'Solo Deleted');
  };

  const activeMp3Clip = mp3Clips.find((c) => c.id === activeMp3Id) || null;
  const activeMp3Pct =
    activeMp3Clip && isMp3Playing && activeMp3Clip.endTime > activeMp3Clip.startTime
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((mp3CurrentTime - activeMp3Clip.startTime) /
                (activeMp3Clip.endTime - activeMp3Clip.startTime)) *
                100
            )
          )
        )
      : 0;

  const activeLoopPct =
    engineState.isPlaying && engineState.lengthBeats > 0
      ? Math.min(100, Math.round((engineState.progressBeat / engineState.lengthBeats) * 100))
      : 0;

  return (
    <div className="retina-gold-card rounded-2xl p-2.5 sm:p-3 space-y-2.5 antialiased tabular-nums touch-pan-y">
      {/* Hidden Android-WebView-safe .mid & MP3 file inputs */}
      <input
        ref={midFileInputRef}
        type="file"
        accept="*/*"
        onChange={handleImportMidiFile}
        className="sr-only"
      />
      <input
        ref={mp3FileInputRef}
        type="file"
        accept="*/*"
        onChange={handleSelectMp3File}
        className="sr-only"
      />

      {/* Hidden MP3 Solo Player Element */}
      <audio
        ref={mp3AudioRef}
        preload="auto"
        muted={false}
        className="hidden"
      />

      {/* Top Workstation Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-[0.5px] border-[#FACC15]/30">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            {...getPressProps('solo_expand', () => setIsExpanded((prev) => !prev))}
            className="p-1.5 rounded-lg bg-[#080808] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] hover:border-[#FACC15] active-press touch-pan-y shrink-0"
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
                    : engineState.isPlaying || isMp3Playing
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-[#FACC15]/50'
                }`}
              />
              <h3 className="text-xs sm:text-sm font-black text-[#FDE047] tracking-wide truncate">
                {isAr
                  ? 'عازف السولو الخاص بك (MIDI Live + مقاطع MP3 مقصوصة)'
                  : 'Custom Solo & MP3 Trimmer Player'}
              </h3>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                LEGATO +4ms · 0x90/0x80/0xE0 ONLY · TRP 0
              </span>
              <span>•</span>
              <span className="text-[#FACC15]">
                {engineState.isPlaying
                  ? `${engineState.activePresetName} [Ch ${engineState.activeChannel}]`
                  : isMp3Playing && activeMp3Clip
                  ? `MP3: ${activeMp3Clip.name}`
                  : isAr
                  ? `قناة MIDI: Ch ${selectedSoloChannel}`
                  : `MIDI Ch ${selectedSoloChannel}`}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons: SOLO CH | Record MIDI | Import .mid | + Add MP3 Solo | STOP SOLO */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            dir="ltr"
            className={`flex items-center gap-1 rounded-xl px-2 py-1 border-[0.5px] transition-all duration-75 ${
              soloMidiInFlash
                ? 'bg-emerald-950/85 border-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                : 'bg-[#070707] border-white/10'
            }`}
            title={isAr ? 'استقبال سولو MIDI IN (Omni Ch 1..16)' : 'Solo MIDI IN Signal (Omni Ch 1..16)'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                soloMidiInFlash ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]' : 'bg-emerald-950 border border-emerald-700/60'
              }`}
            />
            <span className={`text-[9px] font-mono font-black ${soloMidiInFlash ? 'text-emerald-300' : 'text-neutral-400'}`}>
              IN
            </span>
            {soloRxInfo && (
              <span className="text-[9px] font-mono font-bold text-emerald-400">{soloRxInfo}</span>
            )}
          </div>

          <div
            dir="ltr"
            className="flex items-center gap-1 bg-[#070707] border-[0.5px] border-[#FACC15]/40 rounded-xl px-2 py-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#FACC15]">SOLO CH</span>
            <select
              value={selectedSoloChannel}
              onChange={(e) => handleSoloChannelChange(Number(e.target.value))}
              className="bg-[#000000] text-[#FFF08A] font-mono font-black text-[11px] px-1.5 py-0.5 rounded border-[0.5px] border-[#FACC15]/40 focus:outline-none"
              title={isAr ? 'اختر قناة MIDI للسولو (Ch 6 Global افتراضياً)' : 'Select Solo MIDI Channel (Ch 6 Global default)'}
            >
              {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch} {ch === 6 ? (isAr ? '(افتراضي Global)' : '(Default Global)') : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            {...getPressProps('solo_rec', () => {
              void handleToggleRecord();
            })}
            className={`px-2.5 py-1.5 rounded-xl font-black text-[11px] flex items-center gap-1.5 border-[0.5px] active-press touch-pan-y ${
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
            {...getPressProps(
              'solo_import_mid',
              () => midFileInputRef.current?.click(),
              { deferToClick: true }
            )}
            className="px-2.5 py-1.5 rounded-xl bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-[#FACC15]/50 text-[#FFF08A] font-bold text-[11px] flex items-center gap-1 active-press touch-pan-y"
          >
            <Upload className="w-3.5 h-3.5 text-[#FACC15]" />
            <span>{isAr ? 'استيراد .mid' : 'Import .mid'}</span>
          </button>

          <button
            type="button"
            {...getPressProps(
              'solo_import_mp3',
              () => mp3FileInputRef.current?.click(),
              { deferToClick: true }
            )}
            className="px-2.5 py-1.5 rounded-xl hardware-keycap-gold text-[#000000] border-[0.5px] border-[#FEF9C3] font-black text-[11px] flex items-center gap-1 active-press touch-pan-y"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>{isAr ? '+ إضافة سولو MP3 من الهاتف' : '+ Add MP3 Solo'}</span>
          </button>

          <button
            type="button"
            {...getPressProps('solo_stop', handleStopAllSolo)}
            className={`px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 border-[0.5px] active-press touch-pan-y ${
              engineState.isPlaying || isMp3Playing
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
                ? `التقاط السولو الحي (Omni Ch 1..16 · حفظ صافي Ch ${selectedSoloChannel} Monophonic)...`
                : `Listening for Solo MIDI Input (Omni Ch 1..16 · Saves Ch ${selectedSoloChannel} Monophonic)...`}
            </span>
          </div>
          <div className="font-mono text-[11px] text-[#FDE047] font-bold">
            Notes: {engineState.recordedNoteCount} · PitchBends: {engineState.recordedBendCount}
          </div>
        </div>
      )}

      {isExpanded && (
        <div className="space-y-2.5 touch-pan-y">
          {/* Transport Strip: Loop | BPM / MP3 Speed | Transpose | + Custom MIDI Button */}
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/30 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 touch-pan-y">
            {/* Loop Toggle (Shared by MIDI Solo & MP3 Trimmer Player) */}
            <button
              type="button"
              {...getPressProps('solo_loop', () => autoSoloEngine.setLooping(!engineState.isLooping))}
              className={`px-2.5 py-1.5 rounded-lg font-black text-[11px] flex items-center gap-1.5 border-[0.5px] active-press touch-pan-y ${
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

            {/* MIDI BPM Slider */}
            <div dir="ltr" className="flex items-center gap-1.5 flex-1 min-w-[170px] max-w-xs">
              <Sliders className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
              <span className="text-[10px] font-mono font-bold text-[#FFF08A] shrink-0">
                BPM
              </span>
              <button
                type="button"
                {...getPressProps('solo_bpm_dn', () => autoSoloEngine.setBpm(engineState.bpm - 2))}
                className="w-6 h-6 rounded bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] flex items-center justify-center active-press touch-pan-y"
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
                {...getPressProps('solo_bpm_up', () => autoSoloEngine.setBpm(engineState.bpm + 2))}
                className="w-6 h-6 rounded bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] flex items-center justify-center active-press touch-pan-y"
              >
                <Plus className="w-3 h-3" />
              </button>
              <span className="w-9 text-center font-mono font-black text-xs text-[#FDE047]">
                {engineState.bpm}
              </span>
            </div>

            {/* MP3 Speed (0.75x - 1.25x) */}
            <div dir="ltr" className="flex items-center gap-1.5 bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/30 rounded-lg px-2 py-1">
              <span className="text-[10px] font-mono font-bold text-[#38BDF8]">MP3</span>
              <input
                type="range"
                min={0.75}
                max={1.25}
                step={0.05}
                value={mp3Speed}
                onChange={(e) => setMp3Speed(Number(e.target.value))}
                className="w-16 accent-[#38BDF8] h-1.5 cursor-pointer"
              />
              <span className="text-[10px] font-mono font-black text-[#FFF08A] w-9 text-center">
                {mp3Speed.toFixed(2)}x
              </span>
            </div>

            {/* Transpose (-12 / +12) */}
            <div dir="ltr" className="flex items-center gap-1">
              <span className="text-[10px] font-mono font-bold text-neutral-400">TRP</span>
              <button
                type="button"
                {...getPressProps('solo_trp_dn', () =>
                  autoSoloEngine.setTranspose(engineState.transpose - 1)
                )}
                className="w-7 h-7 rounded-lg bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-black text-xs flex items-center justify-center active-press touch-pan-y"
              >
                -1
              </button>
              <button
                type="button"
                {...getPressProps('solo_trp_reset', () => autoSoloEngine.setTranspose(0))}
                className={`min-w-[34px] h-7 px-1.5 rounded-lg font-mono font-black text-xs border-[0.5px] touch-pan-y ${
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
                {...getPressProps('solo_trp_up', () =>
                  autoSoloEngine.setTranspose(engineState.transpose + 1)
                )}
                className="w-7 h-7 rounded-lg bg-[#0C0C0C] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-black text-xs flex items-center justify-center active-press touch-pan-y"
              >
                +1
              </button>
            </div>

            {/* New Custom MIDI Solo */}
            <button
              type="button"
              {...getPressProps('solo_new_midi', openNewSoloModal)}
              className="px-2 py-1.5 rounded-lg bg-[#0A0A0A] hover:bg-[#141414] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] font-bold text-[10px] flex items-center gap-1 active-press touch-pan-y"
            >
              <Plus className="w-3 h-3" />
              <span>{isAr ? 'زر MIDI جديد' : 'New MIDI'}</span>
            </button>
          </div>

          {/* Live Progress Bar for MIDI or MP3 Playback */}
          {(engineState.isPlaying || isMp3Playing) && (
            <div className="w-full h-1.5 rounded-full bg-[#111111] overflow-hidden border-[0.5px] border-[#FACC15]/25">
              <div
                className="h-full bg-gradient-to-r from-[#FACC15] to-emerald-400 transition-all duration-75"
                style={{ width: `${isMp3Playing ? activeMp3Pct : activeLoopPct}%` }}
              />
            </div>
          )}

          {/* User MIDI Solos Grid (Empty cleanly when none recorded/imported) */}
          {solos.length > 0 && (
            <div className="space-y-1.5 touch-pan-y">
              <div className="text-[11px] font-black text-[#FFF08A] flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-[#FACC15]" />
                <span>{isAr ? 'صولوهاتك المسجلة / المستوردة (MIDI):' : 'Your Recorded / Imported MIDI Solos:'}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 touch-pan-y">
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
                        {...getPressProps(ptrKey, () => handleSoloPadTrigger(solo))}
                        className={`w-full min-h-[56px] rounded-xl px-2.5 py-2 flex flex-col items-center justify-center text-center active-press touch-pan-y ${
                          isActive ? palette.active : palette.idle
                        }`}
                      >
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

                      <button
                        type="button"
                        {...getPressProps(`solo_edit_${solo.id}`, () => openEditModal(solo), {
                          stopPropagation: true,
                        })}
                        title={isAr ? `تعديل ${solo.name}` : `Edit ${solo.name}`}
                        className="absolute top-1 end-1 p-1 rounded-md bg-[#000000]/80 border-[0.5px] border-[#FACC15]/50 text-[#FDE047] hover:border-[#FACC15] active-press touch-pan-y"
                      >
                        <Edit3 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Saved Trimmed MP3 Solos Grid */}
          {mp3Clips.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t-[0.5px] border-[#FACC15]/20 touch-pan-y">
              <div className="text-[11px] font-black text-[#38BDF8] flex items-center gap-1.5">
                <FileAudio className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>{isAr ? 'مقاطع سولو MP3 المحفوظة أوفلاين:' : 'Saved Trimmed MP3 Solos (Offline):'}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 touch-pan-y">
                {mp3Clips.map((clip) => {
                  const isPlayingThis = isMp3Playing && activeMp3Id === clip.id;
                  const palette = SOLO_COLOR_STYLES[clip.color || 'amber'];
                  const isConverting = convertingClipId === clip.id;

                  return (
                    <div
                      key={clip.id}
                      className="bg-[#070707] border-[0.5px] border-[#FACC15]/35 rounded-xl p-2 space-y-1.5 touch-pan-y"
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          {...getPressProps(`mp3_pad_${clip.id}`, () => {
                            void handlePlayMp3Clip(clip);
                          })}
                          className={`flex-1 min-h-[48px] rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 active-press touch-pan-y ${
                            isPlayingThis ? palette.active : palette.idle
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 text-start">
                            {isPlayingThis ? (
                              <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div
                                className={`font-black text-xs truncate ${
                                  isPlayingThis ? palette.textActive : palette.textIdle
                                }`}
                              >
                                {clip.name}
                              </div>
                              <div
                                className={`text-[9px] font-mono font-bold opacity-85 ${
                                  isPlayingThis ? palette.textActive : palette.textIdle
                                }`}
                              >
                                {formatClipSec(clip.startTime)} → {formatClipSec(clip.endTime)}
                              </div>
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          {...getPressProps(`mp3_trim_${clip.id}`, () =>
                            openEditMp3TrimModal(clip)
                          )}
                          title={isAr ? 'تعديل قص المقطع' : 'Edit Trim'}
                          className="p-2 rounded-lg bg-[#0D0D0D] border-[0.5px] border-[#FACC15]/45 text-[#FDE047] hover:border-[#FACC15] active-press touch-pan-y"
                        >
                          <Scissors className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={isConverting}
                          {...getPressProps(
                            `mp3_midi_${clip.id}`,
                            () => {
                              void handleConvertMp3ToMidi(clip);
                            },
                            { disabled: isConverting }
                          )}
                          title={isAr ? 'تحويل المقطع الصوتي إلى نوتات MIDI على الأورج' : 'Convert MP3 Clip to Hardware MIDI'}
                          className="px-2 py-2 rounded-lg bg-[#0D0D0D] border-[0.5px] border-[#38BDF8]/55 text-[#38BDF8] hover:border-[#38BDF8] font-bold text-[10px] flex items-center gap-1 active-press touch-pan-y disabled:opacity-45 shrink-0"
                        >
                          <Wand2 className="w-3 h-3" />
                          <span>{isConverting ? '...' : 'MIDI'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Clean Empty State when neither MIDI nor MP3 solos have been added yet */}
          {solos.length === 0 && mp3Clips.length === 0 && (
            <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/25 rounded-xl py-5 px-4 text-center space-y-1.5">
              <div className="text-xs sm:text-sm font-black text-[#FFF08A]">
                {isAr
                  ? 'قسم السولو فارغ وجاهز لعزفك الشخصي فقط'
                  : 'Solo Deck Clean & Ready for Your Own Playing'}
              </div>
              <p className="text-[11px] text-neutral-400">
                {isAr
                  ? 'سجّل سولو حياً من الأورج، أو استورد ملف .mid، أو اضغط "+ إضافة سولو MP3 من الهاتف" لقص أي مقطع صولو وحفظه أوفلاين.'
                  : 'Record live MIDI input, import a .mid file, or tap "+ Add MP3 Solo" to trim & save any audio solo clip offline.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* MP3 Solo Trimmer Modal */}
      {trimmerDraft && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/60 rounded-2xl p-4 sm:p-5 max-w-lg w-full max-h-[92vh] overflow-y-auto touch-pan-y space-y-3.5">
            <audio
              ref={trimPreviewAudioRef}
              src={trimmerDraft.previewUrl}
              muted={false}
              onTimeUpdate={() => {
                const el = trimPreviewAudioRef.current;
                if (!el || !trimmerDraft) return;
                if (el.currentTime >= trimmerDraft.endTime) {
                  el.pause();
                  el.currentTime = trimmerDraft.startTime;
                  setIsPreviewingTrim(false);
                }
              }}
              onEnded={() => setIsPreviewingTrim(false)}
              className="hidden"
            />

            <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#FACC15]/30">
              <h3 className="font-black text-[#FDE047] text-sm sm:text-base flex items-center gap-2">
                <Scissors className="w-4 h-4 text-[#FACC15]" />
                <span>{isAr ? 'قص وحفظ مقطع سولو MP3' : 'Trim & Save MP3 Solo Clip'}</span>
              </h3>
              <button
                type="button"
                onClick={closeTrimmerModal}
                className="text-neutral-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'اسم السولو:' : 'Solo Clip Name:'}
                </label>
                <input
                  type="text"
                  value={trimmerDraft.name}
                  onChange={(e) => setTrimmerDraft({ ...trimmerDraft, name: e.target.value })}
                  className="w-full bg-[#000000] border-[0.5px] border-[#FACC15]/45 rounded-lg px-3 py-2 text-white font-bold focus:outline-none focus:border-[#FACC15]"
                />
              </div>

              {/* Start Time Picker */}
              <div className="bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/30 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-neutral-200">
                    {isAr ? 'بداية السولو (Start Time):' : 'Start Time:'}
                  </span>
                  <span dir="ltr" className="font-mono font-black text-emerald-400">
                    {formatClipSec(trimmerDraft.startTime)}
                  </span>
                </div>
                <div dir="ltr" className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        startTime: Math.max(0, Number((trimmerDraft.startTime - 0.2).toFixed(2))),
                      })
                    }
                    className="px-2 py-1 rounded bg-[#000000] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] font-mono font-bold"
                  >
                    -0.2s
                  </button>
                  <input
                    dir="ltr"
                    type="range"
                    min={0}
                    max={Math.max(0.2, trimmerDraft.endTime - 0.2)}
                    step={0.1}
                    value={trimmerDraft.startTime}
                    onChange={(e) =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        startTime: Math.min(trimmerDraft.endTime - 0.2, Number(e.target.value)),
                      })
                    }
                    className="flex-1 accent-emerald-400 h-1.5 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        startTime: Math.min(
                          trimmerDraft.endTime - 0.2,
                          Number((trimmerDraft.startTime + 0.2).toFixed(2))
                        ),
                      })
                    }
                    className="px-2 py-1 rounded bg-[#000000] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] font-mono font-bold"
                  >
                    +0.2s
                  </button>
                </div>
              </div>

              {/* End Time Picker */}
              <div className="bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/30 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-neutral-200">
                    {isAr ? 'نهاية السولو (End Time):' : 'End Time:'}
                  </span>
                  <span dir="ltr" className="font-mono font-black text-[#FACC15]">
                    {formatClipSec(trimmerDraft.endTime)} / {formatClipSec(trimmerDraft.duration)}
                  </span>
                </div>
                <div dir="ltr" className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        endTime: Math.max(
                          trimmerDraft.startTime + 0.2,
                          Number((trimmerDraft.endTime - 0.2).toFixed(2))
                        ),
                      })
                    }
                    className="px-2 py-1 rounded bg-[#000000] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] font-mono font-bold"
                  >
                    -0.2s
                  </button>
                  <input
                    dir="ltr"
                    type="range"
                    min={trimmerDraft.startTime + 0.2}
                    max={trimmerDraft.duration}
                    step={0.1}
                    value={trimmerDraft.endTime}
                    onChange={(e) =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        endTime: Math.max(trimmerDraft.startTime + 0.2, Number(e.target.value)),
                      })
                    }
                    className="flex-1 accent-[#FACC15] h-1.5 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTrimmerDraft({
                        ...trimmerDraft,
                        endTime: Math.min(
                          trimmerDraft.duration,
                          Number((trimmerDraft.endTime + 0.2).toFixed(2))
                        ),
                      })
                    }
                    className="px-2 py-1 rounded bg-[#000000] border-[0.5px] border-[#FACC15]/40 text-[#FDE047] font-mono font-bold"
                  >
                    +0.2s
                  </button>
                </div>
              </div>

              {/* Speed & Button Color */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/30 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-neutral-300">
                      {isAr ? 'السرعة الافتراضية:' : 'Clip Speed:'}
                    </span>
                    <span className="font-mono font-black text-[#FFF08A]">
                      {trimmerDraft.speed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    dir="ltr"
                    type="range"
                    min={0.75}
                    max={1.25}
                    step={0.05}
                    value={trimmerDraft.speed}
                    onChange={(e) =>
                      setTrimmerDraft({ ...trimmerDraft, speed: Number(e.target.value) })
                    }
                    className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1.5">
                    {isAr ? 'لون الزر:' : 'Button Color:'}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(SOLO_COLOR_STYLES) as PadIndividualColorId[]).map((cId) => {
                      const style = SOLO_COLOR_STYLES[cId];
                      const picked = trimmerDraft.color === cId;
                      return (
                        <button
                          key={cId}
                          type="button"
                          onClick={() => setTrimmerDraft({ ...trimmerDraft, color: cId })}
                          className={`w-6 h-6 rounded-full border ${style.swatch} ${
                            picked ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t-[0.5px] border-[#FACC15]/30">
              {trimmerDraft.isExisting && trimmerDraft.id ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteMp3Clip(trimmerDraft.id!)}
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
                  onClick={() => void handleToggleTrimPreview()}
                  className="px-3 py-2 rounded-xl bg-[#0A0A0A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-bold text-xs flex items-center gap-1"
                >
                  {isPreviewingTrim ? (
                    <Square className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>
                    {isPreviewingTrim
                      ? isAr
                        ? 'إيقاف المعاينة'
                        : 'Stop Preview'
                      : isAr
                      ? 'معاينة المقطع'
                      : 'Preview Trim'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveTrimmedMp3()}
                  className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#000000] font-black text-xs flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حفظ أوفلاين' : 'Save Offline'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit / Create MIDI Solo Modal */}
      {editingSolo && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/60 rounded-2xl p-4 sm:p-5 max-w-lg w-full max-h-[92vh] overflow-y-auto touch-pan-y space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#FACC15]/30">
              <h3 className="font-black text-[#FDE047] text-sm sm:text-base flex items-center gap-2">
                <Music className="w-4 h-4 text-[#FACC15]" />
                <span>
                  {isNewSoloModal
                    ? isAr
                      ? 'إضافة سولو MIDI جديد'
                      : 'Add Custom MIDI Solo'
                    : isAr
                    ? 'تعديل السولو'
                    : 'Edit MIDI Solo'}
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
                        Ch {ch} {ch === 6 ? (isAr ? '(افتراضي Global)' : '(Default Global)') : ch === 16 ? '(Arranger)' : ''}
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
                    ? 'تنبيه: القناة 16 مخصصة لإيقاعات الأورج — يُنصح باستخدام القناة 6 (Global) لعزف السولو بنفس الطبقة والتشريق.'
                    : 'Note: Ch 16 is typically Arranger/Style control. Ch 6 (Global) is recommended for exact pitch & scale lock.'}
                </div>
              )}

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
                        channel: editingSolo.channel || selectedSoloChannel || 6,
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
