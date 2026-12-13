import React, { useState, useEffect, useRef } from 'react';
import {
  CustomPadButton,
  NoteName,
  NoteTuning,
  MidiChannelSettings,
  ScalePresetMemory,
  PadIndividualColorId,
} from '../types';
import {
  NOTE_NAMES,
  NOTE_ARABIC_NAMES,
  SOUND_BANK_CATALOG_META,
  getSoundBankDisplayName,
  buildAll16x40SoundBankDefaults,
} from '../data/korgPresets';
import { midiEngine, CapturedMidiEvent } from '../services/midiEngine';
import { QUICK_ORIENTAL_WESTERN_TAGS } from '../data/midiInstrumentDb';
import { audioEngine } from '../services/audioEngine';
import { isSoundIndexUnlocked, canUseProFeature } from '../services/licenseService';
import {
  UiCustomizationSettings,
  DEFAULT_UI_SETTINGS,
  UI_THEME_PRESETS,
  getButtonSizeClasses,
  getButtonFontClasses,
} from '../data/uiThemes';
import { Edit3, Check, X, Play, Square, Music, Radio, Save, Sparkles, RotateCcw, Send, Lock, Palette, ChevronLeft, ChevronRight, Plus, Trash2, Crosshair, Tag } from 'lucide-react';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  YamahaModelId,
  getYamahaModelSpec,
  sendYamahaScaleTuning,
  sendYamahaStyleControl,
  sendYamahaStyleSelect,
  sendYamahaStyleStartStop,
} from '../services/yamahaMidi';
import {
  loadSavedSmartModelId,
  resolveUnifiedSoundRouting,
  sendSmartScaleTuning,
  SmartModelId,
} from '../services/protocolRouter';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { rebuildSmartVoiceIndex } from '../services/smartVoiceIndex';
import { ScaleFineTuneControl } from './ScaleFineTuneControl';
import { useQuarterKeyGesture } from '../utils/useQuarterKeyGesture';
import {
  applyNoteCentsUpdate,
  clampScaleCents,
  formatCentsBadge,
  getEffectiveNoteCents,
  isNoteDetuned,
} from '../utils/scaleTuning';
import { StagePhotoAlbumBox } from './StagePhotoAlbumBox';
import { StageImageCropModal } from './StageImageCropModal';
import {
  StageAlbumImage,
  loadStageAlbumImages,
  saveStageAlbumImages,
} from '../utils/stageAlbumStorage';

interface KorgStageViewProps {
  tunings: Record<NoteName, NoteTuning>;
  setTunings: React.Dispatch<React.SetStateAction<Record<NoteName, NoteTuning>>>;
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  lang: 'ar' | 'en';
  uiSettings?: UiCustomizationSettings;
  keyboardMode?: KeyboardEngineMode;
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
  smartModelId?: SmartModelId;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onOpenAiAssistant?: () => void;
  onOpenVoiceCopilot?: () => void;
}

const DEFAULT_LEFT_STYLES: CustomPadButton[] = [
  { id: 'sty_0', slotIndex: 0, page: 1, type: 'style', name: 'saidi 1', msb: 0, lsb: 1, pc: 11, color: 'purple' },
  { id: 'sty_1', slotIndex: 1, page: 1, type: 'style', name: 'wehda 1', msb: 0, lsb: 1, pc: 14, color: 'purple' },
  { id: 'sty_2', slotIndex: 2, page: 1, type: 'style', name: 'RUMBA', msb: 0, lsb: 3, pc: 31, color: 'orange' },
  { id: 'sty_3', slotIndex: 3, page: 1, type: 'style', name: 'BALADI', msb: 0, lsb: 1, pc: 15, color: 'red' },
  { id: 'sty_4', slotIndex: 4, page: 1, type: 'style', name: 'laff 1', msb: 0, lsb: 1, pc: 12, color: 'cyan' },
  { id: 'sty_5', slotIndex: 5, page: 1, type: 'style', name: 'DABKE', msb: 0, lsb: 2, pc: 20, color: 'blue' },
  { id: 'sty_6', slotIndex: 6, page: 1, type: 'style', name: 'laff 2', msb: 0, lsb: 1, pc: 13, color: 'emerald' },
  { id: 'sty_7', slotIndex: 7, page: 1, type: 'style', name: 'HAJAA', msb: 0, lsb: 2, pc: 22, color: 'blue' },
];

const DEFAULT_RIGHT_SOUNDS: CustomPadButton[] = [
  { id: 'snd_0', slotIndex: 0, page: 1, type: 'sound', name: 'STRING 1', msb: 1, lsb: 0, pc: 0, bankNumber: 0, performanceNumber: 1, color: 'purple', channel: 'ch16' },
  { id: 'snd_1', slotIndex: 1, page: 1, type: 'sound', name: 'STRING 2', msb: 1, lsb: 0, pc: 1, bankNumber: 0, performanceNumber: 2, color: 'purple', channel: 'ch16' },
  { id: 'snd_2', slotIndex: 2, page: 1, type: 'sound', name: 'STRING 3', msb: 1, lsb: 0, pc: 2, bankNumber: 0, performanceNumber: 3, color: 'red', channel: 'ch16' },
  { id: 'snd_3', slotIndex: 3, page: 1, type: 'sound', name: 'STRING 4', msb: 1, lsb: 0, pc: 3, bankNumber: 0, performanceNumber: 4, color: 'blue', channel: 'ch16' },
  { id: 'snd_4', slotIndex: 4, page: 1, type: 'sound', name: 'NAY 1', msb: 1, lsb: 0, pc: 4, bankNumber: 0, performanceNumber: 5, color: 'emerald', channel: 'ch16' },
  { id: 'snd_5', slotIndex: 5, page: 1, type: 'sound', name: 'TRITON LEAD', msb: 1, lsb: 0, pc: 5, bankNumber: 0, performanceNumber: 6, color: 'pink', channel: 'ch16' },
  { id: 'snd_6', slotIndex: 6, page: 1, type: 'sound', name: 'OUD 1', msb: 1, lsb: 0, pc: 6, bankNumber: 0, performanceNumber: 7, color: 'purple', channel: 'ch16' },
  { id: 'snd_7', slotIndex: 7, page: 1, type: 'sound', name: 'kamala', msb: 1, lsb: 0, pc: 7, bankNumber: 0, performanceNumber: 8, color: 'orange', channel: 'ch16' },
];

const TOTAL_STAGE_BANKS = 16;
const TOTAL_STYLE_BANKS = 8;
const PADS_PER_BANK = 8;
const SOUNDS_PER_BANK = 40;
const SOUND_BANK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const STYLE_BANK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];
const BANK_COLORS_STORAGE_KEY = 'korg_stage_bank_colors_v1';
const STYLE_BANK_COLORS_STORAGE_KEY = 'korg_stage_style_bank_colors_v1';
const SCALE_PRESETS_STORAGE_KEY = 'korg_stage_scale_presets_v1';
const STAGE_VIEW_MODE_STORAGE_KEY = 'korg_stage_view_mode_v1';
const CENTER_DISPLAY_MODE_STORAGE_KEY = 'korg_stage_center_display_mode_v1';
const STAGE_ALBUM_INDEX_STORAGE_KEY = 'korg_stage_album_index_v1';
const ALBUM_TRANSPARENT_SCALE_STORAGE_KEY = 'korg_stage_album_transparent_scale_v1';
const ALBUM_SCALE_OPACITY_STORAGE_KEY = 'korg_stage_album_scale_opacity_v1';

type StageViewMode = 'all' | 'sounds_scale' | 'styles_scale';

const DEFAULT_SCALE_PRESETS: ScalePresetMemory[] = [
  { id: 1, slotCode: 'M1', name: 'بياتي ري', quarterNotes: ['E', 'B'] },
  { id: 2, slotCode: 'M2', name: 'راست دو', quarterNotes: ['E', 'B'] },
  { id: 3, slotCode: 'M3', name: 'صبا ري', quarterNotes: ['E'] },
  { id: 4, slotCode: 'M4', name: 'سيكاه مي', quarterNotes: ['E', 'B'] },
];

type BankColorId = PadIndividualColorId;

interface BankColorTheme {
  id: BankColorId;
  labelAr: string;
  labelEn: string;
  swatchClass: string;
  dotClass: string;
  tabActive: string;
  tabInactive: string;
  padIdle: string;
  padActive: string;
  padTextIdle: string;
  padTextActive: string;
}

const BANK_COLOR_PALETTE: Record<BankColorId, BankColorTheme> = {
  gold: {
    id: 'gold',
    labelAr: 'ذهبي فاتح',
    labelEn: 'Light Gold',
    swatchClass: 'bg-[#F5D061] shadow-[0_0_8px_rgba(245,208,97,0.45)]',
    dotClass: 'bg-[#F5D061]',
    tabActive: 'pad-fill-gold-active text-[#000000] ring-1 ring-[#F5D061]/80 shadow-[0_0_12px_rgba(245,208,97,0.55)]',
    tabInactive: 'bg-[#121622] text-[#F5D061] hover:bg-[#191E2D] shadow-[inset_0_1px_0_rgba(245,208,97,0.16)]',
    padIdle: 'pad-fill-gold shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.45)]',
    padActive: 'pad-fill-gold-active ring-1 ring-[#F5D061]/90 shadow-[0_0_18px_rgba(245,208,97,0.65)]',
    padTextIdle: 'text-[#000000] font-bold',
    padTextActive: 'text-[#000000] font-extrabold',
  },
  cyan: {
    id: 'cyan',
    labelAr: 'سماوي',
    labelEn: 'Cyan',
    swatchClass: 'bg-[#0EA5E9] shadow-[0_0_8px_rgba(56,189,248,0.45)]',
    dotClass: 'bg-[#38BDF8]',
    tabActive: 'pad-fill-cyan-active text-[#FFFFFF] shadow-[0_0_12px_rgba(56,189,248,0.72)]',
    tabInactive: 'bg-[#0E1726] text-[#38BDF8] hover:bg-sky-500/20 shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]',
    padIdle: 'pad-fill-cyan shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(186,230,253,0.35)]',
    padActive: 'pad-fill-cyan-active ring-1 ring-[#38BDF8]/90 shadow-[0_0_18px_rgba(56,189,248,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  emerald: {
    id: 'emerald',
    labelAr: 'أخضر زمردي',
    labelEn: 'Emerald',
    swatchClass: 'bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.45)]',
    dotClass: 'bg-[#10B981]',
    tabActive: 'pad-fill-emerald-active text-[#FFFFFF] shadow-[0_0_12px_rgba(16,185,129,0.72)]',
    tabInactive: 'bg-[#0D1A18] text-[#34D399] hover:bg-emerald-500/20 shadow-[inset_0_1px_0_rgba(52,211,153,0.16)]',
    padIdle: 'pad-fill-emerald shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.35)]',
    padActive: 'pad-fill-emerald-active ring-1 ring-[#34D399]/90 shadow-[0_0_18px_rgba(16,185,129,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  crimson: {
    id: 'crimson',
    labelAr: 'أحمر',
    labelEn: 'Crimson',
    swatchClass: 'bg-[#DC2626] shadow-[0_0_8px_rgba(239,68,68,0.45)]',
    dotClass: 'bg-[#EF4444]',
    tabActive: 'pad-fill-crimson-active text-[#FFFFFF] shadow-[0_0_12px_rgba(239,68,68,0.72)]',
    tabInactive: 'bg-[#1C1016] text-[#FB7185] hover:bg-rose-500/20 shadow-[inset_0_1px_0_rgba(251,113,133,0.16)]',
    padIdle: 'pad-fill-crimson shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,202,202,0.35)]',
    padActive: 'pad-fill-crimson-active ring-1 ring-[#FB7185]/90 shadow-[0_0_18px_rgba(244,63,94,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  purple: {
    id: 'purple',
    labelAr: 'بنفسجي',
    labelEn: 'Purple',
    swatchClass: 'bg-[#9333EA] shadow-[0_0_8px_rgba(168,85,247,0.45)]',
    dotClass: 'bg-[#A855F7]',
    tabActive: 'pad-fill-purple-active text-[#FFFFFF] shadow-[0_0_12px_rgba(168,85,247,0.72)]',
    tabInactive: 'bg-[#171126] text-[#C084FC] hover:bg-purple-500/20 shadow-[inset_0_1px_0_rgba(192,132,252,0.16)]',
    padIdle: 'pad-fill-purple shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(233,213,255,0.35)]',
    padActive: 'pad-fill-purple-active ring-1 ring-[#C084FC]/90 shadow-[0_0_18px_rgba(168,85,247,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  amber: {
    id: 'amber',
    labelAr: 'أزرق ملكي',
    labelEn: 'Royal Blue',
    swatchClass: 'bg-[#2563EB] shadow-[0_0_8px_rgba(59,130,246,0.45)]',
    dotClass: 'bg-[#3B82F6]',
    tabActive: 'pad-fill-amber-active text-[#FFFFFF] shadow-[0_0_12px_rgba(59,130,246,0.72)]',
    tabInactive: 'bg-[#0F172A] text-[#60A5FA] hover:bg-blue-500/20 shadow-[inset_0_1px_0_rgba(96,165,250,0.16)]',
    padIdle: 'pad-fill-amber shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(191,219,254,0.35)]',
    padActive: 'pad-fill-amber-active ring-1 ring-[#60A5FA]/90 shadow-[0_0_18px_rgba(59,130,246,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  silver: {
    id: 'silver',
    labelAr: 'فضي فاتح',
    labelEn: 'Silver',
    swatchClass: 'bg-[#E2E8F0] shadow-[0_0_8px_rgba(226,232,240,0.5)]',
    dotClass: 'bg-[#E2E8F0]',
    tabActive: 'pad-fill-silver-active text-[#000000] shadow-[0_0_12px_rgba(226,232,240,0.68)]',
    tabInactive: 'bg-[#161B26] text-slate-200 hover:bg-slate-400/20 shadow-[inset_0_1px_0_rgba(226,232,240,0.16)]',
    padIdle: 'pad-fill-silver shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.65)]',
    padActive: 'pad-fill-silver-active ring-1 ring-white/90 shadow-[0_0_18px_rgba(226,232,240,0.68)]',
    padTextIdle: 'text-[#000000] font-bold',
    padTextActive: 'text-[#000000] font-extrabold',
  },
  magenta: {
    id: 'magenta',
    labelAr: 'وردي',
    labelEn: 'Magenta',
    swatchClass: 'bg-[#DB2777] shadow-[0_0_8px_rgba(236,72,153,0.45)]',
    dotClass: 'bg-[#EC4899]',
    tabActive: 'pad-fill-magenta-active text-[#FFFFFF] shadow-[0_0_12px_rgba(236,72,153,0.72)]',
    tabInactive: 'bg-[#1F101E] text-[#F472B6] hover:bg-pink-500/20 shadow-[inset_0_1px_0_rgba(244,114,182,0.16)]',
    padIdle: 'pad-fill-magenta shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,207,232,0.35)]',
    padActive: 'pad-fill-magenta-active ring-1 ring-[#F472B6]/90 shadow-[0_0_18px_rgba(236,72,153,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
};

const BANK_COLOR_OPTIONS = Object.values(BANK_COLOR_PALETTE);

const getActiveMaqamLabel = (activeNotes: NoteName[], isAr: boolean): string => {
  if (activeNotes.length === 0) {
    return isAr ? 'التشريق · طبيعي' : 'Tashreeq · Natural';
  }
  const key = [...activeNotes].sort().join(',');
  const maqamMap: Record<string, { ar: string; en: string }> = {
    'B,E': { ar: 'بياتي / راست', en: 'Bayati / Rast' },
    'E': { ar: 'سيكاه / صبا', en: 'Sikah / Saba' },
    'A,E': { ar: 'بياتي لا', en: 'Bayati La' },
    'C#,F#': { ar: 'صبا / حجاز', en: 'Saba / Hijaz' },
    'A,D': { ar: 'نوى / كرد', en: 'Nawa / Kurd' },
    'B,F#': { ar: 'عراق', en: 'Iraq' },
    'B': { ar: 'سيكاه سي', en: 'Sikah B' },
  };
  const match = maqamMap[key];
  if (match) {
    return isAr ? `التشريق · ${match.ar}` : `Tashreeq · ${match.en}`;
  }
  const customList = isAr
    ? activeNotes.map((n) => NOTE_ARABIC_NAMES[n]?.ar || n).join('+')
    : activeNotes.join('+');
  return isAr ? `التشريق · ${customList}` : `Tashreeq · ${customList}`;
};

const STAGE_PAD_COLORS: CustomPadButton['color'][] = [
  'purple', 'blue', 'cyan', 'emerald', 'orange', 'red', 'pink', 'amber', 'green',
];

const buildExtraStyleBankDefaults = (): CustomPadButton[] => {
  const bankConfigs: Array<{ page: number; lsb: number; prefix: string; names?: string[] }> = [
    { page: 2, lsb: 27, prefix: 'U1', names: ['RAY RAY', 'STAIFI 1', 'MEZOUED', 'FEZZANI', 'ALLAOUY', 'REGGADA', 'MAQSOUM', 'CHAOUI 2'] },
    { page: 3, lsb: 26, prefix: 'U2', names: ['MAGHREB', 'SAMAI', 'GNAWA', 'CHAABI', 'ZENDALI', 'TARAB', 'WALTZ OR', 'SIRTO'] },
    { page: 4, lsb: 29, prefix: 'U3', names: ['BALADI 2', 'wehda k', 'raiii 1', 'chawii', 'KHALIJI', 'MALOUF', 'SLOW 6/8', 'DABKE U3'] },
    { page: 5, lsb: 15, prefix: 'FAV1' },
    { page: 6, lsb: 16, prefix: 'FAV2' },
    { page: 7, lsb: 17, prefix: 'FAV3' },
    { page: 8, lsb: 18, prefix: 'FAV4' },
  ];
  const out: CustomPadButton[] = [];
  bankConfigs.forEach((cfg) => {
    for (let i = 0; i < PADS_PER_BANK; i++) {
      out.push({
        id: `sty_b${cfg.page}_${i}`,
        slotIndex: i,
        page: cfg.page,
        type: 'style',
        name: cfg.names ? cfg.names[i] : `${cfg.prefix} STY ${i + 1}`,
        msb: 0,
        lsb: cfg.lsb,
        pc: i,
        color: STAGE_PAD_COLORS[(i + cfg.page) % STAGE_PAD_COLORS.length],
        messageType: 'bank_pc',
      });
    }
  });
  return out;
};

const EXTRA_DEFAULT_STYLES: CustomPadButton[] = buildExtraStyleBankDefaults();
const ALL_16X40_DEFAULT_SOUNDS: CustomPadButton[] = buildAll16x40SoundBankDefaults();

const COLOR_CLASSES: Record<string, {
  bg: string;
  border: string;
  text: string;
  glow: string;
  accentBar: string;
  activeBg: string;
  activeBorder: string;
  activeGlow: string;
}> = {
  purple: {
    bg: 'pad-fill-purple',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(233,213,255,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-purple-500',
    activeBg: 'pad-fill-purple-active',
    activeBorder: 'ring-1 ring-[#C084FC]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(168,85,247,0.65)]',
  },
  blue: {
    bg: 'pad-fill-amber',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(191,219,254,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-blue-500',
    activeBg: 'pad-fill-amber-active',
    activeBorder: 'ring-1 ring-[#60A5FA]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(59,130,246,0.65)]',
  },
  cyan: {
    bg: 'pad-fill-cyan',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(186,230,253,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-cyan-400',
    activeBg: 'pad-fill-cyan-active',
    activeBorder: 'ring-1 ring-[#38BDF8]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(6,182,212,0.65)]',
  },
  emerald: {
    bg: 'pad-fill-emerald',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-emerald-400',
    activeBg: 'pad-fill-emerald-active',
    activeBorder: 'ring-1 ring-[#34D399]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(16,185,129,0.65)]',
  },
  green: {
    bg: 'pad-fill-emerald',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-green-400',
    activeBg: 'pad-fill-emerald-active',
    activeBorder: 'ring-1 ring-[#34D399]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(34,197,94,0.65)]',
  },
  red: {
    bg: 'pad-fill-crimson',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,202,202,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-rose-500',
    activeBg: 'pad-fill-crimson-active',
    activeBorder: 'ring-1 ring-[#FB7185]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(244,63,94,0.65)]',
  },
  orange: {
    bg: 'pad-fill-orange',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,215,170,0.35)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-orange-500',
    activeBg: 'pad-fill-orange-active',
    activeBorder: 'ring-1 ring-[#FB923C]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(249,115,22,0.65)]',
  },
  pink: {
    bg: 'pad-fill-magenta',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,207,232,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-pink-500',
    activeBg: 'pad-fill-magenta-active',
    activeBorder: 'ring-1 ring-[#F472B6]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(236,72,153,0.65)]',
  },
  amber: {
    bg: 'pad-fill-gold',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.45)]',
    text: 'text-[#000000] font-bold',
    glow: 'shadow-black/40',
    accentBar: 'bg-amber-400',
    activeBg: 'pad-fill-gold-active',
    activeBorder: 'ring-1 ring-[#FBBF24]/85',
    activeGlow: 'shadow-[0_0_16px_rgba(245,158,11,0.7)]',
  },
};

export const KorgStageView: React.FC<KorgStageViewProps> = ({
  tunings,
  setTunings,
  isPro,
  onRequirePro,
  lang,
  uiSettings = DEFAULT_UI_SETTINGS,
  keyboardMode = 'pa_series',
  activeBrand = 'korg',
  yamahaModel = 'psr_a5000',
  smartModelId,
  isFullscreen = false,
  onToggleFullscreen,
}) => {
  const isAr = lang === 'ar';
  const theme = UI_THEME_PRESETS[uiSettings.theme] || UI_THEME_PRESETS.gold;
  const soundTheme = UI_THEME_PRESETS[uiSettings.soundColor] || theme;
  const styleTheme = UI_THEME_PRESETS[uiSettings.styleColor] || theme;
  const landscapeBtnSize = getButtonSizeClasses(uiSettings.buttonSize, false);
  const portraitBtnSize = getButtonSizeClasses(uiSettings.buttonSize, true);
  const btnFonts = getButtonFontClasses(uiSettings.fontSize);

  const [bankColors, setBankColors] = useState<Record<number, BankColorId>>(() => {
    try {
      const raw = localStorage.getItem(BANK_COLORS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        const clean: Record<number, BankColorId> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const bankIdx = Number(k);
          if (Number.isFinite(bankIdx) && bankIdx >= 1 && bankIdx <= TOTAL_STAGE_BANKS && v in BANK_COLOR_PALETTE) {
            clean[bankIdx] = v as BankColorId;
          }
        }
        return clean;
      }
    } catch {}
    return {};
  });
  const [isBankColorPickerOpen, setIsBankColorPickerOpen] = useState<boolean>(false);

  const [styleBankColors, setStyleBankColors] = useState<Record<number, BankColorId>>(() => {
    try {
      const raw = localStorage.getItem(STYLE_BANK_COLORS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        const clean: Record<number, BankColorId> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const bankIdx = Number(k);
          if (Number.isFinite(bankIdx) && bankIdx >= 1 && bankIdx <= TOTAL_STYLE_BANKS && v in BANK_COLOR_PALETTE) {
            clean[bankIdx] = v as BankColorId;
          }
        }
        return clean;
      }
    } catch {}
    return {};
  });
  const [isStyleBankColorPickerOpen, setIsStyleBankColorPickerOpen] = useState<boolean>(false);

  const setCustomBankColor = (bankPage: number, colorId: BankColorId | null) => {
    setBankColors((prev) => {
      const next = { ...prev };
      if (colorId === null) {
        delete next[bankPage];
      } else {
        next[bankPage] = colorId;
      }
      try {
        localStorage.setItem(BANK_COLORS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const setCustomStyleBankColor = (bankPage: number, colorId: BankColorId | null) => {
    setStyleBankColors((prev) => {
      const next = { ...prev };
      if (colorId === null) {
        delete next[bankPage];
      } else {
        next[bankPage] = colorId;
      }
      try {
        localStorage.setItem(STYLE_BANK_COLORS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const getPadButtonClasses = (pad: CustomPadButton, isActive: boolean) => {
    if (pad.individualColor && BANK_COLOR_PALETTE[pad.individualColor]) {
      const pt = BANK_COLOR_PALETTE[pad.individualColor];
      return isActive ? `${pt.padActive} ${pt.padTextActive}` : `${pt.padIdle} ${pt.padTextIdle}`;
    }
    const bankColorMap = pad.type === 'style' ? styleBankColors : bankColors;
    const bankColorId = bankColorMap[pad.page ?? 1];
    if (bankColorId && BANK_COLOR_PALETTE[bankColorId]) {
      const bt = BANK_COLOR_PALETTE[bankColorId];
      return isActive ? `${bt.padActive} ${bt.padTextActive}` : `${bt.padIdle} ${bt.padTextIdle}`;
    }
    if (uiSettings.useIndividualPadColors) {
      const c = COLOR_CLASSES[pad.color] || COLOR_CLASSES.purple;
      return isActive
        ? `${c.activeBg} ${c.activeBorder} ${c.activeGlow} ${c.text}`
        : `${c.bg} ${c.border} ${c.text}`;
    }
    const sectionTheme = pad.type === 'sound' ? soundTheme : styleTheme;
    return isActive
      ? `${sectionTheme.buttonActive} ${sectionTheme.buttonTextActive}`
      : `${sectionTheme.buttonIdle} ${sectionTheme.buttonTextIdle}`;
  };

  const getPadTextColor = (pad: CustomPadButton, isActive: boolean) => {
    if (pad.individualColor && BANK_COLOR_PALETTE[pad.individualColor]) {
      const pt = BANK_COLOR_PALETTE[pad.individualColor];
      return isActive ? pt.padTextActive : pt.padTextIdle;
    }
    const bankColorMap = pad.type === 'style' ? styleBankColors : bankColors;
    const bankColorId = bankColorMap[pad.page ?? 1];
    if (bankColorId && BANK_COLOR_PALETTE[bankColorId]) {
      const bt = BANK_COLOR_PALETTE[bankColorId];
      return isActive ? bt.padTextActive : bt.padTextIdle;
    }
    if (uiSettings.useIndividualPadColors) {
      return (COLOR_CLASSES[pad.color] || COLOR_CLASSES.purple).text;
    }
    const sectionTheme = pad.type === 'sound' ? soundTheme : styleTheme;
    return isActive ? sectionTheme.buttonTextActive : sectionTheme.buttonTextIdle;
  };

  const [scalePresets, setScalePresets] = useState<ScalePresetMemory[]>(() => {
    try {
      const raw = localStorage.getItem(SCALE_PRESETS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ScalePresetMemory>[];
        if (Array.isArray(parsed) && parsed.length === 4) {
          return DEFAULT_SCALE_PRESETS.map((def, idx) => {
            const p = parsed[idx] || {};
            const validNotes = Array.isArray(p.quarterNotes)
              ? p.quarterNotes.filter((n): n is NoteName => NOTE_NAMES.includes(n as NoteName))
              : def.quarterNotes;
            const cleanOverrides: Partial<Record<NoteName, number>> = {};
            if (p.centsOverrides && typeof p.centsOverrides === 'object') {
              NOTE_NAMES.forEach((n) => {
                const v = Number((p.centsOverrides as Record<string, unknown>)[n]);
                if (Number.isFinite(v) && v !== 0 && v !== -50) {
                  cleanOverrides[n] = Math.max(-99, Math.min(99, Math.round(v)));
                }
              });
            }
            return {
              id: def.id,
              slotCode: def.slotCode,
              name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : def.name,
              quarterNotes: validNotes,
              ...(Object.keys(cleanOverrides).length > 0 ? { centsOverrides: cleanOverrides } : {}),
            };
          });
        }
      }
    } catch {}
    return DEFAULT_SCALE_PRESETS;
  });
  const [activeScalePresetId, setActiveScalePresetId] = useState<number | null>(null);
  const [fineTuneNote, setFineTuneNote] = useState<NoteName | null>(null);
  const [centerDisplayMode, setCenterDisplayMode] = useState<'scale' | 'album'>(() => {
    try {
      const s = localStorage.getItem(CENTER_DISPLAY_MODE_STORAGE_KEY);
      if (s === 'album' || s === 'scale') return s;
    } catch {}
    return 'scale';
  });
  const [albumImages, setAlbumImages] = useState<StageAlbumImage[]>([]);
  const [albumIndex, setAlbumIndex] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(STAGE_ALBUM_INDEX_STORAGE_KEY));
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    } catch {}
    return 0;
  });
  const [transparentScaleOnAlbum, setTransparentScaleOnAlbum] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ALBUM_TRANSPARENT_SCALE_STORAGE_KEY) === 'true';
    } catch {}
    return false;
  });
  const [albumScaleOpacity, setAlbumScaleOpacity] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(ALBUM_SCALE_OPACITY_STORAGE_KEY));
      if (Number.isFinite(n) && n >= 15 && n <= 90) return Math.round(n);
    } catch {}
    return 45;
  });
  const albumFileInputRef = useRef<HTMLInputElement | null>(null);
  const landscapeAlbumSlotRef = useRef<HTMLDivElement | null>(null);
  const portraitAlbumSlotRef = useRef<HTMLDivElement | null>(null);
  const [cropQueue, setCropQueue] = useState<File[]>([]);
  const [cropQueueTotal, setCropQueueTotal] = useState<number>(0);
  const [cropAspectRatio, setCropAspectRatio] = useState<number>(2.65);
  const [editingScalePreset, setEditingScalePreset] = useState<
    (ScalePresetMemory & { previousPreset: ScalePresetMemory }) | null
  >(null);

  const saveScalePresets = (next: ScalePresetMemory[]) => {
    setScalePresets(next);
    try {
      localStorage.setItem(SCALE_PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  // Stage Quick View Mode: All-in-One | Sounds + Scale | Styles + Scale
  const [stageViewMode, setStageViewMode] = useState<StageViewMode>(() => {
    try {
      const s = localStorage.getItem(STAGE_VIEW_MODE_STORAGE_KEY);
      if (s === 'all' || s === 'sounds_scale' || s === 'styles_scale') return s;
    } catch {}
    return 'all';
  });

  // Active Sound Bank (B1..B16) & Style Bank (B1..B8)
  const [activeSoundBank, setActiveSoundBank] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_stage_active_sound_bank'));
      if (Number.isFinite(n) && n >= 1 && n <= TOTAL_STAGE_BANKS) return Math.round(n);
    } catch {}
    return 1;
  });
  const [activeStyleBank, setActiveStyleBank] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_stage_active_style_bank'));
      if (Number.isFinite(n) && n >= 1 && n <= TOTAL_STYLE_BANKS) return Math.round(n);
    } catch {}
    return 1;
  });

  // Scroll containers & bank jump refs
  const soundScrollRef = useRef<HTMLDivElement | null>(null);
  const styleScrollRef = useRef<HTMLDivElement | null>(null);
  const soundBankRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const styleBankRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Orientation and Layout Management
  const [layoutMode, setLayoutMode] = useState<'portrait' | 'landscape'>(() =>
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'
  );
  const [isCompactLandscape, setIsCompactLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight && window.innerHeight < 520
  );

  const [activeMemorySlot, setActiveMemorySlot] = useState<string>(() => {
    try {
      return localStorage.getItem('korg_stage_active_memory_slot') || 'P1';
    } catch {}
    return 'P1';
  });
  const [isSysExBlocked, setIsSysExBlocked] = useState<boolean>(
    () => midiEngine.hasConnectedOutput() && !midiEngine.isSysExEnabled()
  );
  const [channels, setChannels] = useState<MidiChannelSettings>(() => midiEngine.getChannels());
  const [performanceChannel] = useState<number>(() => {
    try {
      localStorage.setItem('korg_stage_perf_channel_v1', '16');
    } catch {}
    return 16;
  });
  const isYamaha = activeBrand === 'yamaha' || Boolean(smartModelId?.startsWith('yamaha_'));

  // Memory Slots P0 - P7 persisted in localStorage
  const [memorySlots, setMemorySlots] = useState<Record<string, NoteName[]>>(() => {
    const defaults: Record<string, NoteName[]> = {
      P0: [],
      P1: ['E', 'B'],
      P2: ['E'],
      P3: ['E', 'A'],
      P4: ['C#', 'F#'],
      P5: ['D', 'A'],
      P6: ['B', 'F#'],
      P7: ['F#', 'B'],
    };
    try {
      const saved = localStorage.getItem('korg_tashreeq_slots');
      return saved ? { ...defaults, ...JSON.parse(saved) } : defaults;
    } catch {
      return defaults;
    }
  });
  const [memorySlotCents, setMemorySlotCents] = useState<Record<string, Partial<Record<NoteName, number>>>>(() => {
    try {
      const saved = localStorage.getItem('korg_tashreeq_slot_cents_v1');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Active playing sound and style
  const [activeSoundId, setActiveSoundId] = useState<string>(() => {
    try {
      return localStorage.getItem('korg_stage_active_sound_id') || 'snd_0';
    } catch {}
    return 'snd_0';
  });
  const [activeStyleId, setActiveStyleId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('korg_stage_active_style_id');
    } catch {}
    return null;
  });
  const lastPa5xStylePressMsRef = useRef<number>(0);
  const [isPlayingRhythm, setIsPlayingRhythm] = useState<boolean>(false);
  const [activeVariation, setActiveVariation] = useState<1 | 2 | 3 | 4>(1);

  useEffect(() => {
    try { localStorage.setItem(STAGE_VIEW_MODE_STORAGE_KEY, stageViewMode); } catch {}
  }, [stageViewMode]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_sound_bank', String(activeSoundBank)); } catch {}
  }, [activeSoundBank]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_style_bank', String(activeStyleBank)); } catch {}
  }, [activeStyleBank]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_memory_slot', activeMemorySlot); } catch {}
  }, [activeMemorySlot]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_sound_id', activeSoundId); } catch {}
  }, [activeSoundId]);
  useEffect(() => {
    const handleAiPadSelect = (ev: Event) => {
      const detail = (ev as CustomEvent<{ padId?: string; page?: number }>).detail;
      if (detail?.padId) setActiveSoundId(detail.padId);
      if (typeof detail?.page === 'number' && detail.page >= 1 && detail.page <= TOTAL_STAGE_BANKS) {
        setActiveSoundBank(detail.page);
      }
    };
    window.addEventListener('korg-stage-select-pad', handleAiPadSelect);
    return () => window.removeEventListener('korg-stage-select-pad', handleAiPadSelect);
  }, []);
  useEffect(() => {
    try {
      if (activeStyleId) localStorage.setItem('korg_stage_active_style_id', activeStyleId);
      else localStorage.removeItem('korg_stage_active_style_id');
    } catch {}
  }, [activeStyleId]);
  useEffect(() => {
    try { localStorage.setItem('korg_tashreeq_slots', JSON.stringify(memorySlots)); } catch {}
  }, [memorySlots]);
  useEffect(() => {
    try { localStorage.setItem(CENTER_DISPLAY_MODE_STORAGE_KEY, centerDisplayMode); } catch {}
  }, [centerDisplayMode]);
  useEffect(() => {
    try { localStorage.setItem(STAGE_ALBUM_INDEX_STORAGE_KEY, String(albumIndex)); } catch {}
  }, [albumIndex]);
  useEffect(() => {
    try { localStorage.setItem(ALBUM_TRANSPARENT_SCALE_STORAGE_KEY, String(transparentScaleOnAlbum)); } catch {}
  }, [transparentScaleOnAlbum]);
  useEffect(() => {
    try { localStorage.setItem(ALBUM_SCALE_OPACITY_STORAGE_KEY, String(albumScaleOpacity)); } catch {}
  }, [albumScaleOpacity]);
  useEffect(() => {
    let active = true;
    void loadStageAlbumImages().then((loaded) => {
      if (!active) return;
      setAlbumImages(loaded);
      setAlbumIndex((prev) => (loaded.length > 0 ? Math.min(prev, loaded.length - 1) : 0));
    });
    return () => {
      active = false;
    };
  }, []);

  const reconcile64Pads = (
    existing: CustomPadButton[],
    allDefaults: CustomPadButton[],
    totalBanks: number
  ): CustomPadButton[] => {
    const out: CustomPadButton[] = [];
    for (let page = 1; page <= totalBanks; page++) {
      const existingInPage = existing.filter((p) => (p.page ?? 1) === page);
      for (let slotIndex = 0; slotIndex < PADS_PER_BANK; slotIndex++) {
        const def =
          allDefaults.find((d) => (d.page ?? 1) === page && d.slotIndex === slotIndex) ||
          allDefaults[(page - 1) * PADS_PER_BANK + slotIndex];
        const match =
          existing.find((p) => (p.page ?? 1) === page && p.slotIndex === slotIndex) ||
          (def ? existing.find((p) => p.id === def.id) : undefined) ||
          existingInPage[slotIndex];
        if (match) {
          out.push({
            ...match,
            page,
            slotIndex,
          });
        } else if (def) {
          out.push({
            ...def,
            page,
            slotIndex,
          });
        }
      }
    }
    return out;
  };

  const reconcileSoundBanks640 = (
    existing: CustomPadButton[],
    allDefaults: CustomPadButton[]
  ): CustomPadButton[] => {
    const existingByKey = new Map<string, CustomPadButton>();
    const existingById = new Map<string, CustomPadButton>();
    existing.forEach((p, idx) => {
      const page = typeof p.page === 'number' && p.page >= 1 && p.page <= TOTAL_STAGE_BANKS ? p.page : 1;
      const slot =
        typeof p.slotIndex === 'number' && p.slotIndex >= 0 && p.slotIndex < SOUNDS_PER_BANK
          ? p.slotIndex
          : idx % SOUNDS_PER_BANK;
      existingByKey.set(`${page}:${slot}`, p);
      if (p.id) existingById.set(p.id, p);
    });

    const out: CustomPadButton[] = [];
    for (let page = 1; page <= TOTAL_STAGE_BANKS; page++) {
      for (let slotIndex = 0; slotIndex < SOUNDS_PER_BANK; slotIndex++) {
        const def =
          allDefaults.find((d) => d.page === page && d.slotIndex === slotIndex) ||
          allDefaults[(page - 1) * SOUNDS_PER_BANK + slotIndex];
        const match =
          existingByKey.get(`${page}:${slotIndex}`) ||
          (def ? existingById.get(def.id) : undefined);

        const subPage = Math.floor(slotIndex / 8) + 1;
        if (match) {
          out.push({
            ...match,
            page,
            slotIndex,
            subPage,
            bankName: match.bankName || def?.bankName || getSoundBankDisplayName(page, true),
          });
        } else if (def) {
          out.push({
            ...def,
            page,
            slotIndex,
            subPage,
          });
        }
      }
    }
    return out;
  };

  // Pads Data (8 Banks x 8 Pads = 64 Styles & 16 Banks x 40 Sounds = 640 Sounds)
  const [stylesPads, setStylesPads] = useState<CustomPadButton[]>(() => {
    const allDefaults = [...DEFAULT_LEFT_STYLES, ...EXTRA_DEFAULT_STYLES];
    try {
      const saved = localStorage.getItem('korg_arabscale_styles');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.map((p: CustomPadButton, idx: number) => ({
            ...p,
            type: 'style' as const,
            page: typeof p.page === 'number' && p.page >= 1 ? p.page : 1,
            slotIndex: typeof p.slotIndex === 'number' ? p.slotIndex : idx % PADS_PER_BANK,
            messageType: p.messageType === 'pc_only' ? ('pc_only' as const) : ('bank_pc' as const),
            msb: Number.isFinite(Number(p.msb)) ? Math.max(0, Math.min(127, Math.round(Number(p.msb)))) : 0,
            lsb: Number.isFinite(Number(p.lsb)) ? Math.max(0, Math.min(127, Math.round(Number(p.lsb)))) : 0,
            pc: Number.isFinite(Number(p.pc)) ? Math.max(0, Math.min(127, Math.round(Number(p.pc)))) : 0,
            ...(p.individualColor && p.individualColor in BANK_COLOR_PALETTE
              ? { individualColor: p.individualColor }
              : {}),
          }));
          return reconcile64Pads(cleaned, allDefaults, TOTAL_STYLE_BANKS);
        }
      }
      return reconcile64Pads([], allDefaults, TOTAL_STYLE_BANKS);
    } catch {
      return reconcile64Pads([], allDefaults, TOTAL_STYLE_BANKS);
    }
  });

  const clampMidi = (v: unknown, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(127, Math.round(n)));
  };

  const clampBankNumber = (v: unknown, fallback: number = 0): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(15, Math.round(n)));
  };

  const clampPerfNumber = (v: unknown, fallback: number = 1): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(40, Math.round(n)));
  };

  const clampOctave = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-2, Math.min(2, Math.round(n)));
  };

  const normalizeSoundPad = (p: CustomPadButton): CustomPadButton => {
    const fallbackBank = Math.max(0, Math.min(15, (Number(p.page) || 1) - 1));
    const bankNumber =
      typeof p.bankNumber === 'number' && Number.isFinite(p.bankNumber)
        ? clampBankNumber(p.bankNumber, fallbackBank)
        : (p.channel === 'ch16' || typeof p.channel === 'number') && (Number(p.msb) === 0 || Number(p.msb) === 1) && Number(p.lsb) >= 0 && Number(p.lsb) <= 15
        ? clampBankNumber(p.lsb, fallbackBank)
        : fallbackBank;

    const rawPc = Number.isFinite(Number(p.pc)) ? Math.max(0, Math.round(Number(p.pc))) : 0;
    const performanceNumber =
      typeof p.performanceNumber === 'number' && Number.isFinite(p.performanceNumber)
        ? clampPerfNumber(p.performanceNumber, 1)
        : clampPerfNumber((rawPc % 40) + 1, 1);

    const safeSlot =
      typeof p.slotIndex === 'number' && Number.isFinite(p.slotIndex)
        ? Math.max(0, Math.min(39, Math.round(p.slotIndex)))
        : (performanceNumber - 1) % 40;

    return {
      id: p.id,
      slotIndex: safeSlot,
      page: typeof p.page === 'number' && p.page >= 1 && p.page <= TOTAL_STAGE_BANKS ? p.page : bankNumber + 1,
      subPage: Math.floor(safeSlot / 8) + 1,
      type: 'sound',
      name: p.name,
      bankName: p.bankName || getSoundBankDisplayName((typeof p.page === 'number' ? p.page : bankNumber + 1), true),
      msb: 1,
      lsb: bankNumber,
      pc: performanceNumber - 1,
      bankNumber,
      performanceNumber,
      octave: clampOctave(p.octave),
      color: p.color,
      ...(p.individualColor && p.individualColor in BANK_COLOR_PALETTE
        ? { individualColor: p.individualColor }
        : {}),
      channel: 16,
      ...(p.capturedRaw ? { capturedRaw: p.capturedRaw } : {}),
      ...(p.isEmpty !== undefined ? { isEmpty: p.isEmpty } : {}),
    };
  };

  const normalizeStylePad = (p: CustomPadButton): CustomPadButton => ({
    ...p,
    type: 'style',
    messageType: p.messageType === 'pc_only' ? 'pc_only' : 'bank_pc',
    msb: clampMidi(p.msb, 0),
    lsb: clampMidi(p.lsb, 0),
    pc: clampMidi(p.pc, 0),
    individualColor:
      p.individualColor && p.individualColor in BANK_COLOR_PALETTE
        ? p.individualColor
        : undefined,
  });

  const [soundsPads, setSoundsPads] = useState<CustomPadButton[]>(() => {
    try {
      const saved = localStorage.getItem('korg_arabscale_sounds');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const normalized = parsed.map((p: CustomPadButton, idx: number) =>
            normalizeSoundPad({
              ...p,
              page: typeof p.page === 'number' && p.page >= 1 && p.page <= TOTAL_STAGE_BANKS ? p.page : 1,
              slotIndex: typeof p.slotIndex === 'number' ? p.slotIndex : idx % SOUNDS_PER_BANK,
            })
          );
          return reconcileSoundBanks640(normalized, ALL_16X40_DEFAULT_SOUNDS);
        }
      }
      return reconcileSoundBanks640([], ALL_16X40_DEFAULT_SOUNDS);
    } catch {
      return reconcileSoundBanks640([], ALL_16X40_DEFAULT_SOUNDS);
    }
  });

  // Always keep all 640 Sounds (16x40) & 64 Styles synced in localStorage so Export Backup captures every bank
  useEffect(() => {
    try {
      localStorage.setItem('korg_arabscale_styles', JSON.stringify(stylesPads));
      rebuildSmartVoiceIndex();
    } catch {}
  }, [stylesPads]);
  useEffect(() => {
    try {
      localStorage.setItem('korg_arabscale_sounds', JSON.stringify(soundsPads));
      rebuildSmartVoiceIndex();
    } catch {}
  }, [soundsPads]);
  useEffect(() => {
    try {
      const activePad = soundsPads.find((p) => p.id === activeSoundId);
      const soundName = activePad?.name?.trim() || '';
      if (soundName) {
        localStorage.setItem('korg_stage_active_sound_name', soundName);
        window.dispatchEvent(
          new CustomEvent('korg-active-sound-changed', { detail: { name: soundName } })
        );
      }
    } catch {}
  }, [activeSoundId, soundsPads]);
  useEffect(() => {
    try {
      window.dispatchEvent(
        new CustomEvent('korg-ecg-rhythm-status', { detail: { isPlaying: isPlayingRhythm } })
      );
    } catch {}
  }, [isPlayingRhythm]);

  const jumpToSoundBank = (bankNum: number) => {
    const safeBank = Math.max(1, Math.min(TOTAL_STAGE_BANKS, Math.round(bankNum)));
    setActiveSoundBank(safeBank);
    const container = soundScrollRef.current;
    if (container) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const jumpToStyleBank = (bankNum: number) => {
    setActiveStyleBank(bankNum);
    const preferred = styleScrollRef.current;
    const container =
      preferred && preferred.scrollHeight > preferred.clientHeight + 2
        ? preferred
        : soundScrollRef.current;
    const target = styleBankRefs.current[bankNum];
    if (container && target) {
      const offset = Math.max(0, target.offsetTop - container.offsetTop - 4);
      container.scrollTo({ top: offset, behavior: 'smooth' });
    }
  };

  // Editor Modal
  const [editingPad, setEditingPad] = useState<CustomPadButton | null>(null);
  const [isAutoCaptureArmed, setIsAutoCaptureArmed] = useState<boolean>(false);
  const [lastCapturedMidi, setLastCapturedMidi] = useState<CapturedMidiEvent | null>(null);
  const [quickNamingPad, setQuickNamingPad] = useState<{
    pad: CustomPadButton;
    userBankLabel: string;
    technicalSummary: string;
  } | null>(null);
  const { getPressProps } = useScrollSafePress();
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const toggleAutoCapture = () => {
    setIsAutoCaptureArmed((prev) => {
      const next = !prev;
      showToast(
        next
          ? (isAr
              ? 'التقاط ذكي مفعّل: اضغط أي صوت أو إيقاع في الأورغ الآن للحفظ الفوري'
              : 'Smart Auto-Capture ARMED: Press any Sound or Style on keyboard now')
          : (isAr ? 'تم إيقاف الالتقاط الذكي' : 'Smart Auto-Capture Off')
      );
      return next;
    });
  };

  const openPadEditorModal = (pad: CustomPadButton) => {
    setEditingPad(pad.type === 'sound' ? normalizeSoundPad(pad) : normalizeStylePad(pad));
  };

  const triggerPadLongPressEdit = (pad: CustomPadButton) => {
    if (!canUseProFeature('edit_sound', isPro)) {
      onRequirePro(isAr ? 'تعديل الأزرار والأصوات' : 'Edit Sound Buttons');
      return;
    }
    openPadEditorModal(pad);
  };

  const autoCaptureContextRef = useRef({
    isAutoCaptureArmed,
    editingPad,
    activeSoundId,
    activeStyleId,
    activeSoundBank,
    activeStyleBank,
    stageViewMode,
    soundsPads,
    stylesPads,
    isAr,
    showToast,
  });
  autoCaptureContextRef.current = {
    isAutoCaptureArmed,
    editingPad,
    activeSoundId,
    activeStyleId,
    activeSoundBank,
    activeStyleBank,
    stageViewMode,
    soundsPads,
    stylesPads,
    isAr,
    showToast,
  };

  useEffect(() => {
    const unsub = midiEngine.subscribeState(() => {
      const connected = midiEngine.hasConnectedOutput();
      setIsSysExBlocked(connected && !midiEngine.isSysExEnabled());
      setChannels(midiEngine.getChannels());
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsubCapture = midiEngine.subscribeCapturedMidi((ev) => {
      const ctx = autoCaptureContextRef.current;
      if (ctx.isAutoCaptureArmed || ctx.editingPad) {
        setLastCapturedMidi(ev);
      }
      if (!ctx.isAutoCaptureArmed || ev.kind !== 'program_change') {
        return;
      }

      const resolvedName = (ev.resolvedName || `Program #${ev.pc + 1}`).trim();
      const techSummary = `Ch ${ev.channel} · MSB ${ev.msb} · LSB ${ev.lsb} · PC ${ev.pc}`;

      // 1. If Edit Modal is currently open, populate the pad inside the modal live
      if (ctx.editingPad) {
        const cur = ctx.editingPad;
        if (cur.type === 'style') {
          setEditingPad({
            ...cur,
            messageType: 'bank_pc',
            msb: ev.msb,
            lsb: ev.lsb,
            pc: ev.pc,
            name: resolvedName,
            isEmpty: false,
          });
        } else {
          const isKorgPerf = ev.channel === 16 && ev.msb === 1 && ev.lsb <= 15 && ev.pc <= 39;
          const bankNum = Math.max(0, Math.min(15, ev.lsb));
          const perfNum = Math.max(1, Math.min(40, (ev.pc % 40) + 1));
          setEditingPad({
            ...cur,
            channel: 16,
            msb: isKorgPerf ? 1 : ev.msb,
            lsb: isKorgPerf ? bankNum : ev.lsb,
            pc: isKorgPerf ? perfNum - 1 : ev.pc,
            bankNumber: bankNum,
            performanceNumber: perfNum,
            capturedRaw: isKorgPerf
              ? undefined
              : { msb: ev.msb, lsb: ev.lsb, pc: ev.pc, channel: ev.channel },
            name: resolvedName,
            isEmpty: false,
          });
        }
        ctx.showToast(
          ctx.isAr
            ? `تم التقاط البيانات في النافذة: ${resolvedName} (${techSummary})`
            : `Captured into editor: ${resolvedName} (${techSummary})`
        );
        return;
      }

      // 2. Stage Auto-Capture directly into the currently active Sound or Style pad
      // Strict Sound vs Style separation:
      // - Ch 1..15 Voices or MSB=1/120/121 Keyboard Sets/Programs MUST always capture into Sounds.
      // - Ch 16 Style bank (MSB=0) or korg_style MUST always capture into Styles.
      const isExplicitSoundEvent =
        (ev.channel >= 1 && ev.channel <= 15) ||
        ev.msb === 1 ||
        ev.msb === 120 ||
        ev.msb === 121 ||
        ev.bankCategory === 'korg_perf' ||
        ev.bankCategory === 'korg_kb_set' ||
        ev.bankCategory === 'yamaha_xg';

      const isIncomingStyle =
        !isExplicitSoundEvent &&
        ((ev.channel === 16 && ev.msb === 0) ||
          ev.bankCategory === 'korg_style' ||
          (ctx.stageViewMode === 'styles_scale' && ev.channel === 16));

      if (isIncomingStyle) {
        const targetStyle =
          ctx.stylesPads.find((p) => p.id === ctx.activeStyleId) ||
          ctx.stylesPads.find((p) => (p.page ?? 1) === ctx.activeStyleBank) ||
          ctx.stylesPads[0];
        if (!targetStyle) return;

        const updatedStyle: CustomPadButton = normalizeStylePad({
          ...targetStyle,
          messageType: 'bank_pc',
          msb: ev.msb,
          lsb: ev.lsb,
          pc: ev.pc,
          name: resolvedName,
          isEmpty: false,
        });
        const nextStyles = ctx.stylesPads.map((p) =>
          p.id === targetStyle.id ? updatedStyle : p
        );
        saveStyles(nextStyles);
        setActiveStyleId(updatedStyle.id);
        setActiveStyleBank(updatedStyle.page ?? 1);
        ctx.showToast(
          ctx.isAr
            ? `تم التقاط الإيقاع: ${resolvedName}`
            : `Captured Style: ${resolvedName}`
        );
        if (ev.isUserBank) {
          setQuickNamingPad({
            pad: updatedStyle,
            userBankLabel: ev.userBankLabel || resolvedName,
            technicalSummary: techSummary,
          });
        }
      } else {
        const targetSound =
          ctx.soundsPads.find((p) => p.id === ctx.activeSoundId) ||
          ctx.soundsPads.find((p) => (p.page ?? 1) === ctx.activeSoundBank) ||
          ctx.soundsPads[0];
        if (!targetSound) return;

        const isKorgPerf = ev.channel === 16 && ev.msb === 1 && ev.lsb <= 15 && ev.pc <= 39;
        const bankNum = Math.max(0, Math.min(15, ev.lsb));
        const perfNum = Math.max(1, Math.min(40, (ev.pc % 40) + 1));

        const updatedSound: CustomPadButton = normalizeSoundPad({
          ...targetSound,
          bankNumber: bankNum,
          performanceNumber: perfNum,
          capturedRaw: isKorgPerf
            ? undefined
            : { msb: ev.msb, lsb: ev.lsb, pc: ev.pc, channel: ev.channel },
          name: resolvedName,
          isEmpty: false,
        });
        const nextSounds = ctx.soundsPads.map((p) =>
          p.id === targetSound.id ? updatedSound : p
        );
        saveSounds(nextSounds);
        setActiveSoundId(updatedSound.id);
        setActiveSoundBank(updatedSound.page ?? 1);
        ctx.showToast(
          ctx.isAr
            ? `تم التقاط الصوت: ${resolvedName}`
            : `Captured Sound: ${resolvedName}`
        );
        if (ev.isUserBank) {
          setQuickNamingPad({
            pad: updatedSound,
            userBankLabel: ev.userBankLabel || resolvedName,
            technicalSummary: techSummary,
          });
        }
      }
    });
    return () => unsubCapture();
  }, []);

  useEffect(() => {
    if (!isPro) {
      setEditingPad(null);
    }
  }, [isPro]);

  // Detect physical phone rotation (orientation change)
  useEffect(() => {
    const handleOrientation = () => {
      // Automatically switch layout when the phone is flipped/rotated
      const isLand = window.innerWidth > window.innerHeight;
      setLayoutMode(isLand ? 'landscape' : 'portrait');
      setIsCompactLandscape(isLand && window.innerHeight < 520);
    };

    handleOrientation();
    window.addEventListener('resize', handleOrientation);
    window.addEventListener('orientationchange', handleOrientation);
    
    // Also listen to screen.orientation API if available
    if (window.screen && window.screen.orientation) {
      window.screen.orientation.addEventListener('change', handleOrientation);
    }

    return () => {
      window.removeEventListener('resize', handleOrientation);
      window.removeEventListener('orientationchange', handleOrientation);
      if (window.screen && window.screen.orientation) {
        window.screen.orientation.removeEventListener('change', handleOrientation);
      }
    };
  }, []);

  // Active orientation state
  const effectiveIsLandscape = layoutMode === 'landscape';

  const saveStyles = (pads: CustomPadButton[]) => {
    const normalized = pads.map(p => normalizeStylePad(p));
    setStylesPads(normalized);
    try { localStorage.setItem('korg_arabscale_styles', JSON.stringify(normalized)); } catch (_) {}
  };

  const saveSounds = (pads: CustomPadButton[]) => {
    const normalized = pads.map(p => normalizeSoundPad(p));
    setSoundsPads(normalized);
    try { localStorage.setItem('korg_arabscale_sounds', JSON.stringify(normalized)); } catch (_) {}
  };

  const sendSoundPadToKorg = (pad: CustomPadButton) => {
    const norm = normalizeSoundPad(pad);
    const octaveShift = clampOctave(norm.octave);
    const octLabel = octaveShift !== 0 ? ` · OCT ${octaveShift > 0 ? `+${octaveShift}` : octaveShift}` : '';

    if (norm.capturedRaw) {
      const raw = norm.capturedRaw;
      midiEngine.sendCapturedVoiceOrdered(
        raw.channel,
        raw.msb,
        raw.lsb,
        raw.pc,
        norm.name,
        octaveShift
      );
      showToast(
        isAr
          ? `Ch ${raw.channel} · MSB ${raw.msb} · LSB ${raw.lsb} · PC ${raw.pc}: ${norm.name}${octLabel}`
          : `Ch ${raw.channel} · MSB ${raw.msb} · LSB ${raw.lsb} · PC ${raw.pc}: ${norm.name}${octLabel}`
      );
      return;
    }

    const bankNumber = norm.bankNumber ?? 0;
    const performanceNumber = norm.performanceNumber ?? 1;
    const effectiveSmartId = (smartModelId || loadSavedSmartModelId()) as SmartModelId;
    const routing = resolveUnifiedSoundRouting(effectiveSmartId, activeBrand, keyboardMode);

    midiEngine.sendUnifiedSoundBurst({
      mode: routing.mode,
      modelLabel: routing.modelLabel,
      bankNumber,
      performanceNumber,
      soundId: pad.id,
      soundName: norm.name,
      octaveShift,
    });

    if (routing.mode === 'synth') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 1 · بنك ${bankNumber} · رقم ${performanceNumber - 1}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 1 · Bank ${bankNumber} · PC ${performanceNumber - 1}: ${norm.name}${octLabel}`
      );
      return;
    }

    if (routing.mode === 'yamaha') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 16 · بنك ${bankNumber} · رقم ${performanceNumber}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 16 Reg · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
      );
      return;
    }

    if (routing.mode === 'korg_kb_set') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 16 · Keyboard Set ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 16 KB Set · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
      );
      return;
    }

    showToast(
      isAr
        ? `PERFORMANCE Ch 16 · بنك ${bankNumber} · رقم ${performanceNumber}: ${norm.name}${octLabel}`
        : `Ch 16 Control Perf · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
    );
  };

  const tryAcquirePa5xStyleLock = (): boolean => {
    const isPa5xActive =
      activeBrand !== 'yamaha' &&
      (smartModelId === 'korg_pa5x' || midiEngine.isPa5xModelActive());
    if (!isPa5xActive) return true;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowPerf - lastPa5xStylePressMsRef.current < 150) {
      return false;
    }
    lastPa5xStylePressMsRef.current = nowPerf;
    return true;
  };

  const sendStylePadToKorg = (
    pad: CustomPadButton,
    autoStart: boolean = true,
    lockPreAcquired: boolean = false
  ): boolean => {
    if (!lockPreAcquired && !tryAcquirePa5xStyleLock()) {
      return false;
    }

    const normalizedStyle = normalizeStylePad(pad);
    const isSingleNumber = normalizedStyle.messageType === 'pc_only';
    if (autoStart) {
      setIsPlayingRhythm(true);
    }
    if (activeBrand === 'yamaha') {
      sendYamahaStyleSelect(
        normalizedStyle.msb,
        normalizedStyle.lsb,
        normalizedStyle.pc,
        normalizedStyle.name,
        yamahaModel
      );
      if (autoStart) {
        midiEngine.scheduleStyleAction(35, () => {
          sendYamahaStyleStartStop('start', yamahaModel);
        });
      }
      const spec = getYamahaModelSpec(yamahaModel);
      showToast(
        isAr
          ? `إيقاع ${spec.shortLabel}: ${normalizedStyle.name}`
          : `${spec.shortLabel} Style: ${normalizedStyle.name}`
      );
      return true;
    }

    const isPa5xActive = smartModelId === 'korg_pa5x' || midiEngine.isPa5xModelActive();
    const sent = midiEngine.sendStyleSelect(normalizedStyle.msb, normalizedStyle.lsb, normalizedStyle.pc, normalizedStyle.name, {
      singleNumberOnly: isSingleNumber,
      forceCh16: true,
      autoStart,
      isPa5x: isPa5xActive,
    });
    if (!sent) {
      return false;
    }
    showToast(
      isSingleNumber
        ? (isAr ? `إيقاع مباشر (PC ${normalizedStyle.pc}): ${normalizedStyle.name}` : `Direct Style (PC ${normalizedStyle.pc}): ${normalizedStyle.name}`)
        : (isAr ? `تغيير الإيقاع: ${normalizedStyle.name}` : `Style: ${normalizedStyle.name}`)
    );
    return true;
  };

  const aiStageSyncRef = useRef({
    stylesPads,
    sendStylePadToKorg,
    tryAcquirePa5xStyleLock,
    jumpToSoundBank,
    jumpToStyleBank,
  });
  aiStageSyncRef.current = {
    stylesPads,
    sendStylePadToKorg,
    tryAcquirePa5xStyleLock,
    jumpToSoundBank,
    jumpToStyleBank,
  };

  useEffect(() => {
    const onSelectStylePad = (ev: Event) => {
      const detail = (ev as CustomEvent<{ padId?: string; page?: number; autoStart?: boolean }>).detail;
      if (!detail?.padId) return;
      const targetPad = aiStageSyncRef.current.stylesPads.find((p) => p.id === detail.padId);
      if (!targetPad) return;
      if (!aiStageSyncRef.current.tryAcquirePa5xStyleLock()) return;
      const page = typeof detail.page === 'number' ? detail.page : targetPad.page ?? 1;
      // Deselect previous active style button cleanly before activating the new single-player style
      setActiveStyleId(null);
      aiStageSyncRef.current.jumpToStyleBank(page);
      setActiveStyleId(targetPad.id);
      aiStageSyncRef.current.sendStylePadToKorg(targetPad, detail.autoStart !== false, true);
    };

    const onSelectBank = (ev: Event) => {
      const detail = (ev as CustomEvent<{ target?: 'sounds' | 'styles'; bank?: number }>).detail;
      if (typeof detail?.bank !== 'number') return;
      if (detail.target === 'styles') {
        aiStageSyncRef.current.jumpToStyleBank(detail.bank);
      } else {
        aiStageSyncRef.current.jumpToSoundBank(detail.bank);
      }
    };

    const onRhythmState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ isPlaying?: boolean; variation?: 1 | 2 | 3 | 4 }>).detail;
      if (typeof detail?.isPlaying === 'boolean') {
        setIsPlayingRhythm(detail.isPlaying);
      }
      if (detail?.variation && detail.variation >= 1 && detail.variation <= 4) {
        setActiveVariation(detail.variation);
      }
    };

    window.addEventListener('korg-stage-select-style-pad', onSelectStylePad as EventListener);
    window.addEventListener('korg-stage-select-bank', onSelectBank as EventListener);
    window.addEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
    return () => {
      window.removeEventListener('korg-stage-select-style-pad', onSelectStylePad as EventListener);
      window.removeEventListener('korg-stage-select-bank', onSelectBank as EventListener);
      window.removeEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
    };
  }, []);

  const handlePadClick = (pad: CustomPadButton) => {

    if (pad.type === 'sound') {
      const padPage = pad.page ?? 1;
      const pagePads = soundsPads.filter((p) => (p.page ?? 1) === padPage);
      const idxInPage = pagePads.findIndex((p) => p.id === pad.id);
      const tierIdx = padPage === 1 ? idxInPage : 99 + Math.max(0, idxInPage);
      if (!isSoundIndexUnlocked(tierIdx, isPro)) {
        onRequirePro(pad.name);
        return;
      }
    }

    if (pad.type === 'sound') {
      const lower = pad.name.toLowerCase();
      if (lower.includes('oud')) audioEngine.setInstrument('oud');
      else if (lower.includes('nay')) audioEngine.setInstrument('nay');
      else if (lower.includes('triton') || lower.includes('lead')) audioEngine.setInstrument('lead');
      else if (lower.includes('kamala') || lower.includes('accord')) audioEngine.setInstrument('accordion');
      else audioEngine.setInstrument('strings');

      setActiveSoundBank(pad.page ?? 1);
      setActiveSoundId(pad.id);
      sendSoundPadToKorg(pad);
    } else {
      if (!tryAcquirePa5xStyleLock()) {
        return;
      }
      // Deselect previously active style button cleanly before activating the new style on Player 1
      setActiveStyleId(null);
      setActiveStyleBank(pad.page ?? 1);
      setActiveStyleId(pad.id);
      sendStylePadToKorg(pad, true, true);
    }
  };

  const handleSaveEdit = (updated: CustomPadButton) => {
    if (!canUseProFeature('edit_sound', isPro)) {
      onRequirePro(isAr ? 'تعديل الأزرار والأصوات (MSB / LSB / PC)' : 'Edit Sound Buttons');
      setEditingPad(null);
      return;
    }
    if (updated.type === 'sound') {
      const normalizedSound: CustomPadButton = {
        ...normalizeSoundPad(updated),
        isEmpty: false,
      };
      const res = soundsPads.map(p => p.id === updated.id ? normalizedSound : p);
      saveSounds(res);
    } else {
      const normalizedStyle: CustomPadButton = {
        ...normalizeStylePad(updated),
        isEmpty: false,
      };
      const res = stylesPads.map(p => p.id === updated.id ? normalizedStyle : p);
      saveStyles(res);
    }
    setEditingPad(null);
    showToast(isAr ? 'تم حفظ التعديل' : 'Saved');
  };

  const buildTuningsFromNotes = (quarterNotes: NoteName[]): Record<NoteName, NoteTuning> => {
    const updated: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach(n => {
      const isTuned = quarterNotes.includes(n);
      updated[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: isTuned,
        cents: isTuned ? -50 : 0,
      };
    });
    return updated;
  };

  const sendScaleAndToast = (updated: Record<NoteName, NoteTuning>, normalMsg: string) => {
    const res = sendSmartScaleTuning(updated, smartModelId || loadSavedSmartModelId());
    if (res.sysexBlocked) {
      showToast(
        isAr
          ? 'تحذير: المتصفح يمنع SysEx! افتح الرابط في المتصفح مباشرة واضغط السماح بـ SysEx.'
          : 'SysEx blocked by browser! Open directly in your browser and allow MIDI SysEx.'
      );
    } else {
      showToast(normalMsg);
    }
  };

  const measureCurrentAlbumAspectRatio = () => {
    const candidates = [landscapeAlbumSlotRef.current, portraitAlbumSlotRef.current];
    for (const el of candidates) {
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 20) {
        const ratio = rect.width / rect.height;
        return Math.max(1.1, Math.min(3.8, ratio));
      }
    }
    return effectiveIsLandscape ? (isCompactLandscape ? 3.2 : 2.8) : 2.55;
  };

  const triggerOpenAlbumPicker = () => {
    albumFileInputRef.current?.click();
  };

  const handleAlbumFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    const imageFiles = fileList.filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(f.name)
    );
    if (imageFiles.length === 0) return;

    setCropAspectRatio(measureCurrentAlbumAspectRatio());
    setCropQueue(imageFiles);
    setCropQueueTotal(imageFiles.length);
  };

  const handleCropApply = (croppedDataUrl: string) => {
    const now = Date.now();
    const newItem: StageAlbumImage = {
      id: `img_${now}_${Math.random().toString(36).slice(2, 7)}`,
      dataUrl: croppedDataUrl,
      createdAt: now,
    };
    const updated = [...albumImages, newItem];
    setAlbumImages(updated);
    setAlbumIndex(updated.length - 1);
    setCenterDisplayMode('album');
    void saveStageAlbumImages(updated);

    setCropQueue((prev) => {
      const next = prev.slice(1);
      if (next.length === 0) {
        setCropQueueTotal(0);
        showToast(isAr ? 'تم حفظ الصورة في الألبوم بنجاح' : 'Photo saved to album');
      }
      return next;
    });
  };

  const handleCropSkip = () => {
    setCropQueue((prev) => {
      const next = prev.slice(1);
      if (next.length === 0) {
        setCropQueueTotal(0);
      }
      return next;
    });
  };

  const handleCropCancelAll = () => {
    setCropQueue([]);
    setCropQueueTotal(0);
  };

  const handleDeleteCurrentAlbumImage = () => {
    if (albumImages.length === 0) return;
    const safeIdx = Math.max(0, Math.min(albumImages.length - 1, albumIndex));
    const next = albumImages.filter((_, idx) => idx !== safeIdx);
    const nextIdx = next.length === 0 ? 0 : Math.min(safeIdx, next.length - 1);
    setAlbumImages(next);
    setAlbumIndex(nextIdx);
    void saveStageAlbumImages(next);
    showToast(isAr ? 'تم حذف الصورة من الألبوم' : 'Photo removed from album');
  };

  const toggleQuarterNote = (note: NoteName) => {
    if (!canUseProFeature('manual_tashreeq', isPro)) {
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys');
      return;
    }
    const currentCents = getEffectiveNoteCents(tunings[note]);
    const isQuarter = currentCents === 0;
    const nextCents = isQuarter ? -50 : 0;
    const updated = applyNoteCentsUpdate(tunings, note, nextCents);
    setActiveScalePresetId(null);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(
      updated,
      isQuarter
        ? (isAr ? `تم تشريق ${NOTE_ARABIC_NAMES[note].ar} (-50c)` : `Tuned ${note} (-50c)`)
        : (isAr ? `إلغاء تشريق ${NOTE_ARABIC_NAMES[note].ar} (0c)` : `Reset ${note} (0c)`)
    );
  };

  const handleFineTuneCents = (note: NoteName, nextCents: number, sendSysExNow: boolean) => {
    if (!canUseProFeature('manual_tashreeq', isPro)) {
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys');
      return;
    }
    const updated = applyNoteCentsUpdate(tunings, note, nextCents);
    setActiveScalePresetId(null);
    setTunings(updated);
    audioEngine.setTunings(updated);
    if (sendSysExNow) {
      const res = sendSmartScaleTuning(updated, smartModelId || loadSavedSmartModelId());
      setIsSysExBlocked(res.sysexBlocked);
      if (res.sysexBlocked) {
        showToast(
          isAr
            ? 'تحذير: المتصفح يمنع SysEx! افتح الرابط في المتصفح مباشرة واضغط السماح بـ SysEx.'
            : 'SysEx blocked by browser! Open directly in your browser and allow MIDI SysEx.'
        );
      }
    }
  };

  const canManualTashreeq = canUseProFeature('manual_tashreeq', isPro);

  const { getKeyGestureProps } = useQuarterKeyGesture({
    tunings,
    canEdit: canManualTashreeq,
    onRequirePro: () =>
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys'),
    onTapToggle: toggleQuarterNote,
    onFineTuneCommit: handleFineTuneCents,
    onOpenFineTune: (note) => setFineTuneNote(note),
  });

  const applyCombo = (notes: NoteName[], label: string) => {
    const updated = buildTuningsFromNotes(notes);
    setActiveScalePresetId(null);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(updated, isAr ? `تفعيل ${label}` : `Applied ${label}`);
  };

  const resetTashreeq = () => {
    const updated = buildTuningsFromNotes([]);
    setActiveScalePresetId(null);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(updated, isAr ? 'تم تصفير التشريق (سلم طبيعي)' : 'Scale Reset (Natural / 0¢)');
  };

  const recallMemorySlot = (slot: string) => {
    if (!canUseProFeature('preset_slots', isPro)) {
      onRequirePro(isAr ? `أزرار البريسيت (${slot})` : `Preset Slot (${slot})`);
      return;
    }
    setActiveMemorySlot(slot);
    const notes = memorySlots[slot] || [];
    const overrides = memorySlotCents[slot] || {};
    const updated: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach((n) => {
      const isTuned = notes.includes(n);
      const overrideVal = overrides[n];
      const cents =
        typeof overrideVal === 'number' && Number.isFinite(overrideVal)
          ? clampScaleCents(overrideVal)
          : isTuned
          ? -50
          : 0;
      updated[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: cents !== 0 || isTuned,
        cents,
      };
    });
    setActiveScalePresetId(null);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(
      updated,
      notes.length > 0
        ? (isAr ? `استدعاء ${slot}: ${notes.join(' + ')}` : `Recalled ${slot}: ${notes.join('+')}`)
        : (isAr ? `استدعاء ${slot}: سلم طبيعي` : `Recalled ${slot}: Natural`)
    );
  };

  const saveMemorySlot = () => {
    if (!isPro) {
      onRequirePro(isAr ? 'حفظ البريسيت P0-P7' : 'Save Preset P0-P7');
      return;
    }
    const activeNotes = NOTE_NAMES.filter(n => isNoteDetuned(tunings[n]));
    const customCents: Partial<Record<NoteName, number>> = {};
    activeNotes.forEach((n) => {
      const c = getEffectiveNoteCents(tunings[n]);
      if (c !== -50 && c !== 0) {
        customCents[n] = c;
      }
    });
    const nextSlots = { ...memorySlots, [activeMemorySlot]: activeNotes };
    const nextSlotCents = { ...memorySlotCents, [activeMemorySlot]: customCents };
    setMemorySlots(nextSlots);
    setMemorySlotCents(nextSlotCents);
    try {
      localStorage.setItem('korg_tashreeq_slots', JSON.stringify(nextSlots));
      localStorage.setItem('korg_tashreeq_slot_cents_v1', JSON.stringify(nextSlotCents));
    } catch (_) {}
    showToast(isAr ? `تم حفظ التشريق في ${activeMemorySlot}` : `Saved to ${activeMemorySlot}`);
  };

  const buildTuningsFromPreset = (preset: ScalePresetMemory): Record<NoteName, NoteTuning> => {
    const updated: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach((n) => {
      const isTuned = preset.quarterNotes.includes(n);
      const override = preset.centsOverrides?.[n];
      const cents =
        typeof override === 'number' && Number.isFinite(override)
          ? Math.max(-99, Math.min(99, Math.round(override)))
          : isTuned
          ? -50
          : 0;
      updated[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: cents !== 0 || isTuned,
        cents,
      };
    });
    return updated;
  };

  const captureCurrentScaleForPreset = (): Pick<ScalePresetMemory, 'quarterNotes' | 'centsOverrides'> => {
    const quarterNotes: NoteName[] = [];
    const centsOverrides: Partial<Record<NoteName, number>> = {};
    NOTE_NAMES.forEach((n) => {
      const t = tunings[n];
      if (t?.isQuarterTone || (t && t.cents !== 0)) {
        quarterNotes.push(n);
        if (t.cents !== -50 && t.cents !== 0) {
          centsOverrides[n] = t.cents;
        }
      }
    });
    return {
      quarterNotes,
      ...(Object.keys(centsOverrides).length > 0 ? { centsOverrides } : {}),
    };
  };

  const handleRecallScalePreset = (preset: ScalePresetMemory) => {
    const updated = buildTuningsFromPreset(preset);
    setTunings(updated);
    audioEngine.setTunings(updated);
    setActiveScalePresetId(preset.id);
    const notesText =
      preset.quarterNotes.length > 0
        ? preset.quarterNotes.map((n) => (isAr ? NOTE_ARABIC_NAMES[n].ar : n)).join(' + ')
        : (isAr ? 'سلم طبيعي' : 'Natural');
    sendScaleAndToast(
      updated,
      isAr ? `${preset.slotCode} (${preset.name}): ${notesText}` : `${preset.slotCode} (${preset.name}): ${notesText}`
    );
  };

  const openSaveScalePresetModal = (preset: ScalePresetMemory) => {
    const captured = captureCurrentScaleForPreset();
    setEditingScalePreset({
      ...preset,
      quarterNotes: captured.quarterNotes,
      centsOverrides: captured.centsOverrides,
      previousPreset: { ...preset },
    });
  };

  const activeTunedNotes = NOTE_NAMES.filter(n => isNoteDetuned(tunings[n]));

  const tunerKeys: { note: NoteName; label: string; isBlack: boolean }[] = [
    { note: 'C', label: 'DO', isBlack: false },
    { note: 'C#', label: 'DO#', isBlack: true },
    { note: 'D', label: 'RE', isBlack: false },
    { note: 'D#', label: 'RE#', isBlack: true },
    { note: 'E', label: 'MI', isBlack: false },
    { note: 'F', label: 'FA', isBlack: false },
    { note: 'F#', label: 'FA#', isBlack: true },
    { note: 'G', label: 'SOL', isBlack: false },
    { note: 'G#', label: 'SOL#', isBlack: true },
    { note: 'A', label: 'LA', isBlack: false },
    { note: 'A#', label: 'LA#', isBlack: true },
    { note: 'B', label: 'SI', isBlack: false },
  ];

  // Reusable 12-Key 8K+ OLED Scale Box (Blue Crystal Naturals + Obsidian-Black Sharps, Active Ice Cyan -50¢)
  const renderBlueBlackScaleKeys = (
    heightClass: string,
    blackHeightClass: string,
    compact: boolean = false,
    transparentOverlay?: { opacity: number }
  ) => (
    <div
      dir="ltr"
      data-no-taptic="true"
      className={`relative ${heightClass} w-full ${heightClass.includes('flex-1') ? '' : 'shrink-0'} select-none touch-pan-y ${
        transparentOverlay
          ? 'bg-transparent'
          : 'bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_2px_10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)]'
      } rounded-[14px] ${compact ? 'py-1 px-2.5' : 'py-1.5 px-3'} overflow-hidden`}
    >
      {!isPro && (
        <button
          type="button"
          {...getPressProps('scale_pro_lock', () =>
            onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys')
          )}
          className="absolute top-1.5 end-1.5 z-20 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#050507] shadow-[0_0_10px_rgba(56,189,248,0.35)] text-[#BAE6FD] text-[9px] font-black touch-pan-y"
        >
          <Lock className="w-2.5 h-2.5" />
          <span>PRO</span>
        </button>
      )}

      {/* 7 Natural Keys (Crystal Piano Blue -> Active Ice Cyan / Exact Cents) */}
      <div className="flex h-full w-full gap-1.5 sm:gap-2">
        {tunerKeys.filter(k => !k.isBlack).map(k => {
          const noteCents = getEffectiveNoteCents(tunings[k.note]);
          const isTuned = noteCents !== 0;
          const isFineActive = fineTuneNote === k.note;
          const labelOpacity = transparentOverlay
            ? Math.min(1, transparentOverlay.opacity + 0.42)
            : undefined;
          return (
            <button
              key={k.note}
              type="button"
              {...getKeyGestureProps(k.note)}
              className={`relative flex-1 h-full rounded-b-xl rounded-t-sm flex flex-col justify-end ${compact ? 'pb-1.5' : 'pb-2 sm:pb-2.5'} items-center active-press touch-none ${
                transparentOverlay
                  ? !isPro
                    ? 'bg-transparent border border-black/45 ring-1 ring-inset ring-white/25 shadow-[0_2px_6px_rgba(0,0,0,0.35)] text-blue-100/90'
                    : isTuned
                    ? `bg-transparent border border-[#070B14]/55 ring-2 ${isFineActive ? 'ring-white' : 'ring-[#38BDF8]/85'} shadow-[0_2px_8px_rgba(0,0,0,0.4)] text-[#070B14]`
                    : `bg-transparent border border-black/45 ring-1 ring-inset ring-white/30 shadow-[0_2px_6px_rgba(0,0,0,0.35)] text-white ${isFineActive ? 'ring-2 ring-white' : ''}`
                  : !isPro
                  ? 'crystal-piano-blue opacity-70 text-blue-100/80'
                  : isTuned
                  ? `crystal-piano-gold ring-2 ${isFineActive ? 'ring-white' : 'ring-[#38BDF8]'} text-[#070B14]`
                  : `crystal-piano-blue text-white ${isFineActive ? 'ring-2 ring-white' : ''}`
              }`}
            >
              {transparentOverlay && (
                <span
                  aria-hidden="true"
                  style={{ opacity: transparentOverlay.opacity, filter: 'brightness(0.85)' }}
                  className={`pointer-events-none absolute inset-0 rounded-[inherit] ${
                    !isPro
                      ? 'crystal-piano-blue opacity-70'
                      : isTuned
                      ? 'crystal-piano-gold'
                      : 'crystal-piano-blue'
                  }`}
                />
              )}
              {isTuned && (
                <span
                  style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                  className={`relative z-10 ${compact ? 'w-1.5 h-1.5 mt-0.5' : 'w-2 h-2 mt-1.5'} rounded-full bg-emerald-400 shadow-[0_0_8px_#10B981] mb-auto`}
                />
              )}
              {!isPro ? (
                <Lock
                  style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                  className={`relative z-10 ${compact ? 'w-2.5 h-2.5 mb-0.5' : 'w-3 h-3 mb-1'} text-[#BAE6FD]`}
                />
              ) : isTuned ? (
                <span
                  style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                  className={`relative z-10 ${compact ? 'text-[6.5px] px-0.5 py-0 mb-0.5' : 'text-[9.5px] sm:text-[11px] px-1 py-0.5 mb-1'} font-mono font-black bg-[#050507]/90 text-[#BAE6FD] rounded shadow-sm whitespace-nowrap leading-none`}
                >
                  {formatCentsBadge(noteCents, 'c')}
                </span>
              ) : null}
              <span
                style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                className={`relative z-10 font-black ${compact ? 'text-[9px]' : 'text-xs sm:text-sm'} font-mono tracking-tight block leading-none ${
                  isTuned && isPro
                    ? 'text-[#070B14] drop-shadow-[0_1px_1px_rgba(255,255,255,0.4)]'
                    : transparentOverlay
                    ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                    : 'text-white'
                }`}
              >
                {k.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* 5 Sharp / Flat Keys overlapping at top (Obsidian Crystal -> Active Ice Cyan / Exact Cents) */}
      <div className={`absolute ${compact ? 'inset-x-2.5 top-1' : 'inset-x-3 top-1.5'} ${blackHeightClass} pointer-events-none`}>
        {[
          { note: 'C#' as NoteName, label: 'DO#', boundary: 1 },
          { note: 'D#' as NoteName, label: 'RE#', boundary: 2 },
          { note: 'F#' as NoteName, label: 'FA#', boundary: 4 },
          { note: 'G#' as NoteName, label: 'SOL#', boundary: 5 },
          { note: 'A#' as NoteName, label: 'LA#', boundary: 6 },
        ].map(bk => {
          const noteCents = getEffectiveNoteCents(tunings[bk.note]);
          const isTuned = noteCents !== 0;
          const isFineActive = fineTuneNote === bk.note;
          const labelOpacity = transparentOverlay
            ? Math.min(1, transparentOverlay.opacity + 0.42)
            : undefined;
          return (
            <button
              key={bk.note}
              type="button"
              {...getKeyGestureProps(bk.note)}
              style={{ left: `${(bk.boundary / 7) * 100}%`, width: '10.4%' }}
              className={`pointer-events-auto absolute top-0 -translate-x-1/2 h-full rounded-b-lg flex flex-col justify-end ${compact ? 'pb-1' : 'pb-1.5 sm:pb-2'} items-center z-10 active-press touch-none ${
                transparentOverlay
                  ? !isPro
                    ? 'bg-transparent border border-black/70 ring-1 ring-inset ring-white/20 shadow-[0_3px_8px_rgba(0,0,0,0.45)] text-slate-300'
                    : isTuned
                    ? `bg-transparent border border-[#070B14]/65 ring-2 ${isFineActive ? 'ring-white' : 'ring-[#38BDF8]/85'} shadow-[0_3px_8px_rgba(0,0,0,0.48)] text-[#070B14]`
                    : `bg-transparent border border-black/70 ring-1 ring-inset ring-[#BAE6FD]/30 shadow-[0_3px_8px_rgba(0,0,0,0.5)] text-slate-100 ${isFineActive ? 'ring-2 ring-white' : ''}`
                  : !isPro
                  ? 'crystal-piano-obsidian text-slate-400'
                  : isTuned
                  ? `crystal-piano-gold text-[#070B14] ring-2 ${isFineActive ? 'ring-white' : 'ring-[#38BDF8]'}`
                  : `crystal-piano-obsidian hover:brightness-125 text-slate-100 ${isFineActive ? 'ring-2 ring-white' : ''}`
              }`}
            >
              {transparentOverlay && (
                <span
                  aria-hidden="true"
                  style={{ opacity: transparentOverlay.opacity, filter: 'brightness(0.85)' }}
                  className={`pointer-events-none absolute inset-0 rounded-[inherit] ${
                    !isPro
                      ? 'crystal-piano-obsidian'
                      : isTuned
                      ? 'crystal-piano-gold'
                      : 'crystal-piano-obsidian'
                  }`}
                />
              )}
              {!isPro ? (
                <Lock
                  style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                  className={`relative z-10 ${compact ? 'w-2 h-2 mb-0.5' : 'w-2.5 h-2.5 mb-1'} text-[#BAE6FD]`}
                />
              ) : isTuned ? (
                <span
                  style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                  className={`relative z-10 ${compact ? 'text-[6px] px-0.5 py-0 mb-0' : 'text-[8px] sm:text-[9.5px] px-1 py-0.5 mb-1'} font-mono font-black bg-[#050507]/90 text-[#BAE6FD] rounded whitespace-nowrap leading-none`}
                >
                  {formatCentsBadge(noteCents, 'c')}
                </span>
              ) : null}
              <span
                style={labelOpacity !== undefined ? { opacity: labelOpacity } : undefined}
                className={`relative z-10 ${compact ? 'text-[7.5px]' : 'text-[8.5px] sm:text-[10px]'} font-mono font-black tracking-tighter leading-none ${
                  isTuned && isPro
                    ? 'text-[#070B14] drop-shadow-[0_1px_1px_rgba(255,255,255,0.4)]'
                    : transparentOverlay
                    ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                    : 'text-slate-100'
                }`}
              >
                {bk.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderAlbumOpacityOverlayBar = (compact: boolean = false) => {
    if (centerDisplayMode !== 'album' || !transparentScaleOnAlbum) return null;
    const safeIdx = albumImages.length > 0 ? Math.max(0, Math.min(albumImages.length - 1, albumIndex)) : 0;
    return (
      <div
        dir="ltr"
        className={`flex items-center justify-between gap-1.5 rounded-[8px] bg-[#0C0D12]/90 border border-[#F5D061]/25 ${
          compact ? 'px-1.5 py-[2px]' : 'px-2 py-1'
        } shrink-0`}
      >
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <span className={`${compact ? 'text-[8.5px]' : 'text-[9.5px]'} font-bold text-[#F5D061] shrink-0`}>
            {isAr ? 'الشفافية' : 'Opacity'}
          </span>
          <input
            type="range"
            min={15}
            max={90}
            step={5}
            value={albumScaleOpacity}
            onChange={(e) => setAlbumScaleOpacity(Number(e.target.value))}
            aria-label={isAr ? 'درجة شفافية مفاتيح التشريق' : 'Scale keys transparency'}
            className="w-full max-w-[120px] h-1.5 accent-[#38BDF8] cursor-pointer"
          />
          <span className={`${compact ? 'text-[8.5px]' : 'text-[9.5px]'} font-mono font-black text-[#BAE6FD] shrink-0 w-7 text-end`}>
            {albumScaleOpacity}%
          </span>
        </div>

        {albumImages.length > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            {albumImages.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setAlbumIndex((safeIdx - 1 + albumImages.length) % albumImages.length)}
                  className="p-0.5 rounded bg-[#141722] hover:bg-[#1E2233] text-[#BAE6FD] border border-white/10 active-press"
                  title={isAr ? 'الصورة السابقة' : 'Previous Photo'}
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <span className="text-[8.5px] font-mono font-black text-[#BAE6FD] px-0.5">
                  {safeIdx + 1}/{albumImages.length}
                </span>
                <button
                  type="button"
                  onClick={() => setAlbumIndex((safeIdx + 1) % albumImages.length)}
                  className="p-0.5 rounded bg-[#141722] hover:bg-[#1E2233] text-[#BAE6FD] border border-white/10 active-press"
                  title={isAr ? 'الصورة التالية' : 'Next Photo'}
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={triggerOpenAlbumPicker}
              className="p-0.5 rounded bg-[#F5D061]/20 hover:bg-[#F5D061]/35 text-[#F5D061] border border-[#F5D061]/30 active-press"
              title={isAr ? 'إضافة صور جديدة' : 'Add Photos'}
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleDeleteCurrentAlbumImage}
              className="p-0.5 rounded bg-rose-950/75 hover:bg-rose-900 text-rose-300 border border-rose-500/30 active-press"
              title={isAr ? 'حذف الصورة الحالية' : 'Delete Current Photo'}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderSoundBankSelectorBars = (keyPrefix: string) => {
    const isLandBar = keyPrefix === 'l';
    return (
      <div dir="ltr" className={`grid grid-cols-8 ${isLandBar ? 'gap-0.5 sm:gap-1' : 'gap-1'} touch-pan-y shrink-0`}>
        {SOUND_BANK_NUMBERS.map((bankNum) => {
          const meta = SOUND_BANK_CATALOG_META.find((m) => m.page === bankNum);
          const shortLabel = meta?.shortCode || `B${bankNum}`;
          const isSelected = activeSoundBank === bankNum;
          const customColor = bankColors[bankNum] ? BANK_COLOR_PALETTE[bankColors[bankNum]] : null;
          return (
            <button
              key={`${keyPrefix}_snd_bank_${bankNum}`}
              type="button"
              title={getSoundBankDisplayName(bankNum, isAr)}
              {...getPressProps(`${keyPrefix}_snd_b_${bankNum}`, () => jumpToSoundBank(bankNum))}
              className={`relative ${isLandBar ? 'py-[2px] sm:py-0.5 text-[9px] sm:text-[9.5px]' : 'py-0.5 text-[9px]'} rounded-md font-mono font-black active-press touch-pan-y ${
                customColor
                  ? isSelected
                    ? customColor.tabActive
                    : customColor.tabInactive
                  : isSelected
                  ? `${soundTheme.pillActive} font-black`
                  : meta?.isUserBank
                  ? 'hardware-keycap-dark text-amber-300 hover:text-amber-200'
                  : 'hardware-keycap-dark text-slate-300 hover:text-[#BAE6FD]'
              }`}
            >
              <span
                className={`absolute top-0.5 end-0.5 w-1 h-1 rounded-full ${
                  isSelected
                    ? 'bg-emerald-400 shadow-[0_0_5px_#34D399]'
                    : 'bg-slate-600/40'
                }`}
              />
              {shortLabel}
            </button>
          );
        })}
      </div>
    );
  };

  const renderScalePresetsStrip = (colsClass: string = 'grid-cols-2') => {
    const compact = effectiveIsLandscape && isCompactLandscape;
    return (
      <div className={`${compact ? 'pt-[2px] space-y-[2px]' : 'pt-1 space-y-1'} border-t border-[#F5D061]/15 shrink-0 touch-pan-y`}>
        <div className="flex items-center justify-between gap-1.5">
          <span className={`${compact ? 'text-[8px]' : 'text-[9px]'} font-mono font-black text-[#F5D061] uppercase tracking-wider`}>
            {isAr ? 'ذواكر التشريق السريع' : 'SCALE PRESETS'}
          </span>
          <button
            type="button"
            {...getPressProps('scale_natural_reset', resetTashreeq)}
            title={isAr ? 'تصفير جميع مفاتيح التشريق (0¢)' : 'Reset all keys to Natural (0¢)'}
            className="px-2 py-[1px] rounded-md crystal-ruby-jewel text-white font-black text-[8.5px] sm:text-[9px] flex items-center gap-1 active-press touch-pan-y"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>{isAr ? 'طبيعي' : 'Natural'}</span>
          </button>
        </div>

        <div dir="ltr" className={`grid ${colsClass} ${compact ? 'gap-1' : 'gap-1.5'} touch-pan-y`}>
          {scalePresets.map((preset) => {
            const ptrKey = `scale_mem_${preset.id}`;
            const isActive = activeScalePresetId === preset.id;
            return (
              <div key={preset.id} className="relative flex items-stretch">
                <button
                  type="button"
                  data-no-taptic="true"
                  {...getPressProps(ptrKey, () => handleRecallScalePreset(preset), {
                    onLongPress: () => openSaveScalePresetModal(preset),
                  })}
                  onContextMenu={(e) => e.preventDefault()}
                  title={
                    isAr
                      ? `${preset.slotCode} (${preset.name}) — اضغط للتطبيق أو اضغط مطولاً للحفظ`
                      : `${preset.slotCode} (${preset.name}) — Tap to apply, hold to save`
                  }
                  className={`relative w-full ${compact ? 'min-h-[24px] py-[2px] px-1.5' : 'min-h-[36px] md:min-h-[44px] py-1 px-2'} rounded-lg flex flex-col items-center justify-center text-center active-press touch-pan-y ${
                    isActive
                      ? 'crystal-piano-gold text-[#070B14] ring-1 ring-[#F5D061]'
                      : 'crystal-sapphire-jewel text-white'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 start-1 text-[7.5px] font-mono font-black tracking-tight ${
                      isActive ? 'text-[#070B14]/80' : 'text-[#F5D061]'
                    }`}
                  >
                    {preset.slotCode}
                  </span>
                  <span
                    className={`font-black ${compact ? 'text-[9px] px-2.5' : 'text-[10px] sm:text-[11px] px-3'} leading-tight line-clamp-1 break-words`}
                  >
                    {isAr
                      ? preset.name
                      : ({
                          'بياتي ري': 'Bayati D',
                          'راست دو': 'Rast C',
                          'صبا ري': 'Saba D',
                          'سيكاه مي': 'Sikah E',
                        }[preset.name] || preset.name)}
                  </span>
                </button>
                <button
                  type="button"
                  {...getPressProps(`scale_mem_save_${preset.id}`, () => openSaveScalePresetModal(preset), {
                    stopPropagation: true,
                  })}
                  title={isAr ? `حفظ التشريق في ${preset.slotCode}` : `Save scale to ${preset.slotCode}`}
                  className="absolute top-0.5 end-0.5 p-0.5 rounded bg-[#050507]/85 shadow-sm active-press touch-pan-y text-[#F5D061] hover:text-white"
                >
                  <Save className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const render64SoundsScrollGrid = (mode: 'landscape' | 'portrait', extraWide: boolean = false) => {
    const heightClass =
      mode === 'portrait'
        ? 'h-[300px] sm:h-[350px]'
        : 'flex-1 min-h-0';
    const isLand = mode === 'landscape';
    const compactPad = isLand && isCompactLandscape;
    const padSizeClass = mode === 'portrait' ? portraitBtnSize : landscapeBtnSize;
    const keyPrefix = mode === 'portrait' ? 'p_snd' : 'l_snd';

    const activeBankPads = soundsPads
      .filter((p) => (p.page ?? 1) === activeSoundBank)
      .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));

    return (
      <div
        ref={soundScrollRef}
        className={`overflow-y-auto touch-pan-y stage-smooth-surface ${heightClass} pr-0.5`}
      >
        <div
          ref={(el) => {
            soundBankRefs.current[activeSoundBank] = el;
          }}
          className={`grid grid-cols-4 ${compactPad ? 'gap-1' : 'gap-1.5'} touch-pan-y`}
        >
          {activeBankPads.map((pad) => {
            const slotNum = (pad.slotIndex ?? 0) + 1;
            const tierIdx = activeSoundBank === 1 && slotNum <= 8 ? slotNum - 1 : 99 + slotNum;
            const isLocked = !isSoundIndexUnlocked(tierIdx, isPro);
            const isActive = activeSoundId === pad.id;
            const txtColor = getPadTextColor(pad, isActive);
            const ptrKey = `${keyPrefix}_${pad.id}`;
            const isString4 = /^STRING\s*4$/i.test(pad.name.trim());
            return (
              <button
                key={pad.id}
                {...getPressProps(ptrKey, () => handlePadClick(pad), {
                  onLongPress: () => triggerPadLongPressEdit(pad),
                })}
                onContextMenu={(e) => e.preventDefault()}
                className={`relative ${padSizeClass} ${compactPad ? 'min-h-[30px] py-0.5 rounded-[9px] px-1' : 'min-h-[46px] sm:min-h-[50px] py-1 rounded-[12px] px-1.5'} flex items-center justify-center text-center active-press touch-pan-y ${getPadButtonClasses(pad, isActive)} ${isLocked ? 'opacity-75' : ''}`}
              >
                <span
                  className={`absolute ${compactPad ? 'top-1 start-1 w-1 h-1' : 'top-1.5 start-1.5 w-1.5 h-1.5'} rounded-full ${
                    isActive ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]' : 'bg-[#0B0D12]/45'
                  }`}
                />
                {isLocked && (
                  <Lock className="w-2.5 h-2.5 text-[#BAE6FD] shrink-0 me-0.5" />
                )}
                <span
                  className={`font-black text-center ${
                    isString4
                      ? `${compactPad ? 'text-[8.5px]' : 'text-[9.5px] sm:text-[10.5px]'} tracking-tight leading-none whitespace-nowrap`
                      : `${compactPad ? 'text-[9.5px]' : extraWide ? 'text-[11px] sm:text-xs' : btnFonts.title} tracking-normal leading-[1.15] line-clamp-2 break-words whitespace-normal`
                  } ${txtColor}`}
                >
                  {pad.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const render64StylesScrollGrid = (mode: 'landscape' | 'portrait', extraWide: boolean = false) => {
    const heightClass =
      mode === 'portrait'
        ? 'h-[300px] sm:h-[350px]'
        : 'flex-1 min-h-0';
    const isLand = mode === 'landscape';
    const compactPad = isLand && isCompactLandscape;
    const padSizeClass = mode === 'portrait' ? portraitBtnSize : landscapeBtnSize;
    const keyPrefix = mode === 'portrait' ? 'p_sty' : 'l_sty';

    return (
      <div
        ref={styleScrollRef}
        className={`overflow-y-auto touch-pan-y stage-smooth-surface ${heightClass} pr-0.5 ${compactPad ? 'space-y-1' : 'space-y-1.5'}`}
      >
        {STYLE_BANK_NUMBERS.map((bankNum) => {
          const bankPads = stylesPads.filter((p) => (p.page ?? 1) === bankNum);
          return (
            <div
              key={`sty_sec_${mode}_${bankNum}`}
              ref={(el) => {
                styleBankRefs.current[bankNum] = el;
              }}
              className={`grid grid-cols-4 ${compactPad ? 'gap-1' : 'gap-1.5'} touch-pan-y`}
            >
              {bankPads.map((pad) => {
                const isActive = activeStyleId === pad.id;
                const txtColor = getPadTextColor(pad, isActive);
                const ptrKey = `${keyPrefix}_${pad.id}`;
                return (
                  <button
                    key={pad.id}
                    {...getPressProps(ptrKey, () => handlePadClick(pad), {
                      onLongPress: () => triggerPadLongPressEdit(pad),
                    })}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`relative ${padSizeClass} ${compactPad ? 'min-h-[30px] py-0.5 rounded-[9px] px-1' : 'min-h-[46px] sm:min-h-[50px] py-1 rounded-[12px] px-1.5'} flex items-center justify-center text-center active-press touch-pan-y ${getPadButtonClasses(pad, isActive)}`}
                  >
                    <span
                      className={`absolute ${compactPad ? 'top-1 start-1 w-1 h-1' : 'top-1.5 start-1.5 w-1.5 h-1.5'} rounded-full ${
                        isActive ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                      }`}
                    />
                    <span className={`font-bold ${compactPad ? 'text-[9.5px]' : extraWide ? 'text-[11px] sm:text-xs' : btnFonts.title} tracking-normal leading-[1.15] line-clamp-2 break-words whitespace-normal w-full text-center ${txtColor}`}>
                      {pad.name}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className={`stage-smooth-surface touch-pan-y w-full select-none font-sans text-[#F8FAFC] antialiased tabular-nums ${
        effectiveIsLandscape
          ? `flex-1 min-h-0 h-full flex flex-col ${isCompactLandscape ? 'gap-0.5' : 'gap-1.5'}`
          : 'space-y-2'
      }`}
    >
      <input
        ref={albumFileInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        onChange={handleAlbumFilesSelected}
        className="hidden"
      />
      {/* Compact Single-Row Stage View Mode Switcher */}
      <div className={`grid grid-cols-3 gap-1 ${effectiveIsLandscape ? 'p-0.5 rounded-[8px]' : 'p-1 rounded-[12px]'} shrink-0 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_6px_18px_rgba(0,0,0,0.75)] touch-pan-y`}>
        <button
          type="button"
          {...getPressProps('stage_view_all', () => setStageViewMode('all'))}
          className={`${effectiveIsLandscape ? 'py-[2px] px-1.5 text-[10px] rounded-[6px]' : 'py-1.5 px-2 text-[11px] sm:text-xs rounded-[9px]'} font-bold flex items-center justify-center gap-1.5 active-press touch-pan-y ${
            stageViewMode === 'all'
              ? 'crystal-emerald-jewel-active text-white font-black'
              : 'bg-[#0D0E14] text-[#6EE7B7] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(52,211,153,0.12)]'
          }`}
        >
          <Sparkles className={`${effectiveIsLandscape ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
          <span className="truncate">{isAr ? 'الكل معاً' : 'All-in-One'}</span>
        </button>

        <button
          type="button"
          {...getPressProps('stage_view_sounds', () => setStageViewMode('sounds_scale'))}
          className={`${effectiveIsLandscape ? 'py-[2px] px-1.5 text-[10px] rounded-[6px]' : 'py-1.5 px-2 text-[11px] sm:text-xs rounded-[9px]'} font-bold flex items-center justify-center gap-1.5 active-press touch-pan-y ${
            stageViewMode === 'sounds_scale'
              ? 'hardware-keycap-gold-active text-[#000000] font-black'
              : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.12)]'
          }`}
        >
          <Music className={`${effectiveIsLandscape ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
          <span className="truncate">{isAr ? 'أصوات + تشريق' : 'Sounds + Scale'}</span>
        </button>

        <button
          type="button"
          {...getPressProps('stage_view_styles', () => setStageViewMode('styles_scale'))}
          className={`${effectiveIsLandscape ? 'py-[2px] px-1.5 text-[10px] rounded-[6px]' : 'py-1.5 px-2 text-[11px] sm:text-xs rounded-[9px]'} font-bold flex items-center justify-center gap-1.5 active-press touch-pan-y ${
            stageViewMode === 'styles_scale'
              ? 'crystal-sapphire-jewel-active text-white font-black'
              : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.12)]'
          }`}
        >
          <Radio className={`${effectiveIsLandscape ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
          <span className="truncate">{isAr ? 'إيقاعات + تشريق' : 'Styles + Scale'}</span>
        </button>
      </div>

      {effectiveIsLandscape ? (
        /* ========================================================================= */
        /* HORIZONTAL STAGE: Side-by-Side Layout with Compact Bottom-Right Tashreeq  */
        /* ========================================================================= */
        <div
          dir="ltr"
          className={`grid ${
            stageViewMode === 'all'
              ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.06fr)_minmax(0,1fr)]'
              : stageViewMode === 'sounds_scale'
              ? 'grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]'
              : 'grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]'
          } ${isCompactLandscape ? 'gap-1' : 'gap-2'} items-stretch flex-1 min-h-0 touch-pan-y`}
        >

          {/* SOUNDS COLUMN (Left in All-in-One and Sounds+Scale) */}
          {stageViewMode !== 'styles_scale' && (
          <div className={`h-full min-h-0 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[12px] ${isCompactLandscape ? 'p-1.5 gap-[3px]' : 'p-2 gap-1.5'} flex flex-col justify-between touch-pan-y`}>
            <div className="flex items-center justify-between shrink-0">
              <span className={`font-mono font-black text-[11px] sm:text-xs ${soundTheme.accentText} uppercase tracking-wider flex items-center gap-1`}>
                <Music className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${soundTheme.accentText}`} />
                <span>{isAr ? `الأصوات · ${activeSoundBank >= 14 ? `U${activeSoundBank - 13}` : `B${activeSoundBank}`}` : `SOUNDS · ${activeSoundBank >= 14 ? `U${activeSoundBank - 13}` : `B${activeSoundBank}`}`}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  {...getPressProps('l_auto_capture_snd', toggleAutoCapture)}
                  className={`px-1.5 py-[1px] rounded-md text-[9px] font-black flex items-center gap-1 transition-all touch-pan-y ${
                    isAutoCaptureArmed
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/70 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                      : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? 'التقاط ذكي من الأورغ (MSB / LSB / PC)' : 'Smart Auto-Capture from Keyboard'}
                >
                  <Crosshair className={`w-2.5 h-2.5 ${isAutoCaptureArmed ? 'animate-pulse text-emerald-300' : 'text-[#F5D061]'}`} />
                  <span>{isAr ? (isAutoCaptureArmed ? 'جاري الالتقاط...' : 'التقاط ذكي') : (isAutoCaptureArmed ? 'Listening...' : 'Auto-Capture')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsBankColorPickerOpen((prev) => !prev)}
                  className={`px-1.5 py-[1px] rounded-md text-[9px] font-bold flex items-center gap-1 transition-all ${
                    isBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك B${activeSoundBank}` : `Pick color for Bank B${activeSoundBank}`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      bankColors[activeSoundBank]
                        ? BANK_COLOR_PALETTE[bankColors[activeSoundBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <span className="text-[9.5px] sm:text-[10px] font-mono text-slate-400">
                  {activeBrand === 'yamaha'
                    ? `XG · Ch${channels.upper1 || 1}`
                    : keyboardMode === 'kronos'
                    ? 'Ch 1 · Prog'
                    : `Ch ${performanceChannel} · Perf`}
                </span>
              </div>
            </div>

            {isBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1 shrink-0">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeSoundBank}:` : `B${activeSoundBank} Color:`}
                </span>
                <div className="flex items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = bankColors[activeSoundBank] === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCustomBankColor(activeSoundBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {bankColors[activeSoundBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomBankColor(activeSoundBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 16 Sound Banks (B1-B13 + U1-U3) */}
            {renderSoundBankSelectorBars('l')}

            {/* Smooth Scrollable Sound Buttons per Bank */}
            {render64SoundsScrollGrid('landscape', stageViewMode === 'sounds_scale')}

            {/* STS 1 - 4 */}
            <div className="text-[9px] sm:text-[10px] flex items-center justify-between gap-1 font-mono shrink-0 touch-pan-y">
              {[1, 2, 3, 4].map(sts => {
                const ptrKey = `l_sts_${sts}`;
                return (
                <button
                  key={sts}
                  {...getPressProps(ptrKey, () => {
                    midiEngine.sendSTS(sts as any);
                    showToast(`STS ${sts}`);
                  })}
                  className={`flex-1 ${isCompactLandscape ? 'py-[3px] rounded-md' : 'py-1 rounded-lg'} bg-gradient-to-b from-[#14151C] to-[#08090D] hover:brightness-110 shadow-[inset_0_1px_0_rgba(245,208,97,0.18),0_4px_10px_rgba(0,0,0,0.7)] text-[#F5D061] font-bold text-center active-press touch-pan-y`}
                >
                  STS {sts}
                </button>
                );
              })}
            </div>
          </div>
          )}

          {/* STYLES COLUMN (Left in Styles+Scale, Right in All-in-One — rendered before Scale in Styles+Scale so Scale stays bottom-right) */}
          {stageViewMode === 'styles_scale' && (
          <div className={`h-full min-h-0 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[12px] ${isCompactLandscape ? 'p-1.5 gap-[3px]' : 'p-2 gap-1.5'} flex flex-col justify-between touch-pan-y`}>
            <div className="flex items-center justify-between shrink-0">
              <span className={`font-mono font-black text-[11px] sm:text-xs ${styleTheme.accentText} uppercase tracking-wider flex items-center gap-1`}>
                <Radio className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${styleTheme.accentText}`} />
                <span>{isAr ? `الإيقاعات · B${activeStyleBank}` : `STYLES · B${activeStyleBank}`}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  {...getPressProps('l_auto_capture_sty', toggleAutoCapture)}
                  className={`px-1.5 py-[1px] rounded-md text-[9px] font-black flex items-center gap-1 transition-all touch-pan-y ${
                    isAutoCaptureArmed
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/70 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                      : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? 'التقاط ذكي من الأورغ' : 'Smart Auto-Capture from Keyboard'}
                >
                  <Crosshair className={`w-2.5 h-2.5 ${isAutoCaptureArmed ? 'animate-pulse text-emerald-300' : 'text-[#7DD3FC]'}`} />
                  <span>{isAr ? (isAutoCaptureArmed ? 'جاري الالتقاط...' : 'التقاط ذكي') : (isAutoCaptureArmed ? 'Listening...' : 'Auto-Capture')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsStyleBankColorPickerOpen((prev) => !prev)}
                  className={`px-1.5 py-[1px] rounded-md text-[9px] font-bold flex items-center gap-1 transition-all ${
                    isStyleBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك الإيقاع B${activeStyleBank}` : `Pick color for Style Bank B${activeStyleBank}`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      styleBankColors[activeStyleBank]
                        ? BANK_COLOR_PALETTE[styleBankColors[activeStyleBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <button
                  {...getPressProps('l_start_stop_s', () => {
                    const next = !isPlayingRhythm;
                    setIsPlayingRhythm(next);
                    if (activeBrand === 'yamaha') {
                      sendYamahaStyleStartStop(next ? 'start' : 'stop', yamahaModel);
                    } else {
                      midiEngine.sendArrangerCommand(next ? 'start' : 'stop');
                    }
                  })}
                  className={`px-2.5 py-[2px] rounded-lg text-[10px] font-black flex items-center gap-1 active-press touch-pan-y text-white ${
                    isPlayingRhythm
                      ? 'crystal-ruby-jewel-active animate-pulse'
                      : 'crystal-emerald-jewel'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isPlayingRhythm ? 'bg-white' : 'bg-emerald-100'}`} />
                  {isPlayingRhythm ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                  <span>{isPlayingRhythm ? (isAr ? 'إيقاف' : 'STOP') : (isAr ? 'تشغيل' : 'START')}</span>
                </button>
              </div>
            </div>

            {isStyleBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1 shrink-0">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeStyleBank}:` : `B${activeStyleBank} Color:`}
                </span>
                <div className="flex items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = styleBankColors[activeStyleBank] === opt.id;
                    return (
                      <button
                        key={`l_sty_clr_s_${opt.id}`}
                        type="button"
                        onClick={() => setCustomStyleBankColor(activeStyleBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {styleBankColors[activeStyleBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomStyleBankColor(activeStyleBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Style Banks Jump Switcher (B1 - B8) */}
            <div className="grid grid-cols-8 gap-0.5 sm:gap-1 shrink-0 touch-pan-y">
              {STYLE_BANK_NUMBERS.map((bankNum) => {
                const isSelected = activeStyleBank === bankNum;
                const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
                const ptrKey = `l_sty_bs_${bankNum}`;
                return (
                  <button
                    key={`sty_bank_ls_${bankNum}`}
                    type="button"
                    {...getPressProps(ptrKey, () => jumpToStyleBank(bankNum))}
                    className={`relative py-[2px] sm:py-0.5 text-[9px] sm:text-[9.5px] rounded-md font-mono font-black active-press touch-pan-y ${
                      customStyleColor
                        ? isSelected
                          ? customStyleColor.tabActive
                          : customStyleColor.tabInactive
                        : isSelected
                        ? `${styleTheme.pillActive} font-black`
                        : 'hardware-keycap-dark text-slate-300 hover:text-white'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 end-0.5 w-1 h-1 rounded-full ${
                        isSelected
                          ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]'
                          : 'bg-slate-600/40'
                      }`}
                    />
                    B{bankNum}
                  </button>
                );
              })}
            </div>

            {/* Smooth Scrollable Style Buttons */}
            {render64StylesScrollGrid('landscape', true)}

            {/* Variations / Main A-D & Break */}
            <div className="text-[9px] sm:text-[10px] flex items-center justify-between gap-0.5 sm:gap-1 font-mono shrink-0 touch-pan-y">
              {([1, 2, 3, 4] as const).map(v => {
                const isVarActive = activeVariation === v;
                const varLabel = activeBrand === 'yamaha' ? ['A', 'B', 'C', 'D'][v - 1] : `V${v}`;
                const ptrKey = `l_vars_${v}`;
                return (
                  <button
                    key={v}
                    {...getPressProps(ptrKey, () => {
                      setActiveVariation(v);
                      if (activeBrand === 'yamaha') {
                        sendYamahaStyleControl('variation', v, yamahaModel);
                        showToast(`Main ${['A', 'B', 'C', 'D'][v - 1]}`);
                      } else {
                        midiEngine.sendStyleElement('variation', v);
                        showToast(`Variation ${v}`);
                      }
                    })}
                    className={`relative flex-1 ${isCompactLandscape ? 'py-[3px] rounded-md' : 'py-1 rounded-lg'} font-black text-center active-press touch-pan-y ${
                      isVarActive
                        ? 'crystal-sapphire-jewel-active text-[#FFFFFF]'
                        : 'crystal-sapphire-jewel text-sky-100'
                    }`}
                  >
                    {varLabel}
                  </button>
                );
              })}
              <button
                {...getPressProps('l_brks', () => {
                  if (activeBrand === 'yamaha') {
                    sendYamahaStyleControl('break', 1, yamahaModel);
                  } else {
                    midiEngine.sendStyleElement('break', 1);
                  }
                  showToast('Break');
                })}
                className={`px-2 sm:px-2.5 ${isCompactLandscape ? 'py-[3px] rounded-md' : 'py-1 rounded-lg'} crystal-cyan-jewel text-cyan-100 font-black text-center active-press touch-pan-y`}
              >
                {isAr ? 'بريك' : 'BRK'}
              </button>
            </div>
          </div>
          )}

          {/* SCALE BOX + CUSTOM PADS COLUMN (Two Independent Vertical Cards in All-in-One; Single Bottom-Right Card in Sounds+Scale & Styles+Scale) */}
          {stageViewMode === 'all' ? (
            <div className={`h-full min-h-0 flex flex-col ${isCompactLandscape ? 'gap-1' : 'gap-1.5'}`}>
              {/* 1. TOP INDEPENDENT SECTION: Dedicated Photo Album Frame (~15% shorter so bottom Scale Tuning expands) */}
              <div
                ref={landscapeAlbumSlotRef}
                className={`w-full basis-0 ${
                  isCompactLandscape ? 'flex-[31] min-h-[66px] p-1' : 'flex-[44] min-h-[120px] p-1.5'
                } bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[12px] flex flex-col overflow-hidden`}
              >
                <StagePhotoAlbumBox
                  images={albumImages}
                  currentIndex={albumIndex}
                  onChangeIndex={setAlbumIndex}
                  onAddImagesClick={triggerOpenAlbumPicker}
                  onDeleteCurrentImage={handleDeleteCurrentAlbumImage}
                  heightClass="flex-1 min-h-0"
                  compact={isCompactLandscape}
                  isAr={isAr}
                />
              </div>

              {/* 2. BOTTOM INDEPENDENT SECTION: Expanded Complete Scale Tuning + Piano Keys + P0-P7 + M1-M4 */}
              <div
                className={`w-full basis-0 ${
                  isCompactLandscape
                    ? 'flex-[69] min-h-[192px] p-1.5 space-y-[2px]'
                    : 'flex-[56] min-h-[260px] p-2 space-y-1.5'
                } bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[12px] flex flex-col overflow-y-auto stage-smooth-surface`}
              >
                {/* LCD Readout + Quick Send SysEx + Reset */}
                <div className={`bg-gradient-to-b from-[#0C0D12] to-[#06070A] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.65)] rounded-[8px] ${isCompactLandscape ? 'py-[2px] px-1.5' : 'py-1 px-2'} flex items-center justify-between gap-1 text-xs shrink-0`}>
                  <span className={`${isCompactLandscape ? 'text-[9.5px]' : 'text-[11px]'} ${theme.accentText} font-black truncate`}>
                    {getActiveMaqamLabel(activeTunedNotes, isAr)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'Tashreeq Sent')}
                      className="px-1.5 py-[1px] rounded bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[9px] font-bold flex items-center gap-0.5 shadow-sm"
                      title={isAr ? 'إعادة إرسال SysEx للكورج' : 'Send SysEx'}
                    >
                      <Send className="w-2.5 h-2.5" />
                    </button>
                    <button
                      onClick={resetTashreeq}
                      className="px-1.5 py-[1px] rounded bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[9px] font-black shadow-sm"
                      title={isAr ? 'تصفير التشريق' : 'Reset'}
                    >
                      0¢
                    </button>
                  </div>
                </div>

                {isSysExBlocked && (
                  <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2 py-1 text-[9px] text-red-100 space-y-1 shrink-0">
                    <div>
                      {isAr
                        ? 'صلاحية SysEx محجوبة في المتصفح. افتح الرابط مباشرة في متصفح يدعم Web MIDI واضغط «سماح».'
                        : 'SysEx is blocked by browser. Open directly in a Web MIDI browser and allow MIDI SysEx.'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={async () => {
                          const res = await midiEngine.initialize();
                          setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                          sendScaleAndToast(tunings, isAr ? 'تمت إعادة المحاولة وإرسال التشريق' : 'Retried & sent');
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#38BDF8] text-[#0B0D12] font-bold"
                      >
                        {isAr ? 'طلب صلاحية SysEx' : 'Allow SysEx'}
                      </button>
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(window.location.href).catch(() => {});
                          showToast(isAr ? 'تم نسخ الرابط' : 'URL copied');
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[#BAE6FD] shadow-sm font-bold"
                      >
                        {isAr ? 'نسخ الرابط' : 'Copy URL'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Dedicated 12-Key Blue & Black Scale Tuning Keyboard Expanded to Fill Gained Space */}
                {renderBlueBlackScaleKeys(
                  isCompactLandscape ? 'flex-1 min-h-[76px]' : 'flex-1 min-h-[128px]',
                  'h-[57%]',
                  isCompactLandscape
                )}

                {/* Ready Maqam Combos */}
                <div dir="ltr" className="grid grid-cols-5 gap-1 shrink-0 touch-pan-y">
                  {[
                    { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                    { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                    { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                    { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                    { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
                  ].map((c, idx) => {
                    const isLocked = !isPro && idx >= 2;
                    const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                    const ptrKey = `l_combo_${c.id}`;
                    return (
                      <button
                        key={c.id}
                        {...getPressProps(ptrKey, () => {
                          if (isLocked) {
                            onRequirePro(c.label);
                            return;
                          }
                          applyCombo(c.notes, c.label);
                        })}
                        className={`relative ${isCompactLandscape ? 'py-[2px] text-[7.5px]' : 'py-1 text-[9px]'} rounded-md font-mono font-black flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                          isLocked
                            ? 'bg-[#050507] text-neutral-500 opacity-75'
                            : isComboActive
                            ? theme.pillActive
                            : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                        }`}
                      >
                        {isLocked && <Lock className="w-2 h-2 text-[#38BDF8] shrink-0" />}
                        <span className="truncate">{c.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Memory P0 - P7 + SAVE */}
                <div dir="ltr" className="flex items-center gap-1 shrink-0 touch-pan-y">
                  <div className="grid grid-cols-8 gap-0.5 flex-1">
                    {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                      const isLocked = !canUseProFeature('preset_slots', isPro);
                      const ptrKey = `l_mem_${p}`;
                      return (
                        <button
                          key={p}
                          {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                          className={`${isCompactLandscape ? 'py-[2px] text-[7.5px]' : 'py-1 text-[9px]'} rounded font-mono font-bold flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                            isLocked
                              ? 'bg-[#050507] text-neutral-500'
                              : activeMemorySlot === p
                              ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                              : 'bg-[#0C0D12] text-slate-300'
                          }`}
                        >
                          <span>{p}</span>
                          {isLocked && <Lock className="w-1.5 h-1.5 text-[#38BDF8]" />}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    {...getPressProps('l_save_mem', saveMemorySlot)}
                    className={`${isCompactLandscape ? 'px-1.5 py-[2px] text-[7.5px]' : 'px-2 py-1 text-[9px]'} rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold flex items-center gap-0.5 shrink-0 touch-pan-y`}
                    title={isAr ? `حفظ التشريق في ${activeMemorySlot}` : `Save to ${activeMemorySlot}`}
                  >
                    {isPro ? <Save className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5 text-[#38BDF8]" />}
                    <span>{isAr ? 'حفظ' : 'SAVE'}</span>
                  </button>
                </div>

                {/* Quick Scale Presets (M1-M4 + Natural) */}
                {renderScalePresetsStrip(isCompactLandscape ? 'grid-cols-4' : 'grid-cols-2')}
              </div>
            </div>
          ) : (
            <div className="h-full min-h-0 flex flex-col justify-end">
              <div className={`w-full max-h-full bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[12px] ${isCompactLandscape ? 'p-1.5 space-y-[3px]' : 'p-2 space-y-1.5'} flex flex-col overflow-y-auto stage-smooth-surface`}>
                {/* LCD Readout + Quick Send/Reset + Photo Album Switcher */}
                <div className={`bg-gradient-to-b from-[#0C0D12] to-[#06070A] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.65)] rounded-[8px] ${isCompactLandscape ? 'py-[2px] px-1.5' : 'py-1 px-2'} flex items-center justify-between gap-1 text-xs shrink-0`}>
                  <span className={`${isCompactLandscape ? 'text-[9.5px]' : 'text-[11px]'} ${theme.accentText} font-black truncate`}>
                    {centerDisplayMode === 'album'
                      ? (isAr
                          ? `ألبوم الصور${albumImages.length > 0 ? ` (${Math.min(albumIndex + 1, albumImages.length)}/${albumImages.length})` : ''}`
                          : `Photo Album${albumImages.length > 0 ? ` (${Math.min(albumIndex + 1, albumImages.length)}/${albumImages.length})` : ''}`)
                      : getActiveMaqamLabel(activeTunedNotes, isAr)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={triggerOpenAlbumPicker}
                      className="px-1.5 py-[1px] rounded bg-[#F5D061]/20 hover:bg-[#F5D061]/35 text-[#F5D061] text-[9px] font-bold flex items-center gap-0.5 shadow-sm active-press"
                      title={isAr ? 'اختيار عدة صور من المعرض' : 'Select Multiple Photos'}
                    >
                      <span>🖼️</span>
                    </button>
                    {centerDisplayMode === 'album' && (
                      <button
                        type="button"
                        onClick={() => setTransparentScaleOnAlbum((prev) => !prev)}
                        className={`px-1.5 py-[1px] rounded text-[9px] font-black flex items-center gap-0.5 shadow-sm active-press ${
                          transparentScaleOnAlbum
                            ? 'bg-[#F5D061] text-[#050507]'
                            : 'bg-[#0D0E14] hover:bg-[#161822] text-[#F5D061] border border-[#F5D061]/35'
                        }`}
                        title={isAr ? 'تشريق شفاف فوق الصورة' : 'Transparent Scale Over Photo'}
                      >
                        <span>{isAr ? 'تشريق شفاف' : 'Transparent Scale'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCenterDisplayMode((prev) => (prev === 'album' ? 'scale' : 'album'))}
                      className={`px-1.5 py-[1px] rounded text-[9px] font-black flex items-center gap-0.5 shadow-sm active-press ${
                        centerDisplayMode === 'album'
                          ? 'bg-[#38BDF8] text-[#050507]'
                          : 'bg-[#0D0E14] hover:bg-[#161822] text-[#BAE6FD] border border-[#38BDF8]/30'
                      }`}
                      title={
                        centerDisplayMode === 'album'
                          ? (isAr ? 'العودة إلى لوحة التشريق' : 'Switch to Scale Keys')
                          : (isAr ? 'عرض ألبوم الصور' : 'View Photo Album')
                      }
                    >
                      <span>{centerDisplayMode === 'album' ? (isAr ? '🎹 تشريق' : '🎹 Scale') : (isAr ? 'ألبوم' : 'Album')}</span>
                    </button>
                    <button
                      onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'Tashreeq Sent')}
                      className="px-1.5 py-[1px] rounded bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[9px] font-bold flex items-center gap-0.5 shadow-sm"
                      title={isAr ? 'إعادة إرسال SysEx للكورج' : 'Send SysEx'}
                    >
                      <Send className="w-2.5 h-2.5" />
                    </button>
                    <button
                      onClick={resetTashreeq}
                      className="px-1.5 py-[1px] rounded bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[9px] font-black shadow-sm"
                      title={isAr ? 'تصفير التشريق' : 'Reset'}
                    >
                      0¢
                    </button>
                  </div>
                </div>

                {renderAlbumOpacityOverlayBar(isCompactLandscape)}

                {isSysExBlocked && (
                  <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2 py-1 text-[9px] text-red-100 space-y-1 shrink-0">
                    <div>
                      {isAr
                        ? 'صلاحية SysEx محجوبة في المتصفح. افتح الرابط مباشرة في متصفح يدعم Web MIDI واضغط «سماح».'
                        : 'SysEx is blocked by browser. Open directly in a Web MIDI browser and allow MIDI SysEx.'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={async () => {
                          const res = await midiEngine.initialize();
                          setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                          sendScaleAndToast(tunings, isAr ? 'تمت إعادة المحاولة وإرسال التشريق' : 'Retried & sent');
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#38BDF8] text-[#0B0D12] font-bold"
                      >
                        {isAr ? 'طلب صلاحية SysEx' : 'Allow SysEx'}
                      </button>
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(window.location.href).catch(() => {});
                          showToast(isAr ? 'تم نسخ الرابط' : 'URL copied');
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[#BAE6FD] shadow-sm font-bold"
                      >
                        {isAr ? 'نسخ الرابط' : 'Copy URL'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Compact 12-Key Blue & Black Scale Box OR Rectangular Swipe Photo Album (Exact Same Dimensions) */}
                <div ref={landscapeAlbumSlotRef} className="w-full shrink-0">
                  {centerDisplayMode === 'album' ? (
                    <StagePhotoAlbumBox
                      images={albumImages}
                      currentIndex={albumIndex}
                      onChangeIndex={setAlbumIndex}
                      onAddImagesClick={triggerOpenAlbumPicker}
                      onDeleteCurrentImage={handleDeleteCurrentAlbumImage}
                      heightClass={isCompactLandscape ? 'h-[94px]' : 'h-[138px] lg:h-[158px]'}
                      compact={isCompactLandscape}
                      isAr={isAr}
                      transparentScaleOverlay={
                        transparentScaleOnAlbum
                          ? renderBlueBlackScaleKeys(
                              'h-full',
                              'h-[58%]',
                              isCompactLandscape,
                              { opacity: albumScaleOpacity / 100 }
                            )
                          : undefined
                      }
                    />
                  ) : (
                    renderBlueBlackScaleKeys(
                      isCompactLandscape ? 'h-[94px]' : 'h-[138px] lg:h-[158px]',
                      'h-[58%]',
                      isCompactLandscape
                    )
                  )}
                </div>

                {/* Ready Maqam Combos */}
                <div dir="ltr" className="grid grid-cols-5 gap-1 shrink-0 touch-pan-y">
                  {[
                    { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                    { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                    { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                    { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                    { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
                  ].map((c, idx) => {
                    const isLocked = !isPro && idx >= 2;
                    const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                    const ptrKey = `l_combo_${c.id}`;
                    return (
                      <button
                        key={c.id}
                        {...getPressProps(ptrKey, () => {
                          if (isLocked) {
                            onRequirePro(c.label);
                            return;
                          }
                          applyCombo(c.notes, c.label);
                        })}
                        className={`relative ${isCompactLandscape ? 'py-[2px] text-[7.5px]' : 'py-1 text-[9px]'} rounded-md font-mono font-black flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                          isLocked
                            ? 'bg-[#050507] text-neutral-500 opacity-75'
                            : isComboActive
                            ? theme.pillActive
                            : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                        }`}
                      >
                        {isLocked && <Lock className="w-2 h-2 text-[#38BDF8] shrink-0" />}
                        <span className="truncate">{c.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Memory P0 - P7 + SAVE */}
                <div dir="ltr" className="flex items-center gap-1 shrink-0 touch-pan-y">
                  <div className="grid grid-cols-8 gap-0.5 flex-1">
                    {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                      const isLocked = !canUseProFeature('preset_slots', isPro);
                      const ptrKey = `l_mem_${p}`;
                      return (
                        <button
                          key={p}
                          {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                          className={`${isCompactLandscape ? 'py-[2px] text-[7.5px]' : 'py-1 text-[9px]'} rounded font-mono font-bold flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                            isLocked
                              ? 'bg-[#050507] text-neutral-500'
                              : activeMemorySlot === p
                              ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                              : 'bg-[#0C0D12] text-slate-300'
                          }`}
                        >
                          <span>{p}</span>
                          {isLocked && <Lock className="w-1.5 h-1.5 text-[#38BDF8]" />}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    {...getPressProps('l_save_mem', saveMemorySlot)}
                    className={`${isCompactLandscape ? 'px-1.5 py-[2px] text-[7.5px]' : 'px-2 py-1 text-[9px]'} rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold flex items-center gap-0.5 shrink-0 touch-pan-y`}
                    title={isAr ? `حفظ التشريق في ${activeMemorySlot}` : `Save to ${activeMemorySlot}`}
                  >
                    {isPro ? <Save className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5 text-[#38BDF8]" />}
                    <span>{isAr ? 'حفظ' : 'SAVE'}</span>
                  </button>
                </div>

                {/* Quick Scale Presets (M1-M4 + Natural) Directly Under Tashreeq Scale Box */}
                {renderScalePresetsStrip('grid-cols-2')}
              </div>
            </div>
          )}

          {/* STYLES COLUMN (Right in All-in-One) */}
          {stageViewMode === 'all' && (
          <div className={`h-full min-h-0 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[12px] ${isCompactLandscape ? 'p-1.5 gap-[3px]' : 'p-2 gap-1.5'} flex flex-col justify-between touch-pan-y`}>
            <div className="flex items-center justify-between shrink-0">
              <span className={`font-mono font-black text-[11px] sm:text-xs ${styleTheme.accentText} uppercase tracking-wider flex items-center gap-1`}>
                <Radio className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${styleTheme.accentText}`} />
                <span>{isAr ? `الإيقاعات · B${activeStyleBank}` : `STYLES · B${activeStyleBank}`}</span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setIsStyleBankColorPickerOpen((prev) => !prev)}
                  className={`px-1 py-[1px] rounded-md text-[9px] font-bold flex items-center gap-0.5 transition-all ${
                    isStyleBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك الإيقاع B${activeStyleBank}` : `Pick color for Style Bank B${activeStyleBank}`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      styleBankColors[activeStyleBank]
                        ? BANK_COLOR_PALETTE[styleBankColors[activeStyleBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <button
                  {...getPressProps('l_start_stop', () => {
                    const next = !isPlayingRhythm;
                    setIsPlayingRhythm(next);
                    if (activeBrand === 'yamaha') {
                      sendYamahaStyleStartStop(next ? 'start' : 'stop', yamahaModel);
                    } else {
                      midiEngine.sendArrangerCommand(next ? 'start' : 'stop');
                    }
                  })}
                  className={`px-2 py-[2px] rounded-lg text-[9.5px] sm:text-[10px] font-black flex items-center gap-1 active-press touch-pan-y text-white ${
                    isPlayingRhythm
                      ? 'crystal-ruby-jewel-active animate-pulse'
                      : 'crystal-emerald-jewel'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isPlayingRhythm ? 'bg-white' : 'bg-emerald-100'}`} />
                  {isPlayingRhythm ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                  <span>{isPlayingRhythm ? (isAr ? 'إيقاف' : 'STOP') : (isAr ? 'تشغيل' : 'START')}</span>
                </button>
              </div>
            </div>

            {isStyleBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1 shrink-0">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeStyleBank}:` : `B${activeStyleBank} Color:`}
                </span>
                <div className="flex items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = styleBankColors[activeStyleBank] === opt.id;
                    return (
                      <button
                        key={`l_sty_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomStyleBankColor(activeStyleBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {styleBankColors[activeStyleBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomStyleBankColor(activeStyleBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Style Banks Jump Switcher (B1 - B8) */}
            <div className="grid grid-cols-8 gap-0.5 sm:gap-1 shrink-0 touch-pan-y">
              {STYLE_BANK_NUMBERS.map((bankNum) => {
                const isSelected = activeStyleBank === bankNum;
                const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
                const ptrKey = `l_sty_b_${bankNum}`;
                return (
                  <button
                    key={`sty_bank_l_${bankNum}`}
                    type="button"
                    {...getPressProps(ptrKey, () => jumpToStyleBank(bankNum))}
                    className={`relative py-[2px] sm:py-0.5 text-[8.5px] sm:text-[9.5px] rounded-md font-mono font-black active-press touch-pan-y ${
                      customStyleColor
                        ? isSelected
                          ? customStyleColor.tabActive
                          : customStyleColor.tabInactive
                        : isSelected
                        ? `${styleTheme.pillActive} font-black`
                        : 'hardware-keycap-dark text-slate-300 hover:text-white'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 end-0.5 w-1 h-1 rounded-full ${
                        isSelected
                          ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]'
                          : 'bg-slate-600/40'
                      }`}
                    />
                    B{bankNum}
                  </button>
                );
              })}
            </div>

            {/* Smooth Scrollable 64 Style Buttons */}
            {render64StylesScrollGrid('landscape', false)}

            {/* Variations / Main A-D & Break */}
            <div className="text-[9px] sm:text-[10px] flex items-center justify-between gap-0.5 sm:gap-1 font-mono shrink-0 touch-pan-y">
              {([1, 2, 3, 4] as const).map(v => {
                const isVarActive = activeVariation === v;
                const varLabel = activeBrand === 'yamaha' ? ['A', 'B', 'C', 'D'][v - 1] : `V${v}`;
                const ptrKey = `l_var_${v}`;
                return (
                  <button
                    key={v}
                    {...getPressProps(ptrKey, () => {
                      setActiveVariation(v);
                      if (activeBrand === 'yamaha') {
                        sendYamahaStyleControl('variation', v, yamahaModel);
                        showToast(`Main ${['A', 'B', 'C', 'D'][v - 1]}`);
                      } else {
                        midiEngine.sendStyleElement('variation', v);
                        showToast(`Variation ${v}`);
                      }
                    })}
                    className={`relative flex-1 ${isCompactLandscape ? 'py-[3px] rounded-md' : 'py-1 rounded-lg'} font-black text-center active-press touch-pan-y ${
                      isVarActive
                        ? 'crystal-sapphire-jewel-active text-[#FFFFFF]'
                        : 'crystal-sapphire-jewel text-sky-100'
                    }`}
                  >
                    {varLabel}
                  </button>
                );
              })}
              <button
                {...getPressProps('l_brk', () => {
                  if (activeBrand === 'yamaha') {
                    sendYamahaStyleControl('break', 1, yamahaModel);
                  } else {
                    midiEngine.sendStyleElement('break', 1);
                  }
                  showToast('Break');
                })}
                className={`px-1.5 sm:px-2.5 ${isCompactLandscape ? 'py-[3px] rounded-md' : 'py-1 rounded-lg'} crystal-cyan-jewel text-cyan-100 font-black text-center active-press touch-pan-y`}
              >
                {isAr ? 'بريك' : 'BRK'}
              </button>
            </div>
          </div>
          )}

        </div>
      ) : (
        /* ========================================================================= */
        /* VERTICAL PORTRAIT VIEW: Controlled cleanly by the unified Top Switcher    */
        /* ========================================================================= */
        <div className="space-y-2.5 w-full touch-pan-y">

          {/* Sound / Style Button Matrix */}
          <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[14px] p-2.5 sm:p-3 space-y-2 touch-pan-y">

            <div className="flex items-center justify-between text-xs pb-1">
              <span className="font-bold text-[#F8FAFC] flex items-center gap-1.5">
                {stageViewMode === 'sounds_scale' ? (
                  <>
                    <Music className={`w-3.5 h-3.5 ${soundTheme.accentText}`} />
                    <span className={soundTheme.accentText}>{isAr ? `الأصوات · ${activeSoundBank >= 14 ? `U${activeSoundBank - 13}` : `B${activeSoundBank}`}` : `Sounds · ${activeSoundBank >= 14 ? `U${activeSoundBank - 13}` : `B${activeSoundBank}`}`}</span>
                  </>
                ) : stageViewMode === 'styles_scale' ? (
                  <>
                    <Radio className={`w-3.5 h-3.5 ${styleTheme.accentText}`} />
                    <span className={styleTheme.accentText}>{isAr ? `الإيقاعات · B${activeStyleBank}` : `Styles · B${activeStyleBank}`}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className={`w-3.5 h-3.5 ${theme.secondaryAccentText}`} />
                    <span>{isAr ? 'الأصوات والإيقاعات' : 'Sounds & Styles'}</span>
                  </>
                )}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  {...getPressProps('p_auto_capture', toggleAutoCapture)}
                  className={`px-2 py-1 rounded-md text-[10px] font-black flex items-center gap-1 transition-all touch-pan-y ${
                    isAutoCaptureArmed
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/70 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
                      : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? 'التقاط ذكي من الأورغ (MSB / LSB / PC)' : 'Smart Auto-Capture from Keyboard'}
                >
                  <Crosshair className={`w-3 h-3 ${isAutoCaptureArmed ? 'animate-pulse text-emerald-300' : 'text-[#F5D061]'}`} />
                  <span>{isAr ? (isAutoCaptureArmed ? 'جاري الالتقاط...' : 'التقاط ذكي') : (isAutoCaptureArmed ? 'Listening...' : 'Auto-Capture')}</span>
                </button>
                {(stageViewMode === 'sounds_scale' || stageViewMode === 'all') && (
                  <button
                    type="button"
                    {...getPressProps('p_color_picker', () =>
                      setIsBankColorPickerOpen((prev) => !prev)
                    )}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all touch-pan-y ${
                      isBankColorPickerOpen
                        ? 'crystal-sapphire-jewel-active text-white'
                        : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                    }`}
                    title={isAr ? `تلوين بنك الأصوات B${activeSoundBank}` : `Color Sound Bank B${activeSoundBank}`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                        bankColors[activeSoundBank]
                          ? BANK_COLOR_PALETTE[bankColors[activeSoundBank]].dotClass
                          : 'bg-[#F5D061]'
                      }`}
                    />
                    <Palette className="w-3 h-3" />
                    <span className="hidden sm:inline">{isAr ? 'لون الصوت' : 'Sound Color'}</span>
                  </button>
                )}

                {(stageViewMode === 'styles_scale' || stageViewMode === 'all') && (
                  <button
                    type="button"
                    {...getPressProps('p_sty_color_picker', () =>
                      setIsStyleBankColorPickerOpen((prev) => !prev)
                    )}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all touch-pan-y ${
                      isStyleBankColorPickerOpen
                        ? 'crystal-sapphire-jewel-active text-white'
                        : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                    }`}
                    title={isAr ? `تلوين بنك الإيقاع B${activeStyleBank}` : `Color Style Bank B${activeStyleBank}`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                        styleBankColors[activeStyleBank]
                          ? BANK_COLOR_PALETTE[styleBankColors[activeStyleBank]].dotClass
                          : 'bg-[#38BDF8]'
                      }`}
                    />
                    <Palette className="w-3 h-3" />
                    <span className="hidden sm:inline">{isAr ? 'لون الإيقاع' : 'Style Color'}</span>
                  </button>
                )}

                {(stageViewMode === 'styles_scale' || stageViewMode === 'all') && (
                  <button
                    {...getPressProps('p_start_stop', () => {
                      const next = !isPlayingRhythm;
                      setIsPlayingRhythm(next);
                      if (activeBrand === 'yamaha') {
                        sendYamahaStyleStartStop(next ? 'start' : 'stop', yamahaModel);
                      } else {
                        midiEngine.sendArrangerCommand(next ? 'start' : 'stop');
                      }
                    })}
                    className={`px-3 py-1 rounded-lg text-[11px] font-black flex items-center gap-1.5 active-press touch-pan-y text-white ${
                      isPlayingRhythm
                        ? 'crystal-ruby-jewel-active animate-pulse'
                        : 'crystal-emerald-jewel'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${isPlayingRhythm ? 'bg-white' : 'bg-emerald-100'}`} />
                    {isPlayingRhythm ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                    <span>{isPlayingRhythm ? (isAr ? 'إيقاف' : 'STOP') : (isAr ? 'تشغيل' : 'START')}</span>
                  </button>
                )}
              </div>
            </div>

            {isBankColorPickerOpen && (stageViewMode === 'sounds_scale' || stageViewMode === 'all') && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2">
                <span className="text-[11px] font-bold text-slate-200">
                  {isAr ? `لون بنك الأصوات B${activeSoundBank}:` : `Sound Bank B${activeSoundBank} Color:`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = bankColors[activeSoundBank] === opt.id;
                    return (
                      <button
                        key={`p_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomBankColor(activeSoundBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-5 h-5 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {bankColors[activeSoundBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomBankColor(activeSoundBank, null)}
                      className="px-2 py-0.5 rounded bg-[#0D0E14] text-[10px] font-bold text-slate-300 hover:text-white shadow-sm"
                    >
                      {isAr ? 'افتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {isStyleBankColorPickerOpen && (stageViewMode === 'styles_scale' || stageViewMode === 'all') && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2">
                <span className="text-[11px] font-bold text-slate-200">
                  {isAr ? `لون بنك الإيقاعات B${activeStyleBank}:` : `Style Bank B${activeStyleBank} Color:`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = styleBankColors[activeStyleBank] === opt.id;
                    return (
                      <button
                        key={`p_sty_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomStyleBankColor(activeStyleBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-5 h-5 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {styleBankColors[activeStyleBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomStyleBankColor(activeStyleBank, null)}
                      className="px-2 py-0.5 rounded bg-[#0D0E14] text-[10px] font-bold text-slate-300 hover:text-white shadow-sm"
                    >
                      {isAr ? 'افتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Bank Switcher Bar(s) in Portrait Mode */}
            {stageViewMode === 'sounds_scale' && renderSoundBankSelectorBars('p')}

            {stageViewMode === 'styles_scale' && (
              <div dir="ltr" className="grid grid-cols-8 gap-1 touch-pan-y">
                {STYLE_BANK_NUMBERS.map((bankNum) => {
                  const isSelected = activeStyleBank === bankNum;
                  const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
                  return (
                    <button
                      key={`p_sty_bank_${bankNum}`}
                      type="button"
                      {...getPressProps(`p_sty_bank_${bankNum}`, () => jumpToStyleBank(bankNum))}
                      className={`relative py-1.5 rounded-lg font-mono font-black text-[11px] active-press touch-pan-y ${
                        customStyleColor
                          ? isSelected
                            ? customStyleColor.tabActive
                            : customStyleColor.tabInactive
                          : isSelected
                          ? `${styleTheme.pillActive} font-black`
                          : 'hardware-keycap-dark text-slate-300 hover:text-white'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                          isSelected
                            ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]'
                            : 'bg-slate-600/40'
                        }`}
                      />
                      B{bankNum}
                    </button>
                  );
                })}
              </div>
            )}

            {stageViewMode === 'all' && (
              <div className="space-y-1.5 touch-pan-y">
                {renderSoundBankSelectorBars('all')}
                <div dir="ltr" className="flex items-center gap-1 touch-pan-y">
                  <span className={`text-[9px] font-black px-1 ${styleTheme.accentText}`}>STY</span>
                  <div className="grid grid-cols-8 gap-0.5 flex-1">
                    {STYLE_BANK_NUMBERS.map((b) => {
                      const customStyleColor = styleBankColors[b] ? BANK_COLOR_PALETTE[styleBankColors[b]] : null;
                      const isSel = activeStyleBank === b;
                      return (
                        <button
                          key={`all_sty_b_${b}`}
                          type="button"
                          {...getPressProps(`all_sty_b_${b}`, () => jumpToStyleBank(b))}
                          className={`relative py-0.5 rounded font-mono font-black text-[9px] active-press touch-pan-y ${
                            customStyleColor
                              ? isSel
                                ? customStyleColor.tabActive
                                : customStyleColor.tabInactive
                              : isSel
                              ? styleTheme.pillActive
                              : 'hardware-keycap-dark text-slate-300'
                          }`}
                        >
                          B{b}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {stageViewMode === 'sounds_scale' && render64SoundsScrollGrid('portrait', true)}
            {stageViewMode === 'styles_scale' && render64StylesScrollGrid('portrait', true)}
            {stageViewMode === 'all' && (
              <div
                ref={soundScrollRef}
                className="overflow-y-auto touch-pan-y stage-smooth-surface h-[290px] sm:h-[340px] pr-0.5 space-y-2.5"
              >
                <div
                  ref={(el) => {
                    soundBankRefs.current[activeSoundBank] = el;
                  }}
                  className="grid grid-cols-4 gap-1.5 touch-pan-y"
                >
                  {soundsPads
                    .filter((p) => (p.page ?? 1) === activeSoundBank)
                    .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0))
                    .map((pad) => {
                      const slotNum = (pad.slotIndex ?? 0) + 1;
                      const tierIdx = activeSoundBank === 1 && slotNum <= 8 ? slotNum - 1 : 99 + slotNum;
                      const isLocked = !isSoundIndexUnlocked(tierIdx, isPro);
                      const isCurrent = activeSoundId === pad.id;
                      const txtColor = getPadTextColor(pad, isCurrent);
                      const ptrKey = `p_all_${pad.id}`;
                      const isString4 = /^STRING\s*4$/i.test(pad.name.trim());
                      return (
                        <button
                          key={pad.id}
                          {...getPressProps(ptrKey, () => handlePadClick(pad), {
                            onLongPress: () => triggerPadLongPressEdit(pad),
                          })}
                          onContextMenu={(e) => e.preventDefault()}
                          className={`relative ${portraitBtnSize} min-h-[46px] sm:min-h-[50px] py-1 rounded-[12px] flex items-center justify-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isCurrent)} ${isLocked ? 'opacity-75' : ''}`}
                        >
                          <span
                            className={`absolute top-1.5 start-1.5 w-1.5 h-1.5 rounded-full ${
                              isCurrent ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                            }`}
                          />
                          {isLocked && (
                            <Lock className="w-2.5 h-2.5 text-[#BAE6FD] shrink-0 me-0.5" />
                          )}
                          <span
                            className={`font-bold text-center ${
                              isString4
                                ? 'text-[9.5px] sm:text-[10.5px] tracking-tight leading-none whitespace-nowrap'
                                : `${btnFonts.title} tracking-normal leading-[1.15] line-clamp-2 break-words whitespace-normal`
                            } ${txtColor}`}
                          >
                            {pad.name}
                          </span>
                        </button>
                      );
                    })}
                </div>

                <div ref={styleScrollRef} className="space-y-1.5 pt-1">
                  {STYLE_BANK_NUMBERS.map((bankNum) => {
                    const bankStyles = stylesPads.filter((p) => (p.page ?? 1) === bankNum);
                    return (
                      <div
                        key={`all_sty_sec_${bankNum}`}
                        ref={(el) => {
                          styleBankRefs.current[bankNum] = el;
                        }}
                        className="grid grid-cols-4 gap-1.5 touch-pan-y"
                      >
                        {bankStyles.map((pad) => {
                          const isCurrent = activeStyleId === pad.id;
                          const txtColor = getPadTextColor(pad, isCurrent);
                          const ptrKey = `p_all_${pad.id}`;
                          return (
                            <button
                              key={pad.id}
                              {...getPressProps(ptrKey, () => handlePadClick(pad), {
                                onLongPress: () => triggerPadLongPressEdit(pad),
                              })}
                              onContextMenu={(e) => e.preventDefault()}
                              className={`relative ${portraitBtnSize} min-h-[46px] sm:min-h-[50px] py-1 rounded-[12px] flex items-center justify-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isCurrent)}`}
                            >
                              <span
                                className={`absolute top-1.5 start-1.5 w-1.5 h-1.5 rounded-full ${
                                  isCurrent ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                                }`}
                              />
                              <span className={`font-bold ${btnFonts.title} tracking-normal leading-[1.15] line-clamp-2 break-words whitespace-normal w-full text-center ${txtColor}`}>
                                {pad.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

          </div>

          {/* Blue/Black Scale Box + Custom Pads Directly Under It (Portrait View) */}
          <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[14px] p-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-1">
              <span className={`font-black ${theme.accentText} text-xs sm:text-sm truncate`}>
                {centerDisplayMode === 'album'
                  ? (isAr
                      ? `ألبوم الصور${albumImages.length > 0 ? ` (${Math.min(albumIndex + 1, albumImages.length)}/${albumImages.length})` : ''}`
                      : `Photo Album${albumImages.length > 0 ? ` (${Math.min(albumIndex + 1, albumImages.length)}/${albumImages.length})` : ''}`)
                  : getActiveMaqamLabel(activeTunedNotes, isAr)}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={triggerOpenAlbumPicker}
                  className="px-2 py-1 rounded-lg bg-[#F5D061]/20 hover:bg-[#F5D061]/35 text-[#F5D061] text-[11px] font-bold flex items-center gap-1 active:scale-95 shadow-sm"
                  title={isAr ? 'اختيار عدة صور من المعرض' : 'Select Multiple Photos'}
                >
                  <span>🖼️</span>
                </button>
                {centerDisplayMode === 'album' && (
                  <button
                    type="button"
                    onClick={() => setTransparentScaleOnAlbum((prev) => !prev)}
                    className={`px-2 py-1 rounded-lg text-[10.5px] font-black flex items-center gap-1 active:scale-95 shadow-sm ${
                      transparentScaleOnAlbum
                        ? 'bg-[#F5D061] text-[#050507]'
                        : 'bg-[#0D0E14] hover:bg-[#161822] text-[#F5D061] border border-[#F5D061]/35'
                    }`}
                    title={isAr ? 'تشريق شفاف فوق الصورة' : 'Transparent Scale Over Photo'}
                  >
                    <span>{isAr ? 'تشريق شفاف' : 'Transparent Scale'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCenterDisplayMode((prev) => (prev === 'album' ? 'scale' : 'album'))}
                  className={`px-2 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 active:scale-95 shadow-sm ${
                    centerDisplayMode === 'album'
                      ? 'bg-[#38BDF8] text-[#050507]'
                      : 'bg-[#0D0E14] hover:bg-[#161822] text-[#BAE6FD] border border-[#38BDF8]/30'
                  }`}
                  title={
                    centerDisplayMode === 'album'
                      ? (isAr ? 'العودة إلى لوحة التشريق' : 'Switch to Scale Keys')
                      : (isAr ? 'عرض ألبوم الصور' : 'View Photo Album')
                  }
                >
                  <span>{centerDisplayMode === 'album' ? (isAr ? '🎹 تشريق' : '🎹 Scale') : (isAr ? 'ألبوم' : 'Album')}</span>
                </button>
                <button
                  onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'SysEx Sent')}
                  className="px-2 py-1 rounded-lg bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[11px] font-bold flex items-center gap-1 active:scale-95 shadow-sm"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'إرسال' : 'Send'}</span>
                </button>
                <button
                  onClick={resetTashreeq}
                  className="px-2 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 shadow-sm"
                  title={isAr ? 'تصفير التشريق' : 'Reset'}
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>

            {renderAlbumOpacityOverlayBar(false)}

            {isSysExBlocked && (
              <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2.5 py-1.5 text-[10px] text-red-100 leading-relaxed space-y-1">
                <div>
                  {isAr
                    ? 'صلاحية SysEx محجوبة في المتصفح. افتح التطبيق مباشرة في متصفح يدعم Web MIDI واسمح بالتحكم في أجهزة MIDI.'
                    : 'Browser blocked SysEx permission. Open the standalone URL in a Web MIDI browser and allow MIDI control.'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={async () => {
                      const res = await midiEngine.initialize();
                      setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                      sendScaleAndToast(tunings, isAr ? 'تم تفعيل SysEx وإرسال التشريق!' : 'SysEx enabled & sent!');
                    }}
                    className="px-2 py-1 rounded bg-[#38BDF8] text-[#0B0D12] font-bold text-[10px]"
                  >
                    {isAr ? 'طلب صلاحية SysEx الآن' : 'Request SysEx Now'}
                  </button>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(window.location.href).catch(() => {});
                      showToast(isAr ? 'تم نسخ الرابط' : 'URL copied');
                    }}
                    className="px-2 py-1 rounded bg-[#0D0E14] text-[#BAE6FD] shadow-sm font-bold text-[10px]"
                  >
                    {isAr ? 'نسخ الرابط' : 'Copy URL'}
                  </button>
                </div>
              </div>
            )}

            {/* Vertical Mode Blue & Black Scale Box OR Rectangular Swipe Photo Album (Exact Same Dimensions) */}
            <div ref={portraitAlbumSlotRef} className="w-full shrink-0">
              {centerDisplayMode === 'album' ? (
                <StagePhotoAlbumBox
                  images={albumImages}
                  currentIndex={albumIndex}
                  onChangeIndex={setAlbumIndex}
                  onAddImagesClick={triggerOpenAlbumPicker}
                  onDeleteCurrentImage={handleDeleteCurrentAlbumImage}
                  heightClass="h-36 sm:h-40"
                  isAr={isAr}
                  transparentScaleOverlay={
                    transparentScaleOnAlbum
                      ? renderBlueBlackScaleKeys(
                          'h-full',
                          'h-[58%]',
                          false,
                          { opacity: albumScaleOpacity / 100 }
                        )
                      : undefined
                  }
                />
              ) : (
                renderBlueBlackScaleKeys('h-36 sm:h-40', 'h-[58%]')
              )}
            </div>

            {/* Combos */}
            <div dir="ltr" className="grid grid-cols-5 gap-1 touch-pan-y">
              {[
                { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
              ].map((c, idx) => {
                const isLocked = !isPro && idx >= 2;
                const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                const ptrKey = `p_combo_${c.id}`;
                return (
                  <button
                    key={c.id}
                    {...getPressProps(ptrKey, () => {
                      if (isLocked) {
                        onRequirePro(c.label);
                        return;
                      }
                      applyCombo(c.notes, c.label);
                    })}
                    className={`py-1 rounded-lg font-mono font-black text-[10px] sm:text-[11px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                      isLocked
                        ? 'bg-[#050507] text-neutral-500 opacity-75'
                        : isComboActive
                        ? theme.pillActive
                        : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                    }`}
                  >
                    {isLocked && <Lock className="w-2.5 h-2.5 text-[#38BDF8] shrink-0" />}
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Quick Memory Slots P0 - P7 + SAVE */}
            <div dir="ltr" className="flex items-center gap-1 touch-pan-y">
              <div className="grid grid-cols-8 gap-1 flex-1">
                {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                  const isLocked = !canUseProFeature('preset_slots', isPro);
                  const ptrKey = `p_mem_${p}`;
                  return (
                    <button
                      key={p}
                      {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                      className={`py-1 rounded font-mono font-bold text-[10px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                        isLocked
                          ? 'bg-[#050507] text-neutral-500'
                          : activeMemorySlot === p
                          ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                          : 'bg-[#0C0D12] text-slate-300'
                      }`}
                    >
                      <span>{p}</span>
                      {isLocked && <Lock className="w-2 h-2 text-[#38BDF8]" />}
                    </button>
                  );
                })}
              </div>
              <button
                {...getPressProps('p_save_mem', saveMemorySlot)}
                className="px-2.5 py-1 rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold text-[10px] flex items-center gap-1 shrink-0 touch-pan-y"
              >
                {isPro ? <Save className="w-3 h-3" /> : <Lock className="w-3 h-3 text-[#38BDF8]" />}
                <span>{isAr ? 'حفظ' : 'SAVE'}</span>
              </button>
            </div>

            {/* Quick Scale Presets (M1-M4 + Natural) Directly Under Tashreeq Box */}
            {renderScalePresetsStrip('grid-cols-4')}

          </div>

        </div>
      )}

      {/* Custom Button Editor Modal */}
      {editingPad && (() => {
        const bankNum = clampBankNumber(editingPad.bankNumber ?? editingPad.lsb, 0);
        const perfNum = clampPerfNumber(
          editingPad.performanceNumber ?? (typeof editingPad.pc === 'number' ? editingPad.pc + 1 : 1),
          1
        );
        const currentOctave = clampOctave(editingPad.octave);
        const currentPerfCh = 16;

        const updatePerformanceFields = (nextBank: number, nextPerf: number) => {
          const b = clampBankNumber(nextBank, 0);
          const p = clampPerfNumber(nextPerf, 1);
          setEditingPad({
            ...editingPad,
            channel: 16,
            msb: 1,
            lsb: b,
            pc: p - 1,
            bankNumber: b,
            performanceNumber: p,
            capturedRaw: undefined,
          });
        };

        return (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2.5 sm:p-4">
          <div dir={isAr ? 'rtl' : 'ltr'} className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-xl w-full max-h-[92vh] overflow-y-auto touch-pan-y shadow-[0_24px_60px_rgba(0,0,0,0.96)] space-y-3.5">

            <div className="flex items-center justify-between pb-2">
              <h3 className="font-bold text-[#F0F6FC] text-base flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#38BDF8]" />
                <span>
                  {editingPad.type === 'sound'
                    ? (isAr ? `تعديل الصوت (Performance · Ch ${currentPerfCh})` : `Edit Sound Performance (Ch ${currentPerfCh})`)
                    : (isAr ? 'تعديل زر الإيقاع' : 'Edit STYLE Button')}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* In-Modal Smart Auto-Capture Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] border border-emerald-500/25 rounded-xl px-3 py-2">
              <div className="text-[11px] text-slate-300 min-w-0">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <Crosshair className={`w-3.5 h-3.5 ${isAutoCaptureArmed ? 'animate-pulse' : ''}`} />
                  <span>
                    {isAr
                      ? (isAutoCaptureArmed ? 'اضغط الصوت أو الإيقاع من الأورغ الآن...' : 'التقاط ذكي من الأورغ (MSB / LSB / PC)')
                      : (isAutoCaptureArmed ? 'Press any Sound or Style on keyboard now...' : 'Smart Auto-Capture from Keyboard')}
                  </span>
                </div>
                {lastCapturedMidi && (
                  <div dir="ltr" className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                    RX: Ch {lastCapturedMidi.channel} · {lastCapturedMidi.kind === 'program_change'
                      ? `MSB ${lastCapturedMidi.msb} · LSB ${lastCapturedMidi.lsb} · PC ${lastCapturedMidi.pc}${lastCapturedMidi.resolvedName ? ` (${lastCapturedMidi.resolvedName})` : ''}`
                      : lastCapturedMidi.rawHex}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={toggleAutoCapture}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all shrink-0 ${
                  isAutoCaptureArmed
                    ? 'bg-emerald-400 text-[#050507] shadow-[0_0_12px_rgba(52,211,153,0.5)]'
                    : 'bg-[#0D0E14] text-emerald-300 border border-emerald-500/40 hover:bg-emerald-950/50'
                }`}
              >
                {isAutoCaptureArmed
                  ? (isAr ? 'إيقاف الالتقاط' : 'Stop Capture')
                  : (isAr ? 'التقاط من الأورغ' : 'Capture from Organ')}
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {editingPad.type === 'sound'
                    ? (isAr ? 'اسم الصوت / البيرفورمانس:' : 'Button / Performance Name:')
                    : (isAr ? 'الاسم المعروض على الزر:' : 'Button Name:')}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={editingPad.name}
                  onChange={(e) => setEditingPad({ ...editingPad, name: e.target.value })}
                  placeholder={
                    editingPad.type === 'sound'
                      ? (isAr ? 'مثال: قانون، عود، سترينغز...' : 'Strings, Oud, Qanun...')
                      : (isAr ? 'مثال: صعيدي، مقسوم، لف...' : 'Saidi, Maqsoum, Laff...')
                  }
                  className="w-full bg-[#050507] text-[#F0F6FC] font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                />
                {editingPad.capturedRaw && editingPad.type === 'sound' && (
                  <div dir="ltr" className="mt-1.5 px-2.5 py-1 rounded-lg bg-[#0B1220] border border-[#38BDF8]/30 text-[10px] font-mono text-[#7DD3FC] flex items-center justify-between gap-2">
                    <span>
                      Captured Raw: Ch {editingPad.capturedRaw.channel} · MSB {editingPad.capturedRaw.msb} · LSB {editingPad.capturedRaw.lsb} · PC {editingPad.capturedRaw.pc}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingPad({ ...editingPad, capturedRaw: undefined })}
                      className="text-slate-400 hover:text-white underline shrink-0"
                    >
                      {isAr ? 'تحويل لقناة 16 (Perf)' : 'Use Ch 16 Perf'}
                    </button>
                  </div>
                )}
                {/* Quick Oriental / Western One-Tap Name Tags */}
                <div className="mt-2 bg-[#050507] rounded-lg p-2 space-y-1.5 border border-white/5">
                  <div className="text-[10px] font-bold text-[#F5D061] flex items-center gap-1">
                    <Tag className="w-3 h-3" />
                    <span>{isAr ? 'تسمية سريعة بنقرة واحدة (أصوات وإيقاعات شرقية وغربية):' : 'One-Tap Quick Oriental / Western Names:'}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_ORIENTAL_WESTERN_TAGS.map((tag) => {
                      const label = isAr ? tag.labelAr : tag.labelEn;
                      const isPicked = editingPad.name.trim() === label;
                      return (
                        <button
                          key={`modal_tag_${tag.labelEn}`}
                          type="button"
                          onClick={() => setEditingPad({ ...editingPad, name: label })}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all ${
                            isPicked
                              ? 'bg-[#F5D061] text-[#050507]'
                              : tag.category === 'sound'
                              ? 'bg-[#10121A] text-amber-200 hover:bg-[#191C28] border border-[#F5D061]/20'
                              : 'bg-[#0C141D] text-sky-200 hover:bg-[#132030] border border-[#38BDF8]/20'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {editingPad.type === 'sound' ? (
                <div className="space-y-3 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3.5">
                  <div>
                    <label className="text-neutral-300 font-bold block mb-1.5">
                      {isAr ? 'رقم البنك (0 – 15):' : 'Bank Number (0 – 15):'}
                    </label>
                    <div dir="ltr" className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum - 1, perfNum)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={bankNum}
                        onChange={(e) => updatePerformanceFields(clampBankNumber(e.target.value, 0), perfNum)}
                        className="flex-1 h-11 bg-[#0D0E14] text-[#38BDF8] font-mono font-black text-base text-center rounded-xl shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                      />
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum + 1, perfNum)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-neutral-300 font-bold">
                        {isAr ? 'رقم البيرفورمانس (1 – 40):' : 'Performance Number (1 – 40):'}
                      </label>
                      <span dir="ltr" className="font-mono text-[11px] font-bold text-slate-400">
                        {keyboardMode === 'kronos'
                          ? `Kronos Ch 1 · PC ${perfNum - 1}`
                          : `Ch ${currentPerfCh} · PC ${perfNum - 1}`}
                      </span>
                    </div>
                    <div dir="ltr" className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum, perfNum - 1)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        value={perfNum}
                        onChange={(e) => updatePerformanceFields(bankNum, clampPerfNumber(e.target.value, 1))}
                        className="flex-1 h-11 bg-[#0D0E14] text-[#BAE6FD] font-mono font-black text-base text-center rounded-xl shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                      />
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum, perfNum + 1)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Per-Sound Octave (-2 / -1 / 0 / +1 / +2) + Performance Channel */}
                  <div className="pt-2 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-neutral-200 font-bold">
                        {isAr ? 'أوكتاف الصوت (Octave):' : 'Sound Octave (RPN Coarse):'}
                      </label>
                      <span dir="ltr" className="font-mono text-[11px] font-black text-[#BAE6FD]">
                        {currentOctave === 0 ? '0 (Normal)' : currentOctave > 0 ? `+${currentOctave} Oct` : `${currentOctave} Oct`}
                      </span>
                    </div>
                    <div dir="ltr" className="grid grid-cols-5 gap-1.5">
                      {([-2, -1, 0, 1, 2] as const).map((octVal) => {
                        const picked = currentOctave === octVal;
                        return (
                          <button
                            key={octVal}
                            type="button"
                            onClick={() => setEditingPad({ ...editingPad, octave: octVal })}
                            className={`h-10 rounded-xl font-mono font-black text-xs active:scale-95 ${
                              picked
                                ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            {octVal > 0 ? `+${octVal}` : octVal}
                          </button>
                        );
                      })}
                    </div>

                    {activeBrand !== 'yamaha' && keyboardMode !== 'kronos' && (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <label className="text-neutral-300 font-bold">
                          {isAr ? 'قناة استدعاء الـ Performance:' : 'Performance Control Channel:'}
                        </label>
                        <span
                          dir="ltr"
                          className="bg-[#0D0E14] text-[#38BDF8] font-mono font-black text-xs px-2.5 py-1.5 rounded-lg shadow-sm"
                        >
                          {isAr ? 'Ch 16 (Control · بيرفورمانس كامل)' : 'Ch 16 (Control · Full Performance)'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Per-Bank Custom Color Picker inside Edit Modal */}
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                        <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                        <span>
                          {isAr
                            ? `لون البنك B${editingPad.page ?? 1} (تلوين التبويب والأزرار):`
                            : `Bank B${editingPad.page ?? 1} Color (Tab & Pads):`}
                        </span>
                      </label>
                      {bankColors[editingPad.page ?? 1] && (
                        <button
                          type="button"
                          onClick={() => setCustomBankColor(editingPad.page ?? 1, null)}
                          className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                        >
                          {isAr ? 'استعادة الافتراضي' : 'Reset Default'}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {BANK_COLOR_OPTIONS.map((opt) => {
                        const targetBankPage = editingPad.page ?? 1;
                        const isPicked = bankColors[targetBankPage] === opt.id;
                        return (
                          <button
                            key={`modal_clr_${opt.id}`}
                            type="button"
                            onClick={() => setCustomBankColor(targetBankPage, opt.id)}
                            className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all ${
                              isPicked
                                ? 'bg-white/15 text-white ring-1 ring-white/70'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                            <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                (() => {
                  const styleMode: 'pc_only' | 'bank_pc' =
                    editingPad.messageType === 'pc_only' ? 'pc_only' : 'bank_pc';
                  const safeMsb = clampMidi(editingPad.msb, 0);
                  const safeLsb = clampMidi(editingPad.lsb, 0);
                  const safePc = clampMidi(editingPad.pc, 0);

                  const isUserStyleBank =
                    safeMsb === 0 &&
                    ((safeLsb >= 15 && safeLsb <= 21) ||
                      safeLsb === 24 ||
                      safeLsb === 25 ||
                      safeLsb === 26 ||
                      safeLsb === 27 ||
                      safeLsb === 28 ||
                      safeLsb === 29);

                  const userBankOptions = [
                    { id: 'user1', lsb: 27, labelAr: 'User 1 (يوزر 1 · LSB 27)', labelEn: 'User 1 (LSB 27)' },
                    { id: 'user2', lsb: 26, labelAr: 'User 2 (يوزر 2 · LSB 26)', labelEn: 'User 2 (LSB 26)' },
                    { id: 'user3', lsb: 29, labelAr: 'User 3 (يوزر 3 · LSB 29)', labelEn: 'User 3 (LSB 29)' },
                    { id: 'fav1', lsb: 15, labelAr: 'Favorite 1 (LSB 15)', labelEn: 'Favorite 1 (LSB 15)' },
                    { id: 'fav2', lsb: 16, labelAr: 'Favorite 2 (LSB 16)', labelEn: 'Favorite 2 (LSB 16)' },
                    { id: 'fav3', lsb: 17, labelAr: 'Favorite 3 (LSB 17)', labelEn: 'Favorite 3 (LSB 17)' },
                    { id: 'fav4', lsb: 18, labelAr: 'Favorite 4 (LSB 18)', labelEn: 'Favorite 4 (LSB 18)' },
                    { id: 'fav5', lsb: 19, labelAr: 'Favorite 5 (LSB 19)', labelEn: 'Favorite 5 (LSB 19)' },
                    { id: 'fav6', lsb: 20, labelAr: 'Favorite 6 (LSB 20)', labelEn: 'Favorite 6 (LSB 20)' },
                    { id: 'fav7', lsb: 21, labelAr: 'Favorite 7 (LSB 21)', labelEn: 'Favorite 7 (LSB 21)' },
                    { id: 'fav8', lsb: 28, labelAr: 'Favorite 8 (LSB 28)', labelEn: 'Favorite 8 (LSB 28)' },
                    { id: 'fav9', lsb: 24, labelAr: 'Favorite 9 (LSB 24)', labelEn: 'Favorite 9 (LSB 24)' },
                    { id: 'fav10', lsb: 25, labelAr: 'Favorite 10 (LSB 25)', labelEn: 'Favorite 10 (LSB 25)' },
                  ];

                  return (
                    <div className="space-y-3 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3">

                      {/* Two Crystal-Clear Style Modes */}
                      <div className="space-y-1.5">
                        <label className="text-neutral-300 font-bold block text-[11px]">
                          {isAr ? 'طريقة استدعاء الإيقاع (Ch 16 Control):' : 'Style Selection Mode (Ch 16 Control):'}
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingPad({
                                ...editingPad,
                                messageType: 'pc_only',
                              })
                            }
                            className={`p-2.5 rounded-lg text-start transition-all ${
                              styleMode === 'pc_only'
                                ? 'bg-[#38BDF8]/15 text-[#BAE6FD] ring-1 ring-[#38BDF8]/65 shadow-sm'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-black text-xs">
                                {isAr ? 'رقم واحد مباشر' : 'Single Number Only'}
                              </span>
                              <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shadow-[inset_0_0_0_2px_currentColor] ${
                                styleMode === 'pc_only' ? 'text-[#38BDF8]' : 'text-slate-500'
                              }`}>
                                {styleMode === 'pc_only' && <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />}
                              </span>
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5">
                              {isAr ? 'يرسل [0xCF, PC] فقط بدون تغيير البنك' : 'Sends ONLY [0xCF, PC] (same active bank)'}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setEditingPad({
                                ...editingPad,
                                messageType: 'bank_pc',
                                msb: 0,
                              })
                            }
                            className={`p-2.5 rounded-lg text-start transition-all ${
                              styleMode === 'bank_pc'
                                ? 'bg-[#38BDF8]/15 text-[#38BDF8] ring-1 ring-[#38BDF8]/65 shadow-sm'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-black text-xs">
                                {isAr ? 'مسجل في اليوزر أو الشركة' : 'Factory / User Bank + Number'}
                              </span>
                              <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shadow-[inset_0_0_0_2px_currentColor] ${
                                styleMode === 'bank_pc' ? 'text-[#38BDF8]' : 'text-slate-500'
                              }`}>
                                {styleMode === 'bank_pc' && <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />}
                              </span>
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5">
                              {isAr ? 'بنوك الشركة أو اليوزر + رقم الإيقاع' : 'Factory or User 1–3 / Favorite + PC'}
                            </div>
                          </button>
                        </div>
                      </div>

                      {styleMode === 'pc_only' ? (
                        <div className="space-y-2.5 bg-[#0A0B10] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg p-3">
                          <div>
                            <label className="text-neutral-300 font-bold block mb-1">
                              {isAr ? 'رقم الإيقاع المباشر (PC: 0–127):' : 'Direct Rhythm Number (PC: 0–127):'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={127}
                              value={editingPad.pc}
                              onChange={(e) =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'pc_only',
                                  pc: clampMidi(e.target.value, 0),
                                })
                              }
                              className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-black text-base p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                            />
                          </div>
                          <div dir="ltr" className="bg-[#050507] rounded-lg px-2.5 py-2 font-mono text-[10px] flex items-center justify-between">
                            <span className="text-neutral-400">Ch 16 MIDI Out:</span>
                            <span className="text-[#BAE6FD] font-bold">[0xCF, {safePc}]</span>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 bg-[#0A0B10] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg p-3">
                          {/* Clean Radio Toggle: Factory vs User / Favorite */}
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'bank_pc',
                                  msb: 0,
                                  lsb: isUserStyleBank || safeLsb > 14 ? 0 : safeLsb,
                                })
                              }
                              className={`py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                !isUserStyleBank
                                  ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                  : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                              }`}
                            >
                              <span>{isAr ? 'بنوك الشركة (Factory)' : 'Factory Banks'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'bank_pc',
                                  msb: 0,
                                  lsb: isUserStyleBank ? safeLsb : 27,
                                })
                              }
                              className={`py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                isUserStyleBank
                                  ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                  : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                              }`}
                            >
                              <span>{isAr ? 'بنوك اليوزر (User / Fav)' : 'User / Favorite Banks'}</span>
                            </button>
                          </div>

                          {!isUserStyleBank ? (
                            <div>
                              <label className="text-neutral-300 text-[11px] font-bold block mb-1">
                                {isAr ? 'اختر بنك الشركة (Factory Styles LSB 0–14):' : 'Select Factory Bank (LSB 0–14):'}
                              </label>
                              <select
                                value={safeLsb <= 14 ? safeLsb : 0}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: 0,
                                    lsb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#38BDF8] font-mono font-bold text-xs p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                              >
                                {Array.from({ length: 15 }).map((_, idx) => (
                                  <option key={idx} value={idx}>
                                    {isAr ? `Factory ${idx + 1} (مصنع · LSB ${idx})` : `Factory ${idx + 1} (LSB ${idx})`}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <div>
                              <label className="text-neutral-300 text-[11px] font-bold block mb-1">
                                {isAr ? 'اختر بنك اليوزر أو المفضلة (User / Favorite):' : 'Select User / Favorite Bank:'}
                              </label>
                              <select
                                value={safeLsb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: 0,
                                    lsb: clampMidi(e.target.value, 27),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-bold text-xs p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                              >
                                {userBankOptions.map((opt) => (
                                  <option key={opt.id} value={opt.lsb}>
                                    {isAr ? opt.labelAr : opt.labelEn}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">MSB (CC#0)</label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.msb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-slate-300 font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">LSB (CC#32)</label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.lsb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    lsb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#38BDF8] font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">
                                {isAr ? 'الرقم (PC 0–127)' : 'Number (PC)'}
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.pc}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    pc: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                          </div>

                          <div dir="ltr" className="bg-[#050507] rounded-lg px-2.5 py-2 font-mono text-[10px] flex items-center justify-between">
                            <span className="text-neutral-400">Ch 16 MIDI Out:</span>
                            <span className="text-[#38BDF8] font-bold">
                              [0xBF, 0, {safeMsb}] → [0xBF, 32, {safeLsb}] → [0xCF, {safePc}]
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Per-Style Bank Custom Color Picker inside Edit Modal */}
                      <div className="pt-2 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                            <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                            <span>
                              {isAr
                                ? `لون بنك الإيقاع B${editingPad.page ?? 1} (تلوين التبويب والأزرار):`
                                : `Style Bank B${editingPad.page ?? 1} Color (Tab & Pads):`}
                            </span>
                          </label>
                          {styleBankColors[editingPad.page ?? 1] && (
                            <button
                              type="button"
                              onClick={() => setCustomStyleBankColor(editingPad.page ?? 1, null)}
                              className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                            >
                              {isAr ? 'استعادة الافتراضي' : 'Reset Default'}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {BANK_COLOR_OPTIONS.map((opt) => {
                            const targetBankPage = editingPad.page ?? 1;
                            const isPicked = styleBankColors[targetBankPage] === opt.id;
                            return (
                              <button
                                key={`modal_sty_clr_${opt.id}`}
                                type="button"
                                onClick={() => setCustomStyleBankColor(targetBankPage, opt.id)}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all ${
                                  isPicked
                                    ? 'bg-white/15 text-white ring-1 ring-white/70'
                                    : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                                }`}
                              >
                                <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                                <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()
              )}

              {/* Individual Pad Color Picker (8 Ready Colors for THIS Pad Only — Sound & Style) */}
              <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>
                      {isAr
                        ? 'تلوين هذا الزر فقط (8 ألوان جاهزة):'
                        : 'This Pad Color Only (8 Presets):'}
                    </span>
                  </label>
                  {editingPad.individualColor && (
                    <button
                      type="button"
                      onClick={() => setEditingPad({ ...editingPad, individualColor: undefined })}
                      className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                    >
                      {isAr ? 'استعادة الافتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = editingPad.individualColor === opt.id;
                    return (
                      <button
                        key={`indiv_clr_${opt.id}`}
                        type="button"
                        onClick={() => setEditingPad({ ...editingPad, individualColor: opt.id })}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 active-press transition-all ${
                          isPicked
                            ? `${opt.padActive} ${opt.padTextActive} ring-2 ring-white`
                            : 'bg-[#0D0E14] text-slate-200 hover:bg-[#161822]'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full shrink-0 ${opt.swatchClass}`} />
                        <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="px-3 py-2 text-xs font-medium text-neutral-400 hover:text-white bg-[#0D0E14] rounded-lg shadow-sm"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    editingPad.type === 'sound'
                      ? sendSoundPadToKorg(normalizeSoundPad(editingPad))
                      : sendStylePadToKorg(normalizeStylePad(editingPad), false)
                  }
                  className="px-3 py-2 text-xs font-bold text-[#BAE6FD] bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] rounded-lg flex items-center gap-1"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'اختبار للأورج' : 'Test'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveEdit(editingPad)}
                  className="px-4 py-2 text-xs font-bold text-[#0B0D12] bg-[#38BDF8] hover:bg-sky-300 rounded-lg"
                >
                  {isAr ? 'حفظ التعديل' : 'Save'}
                </button>
              </div>
            </div>

          </div>
        </div>
        );
      })()}

      {/* Quick Scale Preset Save / Edit Modal */}
      {editingScalePreset && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2.5 sm:p-4">
          <div dir={isAr ? 'rtl' : 'ltr'} className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-md w-full max-h-[85vh] overflow-y-auto shadow-[0_24px_60px_rgba(0,0,0,0.96)] border border-[#F5D061]/25 space-y-3.5 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-[#F5D061] text-base flex items-center gap-2">
                <Save className="w-4 h-4 text-[#F5D061]" />
                <span>
                  {isAr
                    ? `حفظ تشريق في الذاكرة ${editingScalePreset.slotCode}`
                    : `Save Scale Preset ${editingScalePreset.slotCode}`}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingScalePreset(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'اسم المقام على الزر:' : 'Maqam / Preset Name:'}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={editingScalePreset.name}
                  onChange={(e) =>
                    setEditingScalePreset({ ...editingScalePreset, name: e.target.value })
                  }
                  placeholder={isAr ? 'مثال: بياتي ري، راست دو...' : 'e.g. Bayati D, Rast C...'}
                  className="w-full bg-[#050507] text-[#F5D061] font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] border border-[#F5D061]/20 focus:outline-none focus:ring-1 focus:ring-[#F5D061]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-neutral-300 font-bold">
                    {isAr ? 'المفاتيح المشرّقة (Cents):' : 'Quarter-Tone Keys (Cents):'}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingScalePreset({
                        ...editingScalePreset,
                        quarterNotes: [...editingScalePreset.previousPreset.quarterNotes],
                        centsOverrides: editingScalePreset.previousPreset.centsOverrides,
                      })
                    }
                    className="text-[10px] font-bold text-[#BAE6FD] hover:underline"
                  >
                    {isAr ? 'الاحتفاظ بالتشريق المحفوظ سابقاً' : 'Keep Previous Notes'}
                  </button>
                </div>
                <div dir="ltr" className="grid grid-cols-6 gap-1.5">
                  {NOTE_NAMES.map((note) => {
                    const isPicked = editingScalePreset.quarterNotes.includes(note);
                    const noteCents = editingScalePreset.centsOverrides?.[note] ?? (isPicked ? -50 : 0);
                    return (
                      <button
                        key={note}
                        type="button"
                        onClick={() => {
                          const exists = editingScalePreset.quarterNotes.includes(note);
                          const nextNotes = exists
                            ? editingScalePreset.quarterNotes.filter((n) => n !== note)
                            : [...editingScalePreset.quarterNotes, note];
                          setEditingScalePreset({
                            ...editingScalePreset,
                            quarterNotes: nextNotes,
                          });
                        }}
                        className={`py-1.5 rounded-lg font-mono font-black text-[11px] active-press transition ${
                          isPicked
                            ? 'bg-[#F5D061] text-[#050507] ring-1 ring-white/60'
                            : 'bg-[#0D0E14] text-neutral-300 hover:bg-[#161822]'
                        }`}
                      >
                        {note}
                        {isPicked && noteCents !== -50 ? ` (${formatCentsBadge(noteCents, 'c')})` : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-neutral-400 mt-1.5">
                  {editingScalePreset.quarterNotes.length > 0
                    ? isAr
                      ? `النغمات المختارة: ${editingScalePreset.quarterNotes.map((n) => `${NOTE_ARABIC_NAMES[n].ar} (${formatCentsBadge(editingScalePreset.centsOverrides?.[n] ?? -50, 'c')})`).join(' • ')}`
                      : `Selected: ${editingScalePreset.quarterNotes.map((n) => `${n} (${formatCentsBadge(editingScalePreset.centsOverrides?.[n] ?? -50, 'c')})`).join(' • ')}`
                    : isAr
                    ? 'لا توجد مفاتيح مشرّقة (سلم طبيعي 0c)'
                    : 'No quarter-tone keys selected (Natural 0c)'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditingScalePreset(null)}
                className="px-3 py-2 text-xs font-medium text-neutral-400 hover:text-white bg-[#0D0E14] rounded-lg shadow-sm"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRecallScalePreset(editingScalePreset)}
                  className="px-3 py-2 text-xs font-bold text-[#BAE6FD] bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] rounded-lg flex items-center gap-1 active-press"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'معاينة' : 'Preview'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cleaned: ScalePresetMemory = {
                      id: editingScalePreset.id,
                      slotCode: editingScalePreset.slotCode,
                      name: editingScalePreset.name.trim() || editingScalePreset.slotCode,
                      quarterNotes: editingScalePreset.quarterNotes,
                      ...(editingScalePreset.centsOverrides &&
                      Object.keys(editingScalePreset.centsOverrides).length > 0
                        ? { centsOverrides: editingScalePreset.centsOverrides }
                        : {}),
                    };
                    saveScalePresets(scalePresets.map((p) => (p.id === cleaned.id ? cleaned : p)));
                    setActiveScalePresetId(cleaned.id);
                    const updated = buildTuningsFromPreset(cleaned);
                    setTunings(updated);
                    audioEngine.setTunings(updated);
                    sendScaleAndToast(
                      updated,
                      isAr
                        ? `تم حفظ وتفعيل ${cleaned.slotCode}: ${cleaned.name}`
                        : `Saved & Applied ${cleaned.slotCode}: ${cleaned.name}`
                    );
                    setEditingScalePreset(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-[#0B0D12] bg-[#F5D061] hover:bg-[#FDE08D] rounded-lg active-press"
                >
                  {isAr ? 'حفظ' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick User-Bank Naming Modal after Smart Auto-Capture */}
      {quickNamingPad && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div dir={isAr ? 'rtl' : 'ltr'} className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-md w-full shadow-[0_24px_60px_rgba(0,0,0,0.96)] border border-[#F5D061]/35 space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-[#F5D061]" />
                <h3 className="font-black text-[#F5D061] text-sm">
                  {isAr ? 'تسمية بنك المستخدم الملتقط (User Bank)' : 'Quick Name Captured User Bank'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickNamingPad(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#050507] rounded-xl px-3 py-2 flex items-center justify-between gap-2 border border-white/5">
              <span className="font-mono font-black text-emerald-300 text-[11px]">
                {quickNamingPad.userBankLabel}
              </span>
              <span dir="ltr" className="font-mono text-[10px] text-slate-400">
                {quickNamingPad.technicalSummary}
              </span>
            </div>

            <div>
              <label className="text-neutral-300 font-bold block mb-1">
                {isAr ? 'اختر وسماً جاهزاً أو اكتب الاسم يدوياً:' : 'Tap a Quick Tag or Type Custom Name:'}
              </label>
              <input
                type="text"
                dir="auto"
                autoFocus
                value={quickNamingPad.pad.name}
                onChange={(e) =>
                  setQuickNamingPad({
                    ...quickNamingPad,
                    pad: { ...quickNamingPad.pad, name: e.target.value },
                  })
                }
                placeholder={isAr ? 'مثال: قانون، عود، مقسوم...' : 'e.g. Qanun, Oud, Maqsoum...'}
                className="w-full bg-[#050507] text-[#F5D061] font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] border border-[#F5D061]/25 focus:outline-none focus:ring-1 focus:ring-[#F5D061]"
              />
            </div>

            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
              {QUICK_ORIENTAL_WESTERN_TAGS.map((tag) => {
                const label = isAr ? tag.labelAr : tag.labelEn;
                const isSelected = quickNamingPad.pad.name.trim() === label;
                return (
                  <button
                    key={`qtag_${tag.labelEn}`}
                    type="button"
                    onClick={() =>
                      setQuickNamingPad({
                        ...quickNamingPad,
                        pad: { ...quickNamingPad.pad, name: label },
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all active-press ${
                      isSelected
                        ? 'bg-[#F5D061] text-[#050507] shadow-[0_0_10px_rgba(245,208,97,0.45)]'
                        : tag.category === 'sound'
                        ? 'bg-[#10121A] text-amber-200 hover:bg-[#191C28] border border-[#F5D061]/25'
                        : 'bg-[#0C141D] text-sky-200 hover:bg-[#132030] border border-[#38BDF8]/25'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuickNamingPad(null)}
                className="px-3 py-2 text-xs font-medium text-neutral-400 hover:text-white bg-[#0D0E14] rounded-lg"
              >
                {isAr ? 'إبقاء التلقائي' : 'Keep Auto Name'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const finalName = quickNamingPad.pad.name.trim() || quickNamingPad.userBankLabel;
                  if (quickNamingPad.pad.type === 'style') {
                    saveStyles(
                      stylesPads.map((p) =>
                        p.id === quickNamingPad.pad.id ? { ...p, name: finalName, isEmpty: false } : p
                      )
                    );
                  } else {
                    saveSounds(
                      soundsPads.map((p) =>
                        p.id === quickNamingPad.pad.id ? { ...p, name: finalName, isEmpty: false } : p
                      )
                    );
                  }
                  showToast(isAr ? `تم حفظ الاسم: ${finalName}` : `Saved Name: ${finalName}`);
                  setQuickNamingPad(null);
                }}
                className="px-4 py-2 text-xs font-black text-[#050507] bg-[#F5D061] hover:bg-[#FDE08D] rounded-lg active-press"
              >
                {isAr ? 'حفظ الاسم' : 'Save Name'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Cropper / Adjust Modal for Newly Picked Album Photos */}
      {cropQueue.length > 0 && (
        <StageImageCropModal
          file={cropQueue[0]}
          aspectRatio={cropAspectRatio}
          queueIndex={Math.max(0, cropQueueTotal - cropQueue.length)}
          queueTotal={cropQueueTotal}
          isAr={isAr}
          onApply={handleCropApply}
          onSkip={handleCropSkip}
          onCancelAll={handleCropCancelAll}
        />
      )}

      {/* Precision Scale Cents Fine-Tune HUD (-99 to +99) */}
      {fineTuneNote && canManualTashreeq && (
        <ScaleFineTuneControl
          floating
          note={fineTuneNote}
          cents={getEffectiveNoteCents(tunings[fineTuneNote])}
          lang={lang}
          onChangeCents={handleFineTuneCents}
          onClose={() => setFineTuneNote(null)}
        />
      )}

      {/* Floating feedback toast */}
      {toast && (
        <div className="fixed bottom-6 end-6 z-50 bg-[#09090D] shadow-[0_0_24px_rgba(56,189,248,0.28),0_12px_32px_rgba(0,0,0,0.9)] text-[#38BDF8] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
          <Check className="w-4 h-4 text-[#38BDF8]" />
          <span>{toast}</span>
        </div>
      )}

    </div>
  );
};
