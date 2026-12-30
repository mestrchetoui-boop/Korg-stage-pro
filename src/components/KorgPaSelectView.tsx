import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Play,
  Square,
  FolderOpen,
  RotateCw,
  Pencil,
  X,
  Check,
  RotateCcw,
  Music,
  Mic,
  Disc3,
  Sliders,
  Sparkles,
  Star,
  Radio,
  Volume2,
  Flame,
  Zap,
  Headphones,
  Heart,
  Settings,
  LayoutGrid,
  FolderCog,
  Activity,
  Wind,
  MoveHorizontal,
} from 'lucide-react';
import { midiEngine } from '../services/midiEngine';
import {
  KorgSetFileEntry,
  KorgTargetModelId,
  LoadedKorgSet,
  getActiveLoadedKorgSet,
  inspectIndividualSoundsAsync,
  readSetFromFileList,
  readSetFromZip,
  setActiveLoadedKorgSet,
  subscribeActiveKorgSet,
} from '../services/korgSetEngine';
import {
  KorgSetBankType,
  KorgSetItemCategory,
  calculateKorgModelMidiAddress,
  getKorgModelParserSpec,
  parseBankLocationFromPath,
} from '../services/korgModelSetParser';
import {
  SmartModelId,
  resolveUnifiedSoundRouting,
} from '../services/protocolRouter';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  YamahaModelId,
  sendYamahaStyleSelect,
  sendYamahaStyleStartStop,
} from '../services/yamahaMidi';

export type KorgSelectTabId = 'style' | 'kbdset' | 'pad' | 'sound';
type SelectBankType = 'factory' | 'user' | 'favorite';

export type SlotColorPresetId = 'dark' | 'gold' | 'blue' | 'red' | 'green' | 'purple';
export type SlotIconId =
  | 'none'
  | 'music'
  | 'mic'
  | 'disc'
  | 'sliders'
  | 'sparkles'
  | 'star'
  | 'radio'
  | 'volume'
  | 'flame'
  | 'zap'
  | 'headphones'
  | 'heart';

interface SlotOverrideData {
  name?: string;
  color?: SlotColorPresetId;
  icon?: SlotIconId;
  msb?: number;
  lsb?: number;
  pc?: number;
}

interface SelectSlotItem {
  id: string;
  name: string;
  bankType: SelectBankType;
  bankIndex: number; // 1..16
  slotPos: number; // 1..48
  msb: number;
  lsb: number;
  pc: number;
  color?: SlotColorPresetId;
  icon?: SlotIconId;
  hasOverride?: boolean;
  hasExplicitMidiOverride?: boolean;
  stageBankNumber?: number;
  stagePerformanceNumber?: number;
  stageOctave?: number;
  stagePage?: number;
  stageMessageType?: string;
  stageCapturedRaw?: { channel: number; msb: number; lsb: number; pc: number };
  source: 'set' | 'stage' | 'custom';
  sourcePath?: string;
}

interface EditingSlotState {
  overrideKey: string;
  slotPos: number;
  visualSlot: number;
  name: string;
  color: SlotColorPresetId;
  icon: SlotIconId;
  msb: number;
  lsb: number;
  pc: number;
}

interface KorgPaSelectViewProps {
  lang: 'ar' | 'en';
  smartModelId: SmartModelId;
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
  keyboardMode?: KeyboardEngineMode;
  isFullscreen?: boolean;
  onToggleFullLandscape?: () => void;
  onNavigateTab?: (
    tab:
      | 'stage'
      | 'korg_select'
      | 'tashreeq'
      | 'pitch'
      | 'karaoke'
      | 'bass'
      | 'breath'
      | 'effects'
      | 'pa_manager'
      | 'settings'
  ) => void;
  isFloatingScaleOpen?: boolean;
  activeQuarterCount?: number;
  onToggleFloatingScale?: () => void;
}

const SLOTS_PER_PAGE = 8;
const PAGES_PER_BANK = 6; // P1..P6 = 48 slots per bank
const SLOTS_PER_BANK = SLOTS_PER_PAGE * PAGES_PER_BANK;
const OVERRIDES_STORAGE_KEY = 'korg_pa_select_slot_overrides_v1';
const AUTOFILL_STORAGE_KEY = 'korg_pa_select_autofill_v1';

// Official Korg Pa-Series Arranger SysEx helper (F0 42 30 00 01 38 <cmd> <val> F7)
function sendKorgArrangerSysex(cmd: number, val: number, label: string): boolean {
  return midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x00, 0x01, 0x38, cmd & 0x7f, val & 0x7f, 0xf7],
    label,
    'sysex'
  );
}

const SLOT_COLOR_PRESETS: Record<
  SlotColorPresetId,
  {
    labelAr: string;
    labelEn: string;
    bg: string;
    hoverBg: string;
    border: string;
    selectedBorder: string;
    selectedBg: string;
    text: string;
    cornerBorder: string;
    swatchBg: string;
  }
> = {
  dark: {
    labelAr: 'أسود داكن',
    labelEn: 'Dark',
    bg: 'bg-[#191B22]',
    hoverBg: 'hover:bg-[#232630]',
    border: 'border-white/12',
    selectedBorder: 'border-[#F5D061]',
    selectedBg: 'bg-[#252834]',
    text: 'text-white',
    cornerBorder: 'border-t-slate-400',
    swatchBg: 'bg-[#191B22] border-white/30',
  },
  gold: {
    labelAr: 'ذهبي ملكي',
    labelEn: 'Royal Gold',
    bg: 'bg-[#2B2108]',
    hoverBg: 'hover:bg-[#382B0B]',
    border: 'border-[#D4AF37]/70',
    selectedBorder: 'border-[#FDE047]',
    selectedBg: 'bg-[#3D2E0B]',
    text: 'text-[#FEF3C7]',
    cornerBorder: 'border-t-[#F5D061]',
    swatchBg: 'bg-[#D4AF37] border-[#FEF08A]',
  },
  blue: {
    labelAr: 'أزرق',
    labelEn: 'Blue',
    bg: 'bg-[#112440]',
    hoverBg: 'hover:bg-[#173054]',
    border: 'border-[#3B82F6]/70',
    selectedBorder: 'border-[#93C5FD]',
    selectedBg: 'bg-[#1A3863]',
    text: 'text-[#DBEAFE]',
    cornerBorder: 'border-t-[#3B82F6]',
    swatchBg: 'bg-[#2563EB] border-[#93C5FD]',
  },
  red: {
    labelAr: 'أحمر',
    labelEn: 'Red',
    bg: 'bg-[#311116]',
    hoverBg: 'hover:bg-[#42161D]',
    border: 'border-[#EF4444]/70',
    selectedBorder: 'border-[#FCA5A5]',
    selectedBg: 'bg-[#4D1921]',
    text: 'text-[#FEE2E2]',
    cornerBorder: 'border-t-[#EF4444]',
    swatchBg: 'bg-[#DC2626] border-[#FCA5A5]',
  },
  green: {
    labelAr: 'أخضر',
    labelEn: 'Green',
    bg: 'bg-[#0F2A1B]',
    hoverBg: 'hover:bg-[#143824]',
    border: 'border-[#22C55E]/70',
    selectedBorder: 'border-[#86EFAC]',
    selectedBg: 'bg-[#17422A]',
    text: 'text-[#DCFCE7]',
    cornerBorder: 'border-t-[#22C55E]',
    swatchBg: 'bg-[#16A34A] border-[#86EFAC]',
  },
  purple: {
    labelAr: 'بنفسجي',
    labelEn: 'Purple',
    bg: 'bg-[#241338]',
    hoverBg: 'hover:bg-[#311A4C]',
    border: 'border-[#A855F7]/70',
    selectedBorder: 'border-[#D8B4FE]',
    selectedBg: 'bg-[#3A1E59]',
    text: 'text-[#F3E8FF]',
    cornerBorder: 'border-t-[#A855F7]',
    swatchBg: 'bg-[#9333EA] border-[#D8B4FE]',
  },
};

const SLOT_COLOR_ORDER: SlotColorPresetId[] = ['dark', 'gold', 'blue', 'red', 'green', 'purple'];

const SLOT_ICONS: Array<{
  id: SlotIconId;
  label: string;
  render: (cls: string) => React.ReactNode;
}> = [
  { id: 'none', label: '—', render: () => null },
  { id: 'music', label: 'Music', render: (cls) => <Music className={cls} /> },
  { id: 'mic', label: 'Mic', render: (cls) => <Mic className={cls} /> },
  { id: 'disc', label: 'Drum', render: (cls) => <Disc3 className={cls} /> },
  { id: 'sliders', label: 'Synth', render: (cls) => <Sliders className={cls} /> },
  { id: 'sparkles', label: 'FX', render: (cls) => <Sparkles className={cls} /> },
  { id: 'star', label: 'Star', render: (cls) => <Star className={cls} /> },
  { id: 'radio', label: 'Live', render: (cls) => <Radio className={cls} /> },
  { id: 'volume', label: 'Solo', render: (cls) => <Volume2 className={cls} /> },
  { id: 'flame', label: 'Hot', render: (cls) => <Flame className={cls} /> },
  { id: 'zap', label: 'Fast', render: (cls) => <Zap className={cls} /> },
  { id: 'headphones', label: 'Mix', render: (cls) => <Headphones className={cls} /> },
  { id: 'heart', label: 'Fav', render: (cls) => <Heart className={cls} /> },
];

const TAB_CONFIG: Record<
  KorgSelectTabId,
  {
    code: string;
    label: string;
    selectHeader: string;
    badgeBg: string;
    badgeText: string;
    cornerColor: string;
    activeBorder: string;
    activeBg: string;
    activeTabBg: string;
    activeTabBorder: string;
    activeBankText: string;
    activeBankBg: string;
    activeBankBorder: string;
  }
> = {
  style: {
    code: 'STY',
    label: 'Style',
    selectHeader: 'STYLE SELECT',
    badgeBg: 'bg-[#174C8A]',
    badgeText: 'text-[#7CC4FA]',
    cornerColor: 'border-t-[#3B82F6]',
    activeBorder: 'border-[#3B82F6]',
    activeBg: 'bg-[#1C2A40]',
    activeTabBg: 'bg-[#1D2D46]',
    activeTabBorder: 'border-[#3B82F6]/70',
    activeBankText: 'text-[#60A5FA]',
    activeBankBg: 'bg-[#1D2D46]',
    activeBankBorder: 'border-[#3B82F6]/70',
  },
  kbdset: {
    code: 'PRF',
    label: 'Keyboard Set',
    selectHeader: 'KEYBOARD SET SELECT',
    badgeBg: 'bg-[#1B4A2E]',
    badgeText: 'text-[#4ADE80]',
    cornerColor: 'border-t-[#22C55E]',
    activeBorder: 'border-[#22C55E]',
    activeBg: 'bg-[#162C20]',
    activeTabBg: 'bg-[#183123]',
    activeTabBorder: 'border-[#22C55E]/70',
    activeBankText: 'text-[#4ADE80]',
    activeBankBg: 'bg-[#183123]',
    activeBankBorder: 'border-[#22C55E]/70',
  },
  pad: {
    code: 'PAD',
    label: 'Pad',
    selectHeader: 'PAD SELECT',
    badgeBg: 'bg-[#4E3D10]',
    badgeText: 'text-[#FACC15]',
    cornerColor: 'border-t-[#EAB308]',
    activeBorder: 'border-[#EAB308]',
    activeBg: 'bg-[#2E2610]',
    activeTabBg: 'bg-[#312811]',
    activeTabBorder: 'border-[#EAB308]/70',
    activeBankText: 'text-[#FACC15]',
    activeBankBg: 'bg-[#312811]',
    activeBankBorder: 'border-[#EAB308]/70',
  },
  sound: {
    code: 'PCG',
    label: 'Sound',
    selectHeader: 'SOUND SELECT',
    badgeBg: 'bg-[#542916]',
    badgeText: 'text-[#FB923C]',
    cornerColor: 'border-t-[#F97316]',
    activeBorder: 'border-[#F97316]',
    activeBg: 'bg-[#311E14]',
    activeTabBg: 'bg-[#352016]',
    activeTabBorder: 'border-[#F97316]/70',
    activeBankText: 'text-[#FB923C]',
    activeBankBg: 'bg-[#352016]',
    activeBankBorder: 'border-[#F97316]/70',
  },
};

function smartToKorgTargetModel(smartId: SmartModelId): KorgTargetModelId {
  if (smartId === 'korg_pa5x') return 'pa5x';
  if (smartId === 'korg_pa4x') return 'pa4x';
  if (smartId === 'korg_pa1000') return 'pa1000';
  if (smartId === 'korg_pa700') return 'pa700';
  if (smartId === 'korg_pa900') return 'pa900';
  if (smartId === 'korg_pa600') return 'pa600';
  if (smartId === 'korg_pa3x_le') return 'pa3x_le';
  if (smartId === 'korg_pa800') return 'pa800';
  if (smartId === 'korg_pa500') return 'pa500';
  return 'pa3x';
}

function formatBankTitle(bankType: SelectBankType, bankIndex: number): string {
  if (bankType === 'factory') return `Factory ${bankIndex}`;
  if (bankType === 'favorite') return `Favorite ${bankIndex}`;
  return `User ${bankIndex}`;
}

function clampMidiByte(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(127, Math.round(val)));
}

function loadSlotOverrides(): Record<string, SlotOverrideData> {
  try {
    const raw = localStorage.getItem(OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, SlotOverrideData>;
    }
  } catch {}
  return {};
}

function saveSlotOverrides(data: Record<string, SlotOverrideData>): void {
  try {
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

function renderSlotIcon(iconId: SlotIconId | undefined, cls: string): React.ReactNode {
  if (!iconId || iconId === 'none') return null;
  const found = SLOT_ICONS.find((ic) => ic.id === iconId);
  return found ? found.render(cls) : null;
}

export const KorgPaSelectView: React.FC<KorgPaSelectViewProps> = ({
  lang,
  smartModelId,
  activeBrand = 'korg',
  yamahaModel = 'psr_a5000',
  keyboardMode,
  isFullscreen = false,
  onToggleFullLandscape,
  onNavigateTab,
  isFloatingScaleOpen = false,
  activeQuarterCount = 0,
  onToggleFloatingScale,
}) => {
  const isAr = lang === 'ar';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isMainMenuOpen, setIsMainMenuOpen] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<KorgSelectTabId>('style');
  const [bankType, setBankType] = useState<SelectBankType>('user');
  const [bankIndex, setBankIndex] = useState<number>(1);
  const [pageIndex, setPageIndex] = useState<number>(1); // 1..6 (P1..P6)
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [selectedItemInfo, setSelectedItemInfo] = useState<SelectSlotItem | null>(null);

  // Per-slot user overrides (name, independent color, icon, MSB/LSB/PC)
  const [slotOverrides, setSlotOverrides] = useState<Record<string, SlotOverrideData>>(() =>
    loadSlotOverrides()
  );
  const [editingSlot, setEditingSlot] = useState<EditingSlotState | null>(null);

  // Loaded .SET state (100% file-based, zero SysEx)
  const [loadedSet, setLoadedSet] = useState<LoadedKorgSet | null>(() =>
    getActiveLoadedKorgSet()
  );
  const [isLoadingSet, setIsLoadingSet] = useState<boolean>(false);
  const [setStatusMsg, setSetStatusMsg] = useState<string | null>(null);
  const [setExtractedSlots, setSetExtractedSlots] = useState<Map<string, SelectSlotItem[]>>(
    () => new Map()
  );

  // Arranger Transport State (synced with Stage Screen)
  const [activeVar, setActiveVar] = useState<1 | 2 | 3 | 4>(1);
  const [activeFill, setActiveFill] = useState<1 | 2 | 3 | 4 | null>(null);
  const [activeIntro, setActiveIntro] = useState<1 | 2 | 3 | null>(null);
  const [activeEnding, setActiveEnding] = useState<1 | 2 | 3 | null>(null);
  const [isBreakActive, setIsBreakActive] = useState<boolean>(false);
  const [autoFillEnabled, setAutoFillEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTOFILL_STORAGE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [lastMidiStatus, setLastMidiStatus] = useState<string | null>(null);
  const [hasMidiOutput, setHasMidiOutput] = useState<boolean>(() =>
    midiEngine.hasConnectedOutput()
  );
  const midiStatusTimerRef = useRef<number | null>(null);

  const flashMidiStatus = (msg: string) => {
    setLastMidiStatus(msg);
    if (midiStatusTimerRef.current !== null) {
      window.clearTimeout(midiStatusTimerRef.current);
    }
    midiStatusTimerRef.current = window.setTimeout(() => {
      setLastMidiStatus(null);
      midiStatusTimerRef.current = null;
    }, 2800);
  };

  const effectiveKorgModel: KorgTargetModelId = useMemo(
    () => smartToKorgTargetModel(smartModelId),
    [smartModelId]
  );

  const modelSpec = useMemo(
    () => getKorgModelParserSpec(effectiveKorgModel),
    [effectiveKorgModel]
  );

  const tabStyle = TAB_CONFIG[activeTab];

  // Max banks shown in vertical left column
  const bankListCount = useMemo(() => {
    if (bankType === 'factory') return 8;
    if (bankType === 'favorite') return Math.max(4, Math.min(16, modelSpec.maxFavoriteBanks || 12));
    return Math.max(3, Math.min(16, modelSpec.maxUserBanks || 16));
  }, [bankType, modelSpec]);

  const visibleBankNumbers = useMemo(() => {
    const groupStart = Math.floor((Math.max(1, bankIndex) - 1) / 4) * 4 + 1;
    return [0, 1, 2, 3]
      .map((offset) => groupStart + offset)
      .filter((num) => num <= bankListCount);
  }, [bankIndex, bankListCount]);

  useEffect(() => {
    const unsubSet = subscribeActiveKorgSet((next) => {
      setLoadedSet(next);
      setSetExtractedSlots(new Map());
    });
    const unsubMidi = midiEngine.subscribeState(() => {
      setHasMidiOutput(midiEngine.hasConnectedOutput());
    });
    const onRhythmState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ isPlaying?: boolean; variation?: 1 | 2 | 3 | 4 }>).detail;
      if (typeof detail?.isPlaying === 'boolean') setIsPlaying(detail.isPlaying);
      if (detail?.variation && detail.variation >= 1 && detail.variation <= 4) {
        setActiveVar(detail.variation);
      }
    };
    window.addEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
    return () => {
      unsubSet();
      unsubMidi();
      window.removeEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
      if (midiStatusTimerRef.current !== null) {
        window.clearTimeout(midiStatusTimerRef.current);
      }
    };
  }, []);

  // Clamp bankIndex if model/bankType changes
  useEffect(() => {
    if (bankIndex > bankListCount) {
      setBankIndex(1);
    }
  }, [bankListCount, bankIndex]);

  // Index .SET files by (tab, bankType, bankIndex) lazily without loading PCM bytes into RAM
  const setFilesByBankKey = useMemo(() => {
    const map = new Map<string, KorgSetFileEntry[]>();
    if (!loadedSet) return map;

    for (const file of loadedSet.files) {
      let tab: KorgSelectTabId | null = null;
      if (file.folder === 'STYLE' || file.ext === 'STY') tab = 'style';
      else if (file.folder === 'PAD' || file.ext === 'PAD') tab = 'pad';
      else if (
        file.folder === 'PERFORM' ||
        file.ext === 'PRF' ||
        file.ext === 'KBD' ||
        file.ext === 'KST' ||
        file.ext === 'CMB'
      ) {
        tab = 'kbdset';
      } else if (
        file.folder === 'SOUND' ||
        file.ext === 'PCG' ||
        file.ext === 'PRG' ||
        file.ext === 'SND'
      ) {
        tab = 'sound';
      }
      if (!tab) continue;

      const loc = parseBankLocationFromPath(file, effectiveKorgModel, 1);
      const safeType: SelectBankType =
        loc.bankType === 'favorite'
          ? 'favorite'
          : loc.bankType === 'factory'
          ? 'factory'
          : 'user';
      const key = `${tab}:${safeType}:${loc.bankIndex}`;
      const list = map.get(key) || [];
      list.push(file);
      map.set(key, list);
    }
    return map;
  }, [loadedSet, effectiveKorgModel]);

  const currentBankKey = `${activeTab}:${bankType}:${bankIndex}`;

  // Lazily inspect the active bank's .SET files on demand
  useEffect(() => {
    if (!loadedSet) return;
    if (setExtractedSlots.has(currentBankKey)) return;
    const files = setFilesByBankKey.get(currentBankKey);
    if (!files || files.length === 0) return;

    let cancelled = false;
    const categoryForAddr: KorgSetItemCategory =
      activeTab === 'style'
        ? 'style'
        : activeTab === 'kbdset'
        ? modelSpec.supportsKbdSet
          ? 'kbdset'
          : 'performance'
        : 'sound';

    void (async () => {
      const collected: SelectSlotItem[] = [];
      for (const entry of files) {
        try {
          const res = await inspectIndividualSoundsAsync(
            entry,
            loadedSet,
            undefined,
            effectiveKorgModel
          );
          for (const snd of res.sounds) {
            if (collected.length >= SLOTS_PER_BANK) break;
            const slotPos = collected.length + 1;
            const addr = calculateKorgModelMidiAddress(
              effectiveKorgModel,
              categoryForAddr,
              bankType as KorgSetBankType,
              bankIndex,
              Math.min(32, slotPos)
            );
            collected.push({
              id: `set:${currentBankKey}:${slotPos}`,
              name: snd.name,
              bankType,
              bankIndex,
              slotPos,
              msb: typeof snd.msb === 'number' ? snd.msb : addr.msb,
              lsb: typeof snd.lsb === 'number' ? snd.lsb : addr.lsb,
              pc: typeof snd.pc === 'number' ? snd.pc : slotPos <= 32 ? addr.pc : slotPos - 1,
              source: 'set',
              sourcePath: entry.originalPath || entry.relativePath,
            });
          }
        } catch {
          if (collected.length < SLOTS_PER_BANK) {
            const slotPos = collected.length + 1;
            const cleanName = entry.fileName.replace(/\.[^.]+$/, '');
            const addr = calculateKorgModelMidiAddress(
              effectiveKorgModel,
              categoryForAddr,
              bankType as KorgSetBankType,
              bankIndex,
              Math.min(32, slotPos)
            );
            collected.push({
              id: `set:${currentBankKey}:${slotPos}`,
              name: cleanName,
              bankType,
              bankIndex,
              slotPos,
              msb: addr.msb,
              lsb: addr.lsb,
              pc: slotPos <= 32 ? addr.pc : slotPos - 1,
              source: 'set',
              sourcePath: entry.originalPath || entry.relativePath,
            });
          }
        }
      }
      if (!cancelled && collected.length > 0) {
        setSetExtractedSlots((prev) => {
          const next = new Map(prev);
          next.set(currentBankKey, collected);
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    loadedSet,
    currentBankKey,
    setFilesByBankKey,
    setExtractedSlots,
    activeTab,
    bankType,
    bankIndex,
    effectiveKorgModel,
    modelSpec.supportsKbdSet,
  ]);

  // Read Stage Screen saved pads as fallback when no .SET bank is loaded
  const stageFallbackItems = useMemo<SelectSlotItem[]>(() => {
    if (activeTab === 'pad') {
      return [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
        id: `pad_default_${n}`,
        name: `Pad ${((n - 1) % 4) + 1}${n > 4 ? ' (Alt)' : ''}`,
        bankType,
        bankIndex,
        slotPos: n,
        msb: 0,
        lsb: 0,
        pc: n - 1,
        source: 'stage',
      }));
    }

    try {
      const storageKey = activeTab === 'style' ? 'korg_arabscale_styles' : 'korg_arabscale_sounds';
      const raw = localStorage.getItem(storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as Array<{
        id: string;
        name?: string;
        page?: number;
        slotIndex?: number;
        msb?: number;
        lsb?: number;
        pc?: number;
        bankNumber?: number;
        performanceNumber?: number;
        octave?: number;
        messageType?: string;
        capturedRaw?: { channel?: number; msb: number; lsb: number; pc: number };
      }>;
      if (!Array.isArray(parsed)) return [];
      const targetPage = Math.max(1, Math.min(activeTab === 'style' ? 8 : 16, bankIndex));
      return parsed
        .filter((p) => (p.page ?? 1) === targetPage && p.name && p.name.trim())
        .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0))
        .slice(0, SLOTS_PER_BANK)
        .map((p, idx) => {
          const slotPos = (p.slotIndex ?? idx) + 1;
          const cat: KorgSetItemCategory =
            activeTab === 'style'
              ? 'style'
              : activeTab === 'kbdset'
              ? modelSpec.supportsKbdSet
                ? 'kbdset'
                : 'performance'
              : 'sound';
          const addr = calculateKorgModelMidiAddress(
            effectiveKorgModel,
            cat,
            bankType as KorgSetBankType,
            bankIndex,
            Math.min(32, slotPos)
          );
          const resolvedMsb =
            p.capturedRaw?.msb ?? (typeof p.msb === 'number' ? p.msb : addr.msb);
          const resolvedLsb =
            p.capturedRaw?.lsb ?? (typeof p.lsb === 'number' ? p.lsb : addr.lsb);
          const resolvedPc =
            p.capturedRaw?.pc ?? (typeof p.pc === 'number' ? p.pc : addr.pc);
          return {
            id: p.id || `stage_${activeTab}_${bankIndex}_${slotPos}`,
            name: String(p.name).trim(),
            bankType,
            bankIndex,
            slotPos,
            msb: resolvedMsb,
            lsb: resolvedLsb,
            pc: resolvedPc,
            stageBankNumber: typeof p.bankNumber === 'number' ? p.bankNumber : undefined,
            stagePerformanceNumber:
              typeof p.performanceNumber === 'number' ? p.performanceNumber : undefined,
            stageOctave: typeof p.octave === 'number' ? p.octave : undefined,
            stagePage: typeof p.page === 'number' ? p.page : targetPage,
            stageMessageType: p.messageType,
            stageCapturedRaw: p.capturedRaw
              ? {
                  channel:
                    typeof p.capturedRaw.channel === 'number'
                      ? p.capturedRaw.channel
                      : activeTab === 'style'
                      ? 16
                      : midiEngine.getChannels().upper1 || 1,
                  msb: p.capturedRaw.msb,
                  lsb: p.capturedRaw.lsb,
                  pc: p.capturedRaw.pc,
                }
              : undefined,
            source: 'stage',
          };
        });
    } catch {
      return [];
    }
  }, [activeTab, bankType, bankIndex, effectiveKorgModel, modelSpec.supportsKbdSet]);

  // Build unified 48-slot array (Stage fallback -> .SET -> User per-slot overrides)
  const activeBankSlots = useMemo<Array<SelectSlotItem | null>>(() => {
    const slots: Array<SelectSlotItem | null> = new Array(SLOTS_PER_BANK).fill(null);

    for (const item of stageFallbackItems) {
      if (item.slotPos >= 1 && item.slotPos <= SLOTS_PER_BANK) {
        slots[item.slotPos - 1] = item;
      }
    }

    const fromSet = setExtractedSlots.get(currentBankKey) || [];
    for (const item of fromSet) {
      if (item.slotPos >= 1 && item.slotPos <= SLOTS_PER_BANK) {
        slots[item.slotPos - 1] = item;
      }
    }

    const cat: KorgSetItemCategory =
      activeTab === 'style'
        ? 'style'
        : activeTab === 'kbdset'
        ? modelSpec.supportsKbdSet
          ? 'kbdset'
          : 'performance'
        : 'sound';

    for (let i = 0; i < SLOTS_PER_BANK; i++) {
      const slotPos = i + 1;
      const ovKey = `${currentBankKey}:${slotPos}`;
      const ov = slotOverrides[ovKey];
      if (!ov) continue;

      const base = slots[i];
      if (base) {
        const hasExplicitAddr =
          typeof ov.msb === 'number' || typeof ov.lsb === 'number' || typeof ov.pc === 'number';
        slots[i] = {
          ...base,
          name: ov.name !== undefined && ov.name.trim() !== '' ? ov.name : base.name,
          color: ov.color ?? base.color,
          icon: ov.icon ?? base.icon,
          msb: typeof ov.msb === 'number' ? ov.msb : base.msb,
          lsb: typeof ov.lsb === 'number' ? ov.lsb : base.lsb,
          pc: typeof ov.pc === 'number' ? ov.pc : base.pc,
          hasOverride: true,
          hasExplicitMidiOverride: hasExplicitAddr,
        };
      } else {
        const addr = calculateKorgModelMidiAddress(
          effectiveKorgModel,
          cat,
          bankType as KorgSetBankType,
          bankIndex,
          Math.min(32, slotPos)
        );
        slots[i] = {
          id: `custom:${ovKey}`,
          name: ov.name && ov.name.trim() !== '' ? ov.name : `${tabStyle.label} #${slotPos}`,
          bankType,
          bankIndex,
          slotPos,
          msb: typeof ov.msb === 'number' ? ov.msb : addr.msb,
          lsb: typeof ov.lsb === 'number' ? ov.lsb : addr.lsb,
          pc: typeof ov.pc === 'number' ? ov.pc : slotPos <= 32 ? addr.pc : slotPos - 1,
          color: ov.color,
          icon: ov.icon,
          hasOverride: true,
          source: 'custom',
        };
      }
    }

    return slots;
  }, [
    stageFallbackItems,
    setExtractedSlots,
    currentBankKey,
    slotOverrides,
    activeTab,
    bankType,
    bankIndex,
    effectiveKorgModel,
    modelSpec.supportsKbdSet,
    tabStyle.label,
  ]);

  const filledCountInBank = useMemo(
    () => activeBankSlots.filter(Boolean).length,
    [activeBankSlots]
  );

  // Visible 8 slots for current page (or filtered by search)
  const visiblePageSlots = useMemo<Array<{ slotPos: number; item: SelectSlotItem | null }>>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const matched = activeBankSlots
        .filter((it): it is SelectSlotItem => Boolean(it && it.name.toLowerCase().includes(q)))
        .slice(0, SLOTS_PER_PAGE);
      return Array.from({ length: SLOTS_PER_PAGE }, (_, i) => ({
        slotPos: matched[i]?.slotPos ?? i + 1,
        item: matched[i] ?? null,
      }));
    }
    const startIdx = (pageIndex - 1) * SLOTS_PER_PAGE;
    return Array.from({ length: SLOTS_PER_PAGE }, (_, i) => ({
      slotPos: startIdx + i + 1,
      item: activeBankSlots[startIdx + i] ?? null,
    }));
  }, [activeBankSlots, pageIndex, searchQuery]);

  // Compute default MIDI address for any slot without modifying channels
  const getFallbackAddress = (slotPos: number) => {
    const cat: KorgSetItemCategory =
      activeTab === 'style'
        ? 'style'
        : activeTab === 'kbdset'
        ? modelSpec.supportsKbdSet
          ? 'kbdset'
          : 'performance'
        : 'sound';
    const addr = calculateKorgModelMidiAddress(
      effectiveKorgModel,
      cat,
      bankType as KorgSetBankType,
      bankIndex,
      Math.min(32, slotPos)
    );
    return {
      msb: addr.msb,
      lsb: addr.lsb,
      pc: slotPos <= 32 ? addr.pc : slotPos - 1,
    };
  };

  // Trigger real Stage Screen MIDI engine command (zero changes to MIDI channels!)
  const handleSelectSlot = (slotPos: number, item: SelectSlotItem | null) => {
    const key = `${currentBankKey}:${slotPos}`;
    setSelectedSlotKey(key);

    const fallbackAddr = getFallbackAddress(slotPos);
    const resolved: SelectSlotItem = item || {
      id: key,
      name: `${tabStyle.label} ${formatBankTitle(bankType, bankIndex)} #${slotPos}`,
      bankType,
      bankIndex,
      slotPos,
      msb: fallbackAddr.msb,
      lsb: fallbackAddr.lsb,
      pc: fallbackAddr.pc,
      source: 'stage',
    };
    setSelectedItemInfo(resolved);

    // 1. STYLE TAB — Exact Stage Screen sendStylePadToKorg logic
    if (activeTab === 'style') {
      const isSingleNumber = resolved.stageMessageType === 'pc_only';
      if (activeBrand === 'yamaha') {
        sendYamahaStyleSelect(
          resolved.msb,
          resolved.lsb,
          resolved.pc,
          resolved.name,
          yamahaModel
        );
        flashMidiStatus(`YAMAHA STY · ${resolved.name}`);
      } else {
        midiEngine.sendStyleSelect(resolved.msb, resolved.lsb, resolved.pc, resolved.name, {
          singleNumberOnly: isSingleNumber,
          forceCh16: true,
        });
        flashMidiStatus(
          isSingleNumber
            ? `STY Ch16 · PC ${resolved.pc} · ${resolved.name}`
            : `STY Ch16 · M${resolved.msb}/L${resolved.lsb}/P${resolved.pc}`
        );
      }
      // Sync active style state with Stage Screen (visual-only, zero double MIDI)
      if (resolved.source === 'stage') {
        try {
          localStorage.setItem('korg_stage_active_style_id', resolved.id);
          if (resolved.stagePage) {
            localStorage.setItem('korg_stage_active_style_bank', String(resolved.stagePage));
          }
        } catch {}
        window.dispatchEvent(
          new CustomEvent('korg-stage-select-bank', {
            detail: { target: 'styles', bank: resolved.stagePage ?? bankIndex },
          })
        );
      }
      return;
    }

    // 2. PAD TAB — Real Korg Pa Panel & Arranger Switch SysEx
    if (activeTab === 'pad') {
      const padNum = (((slotPos - 1) % 4) + 1) as 1 | 2 | 3 | 4;
      midiEngine.sendPadTrigger(padNum, true);
      flashMidiStatus(`PAD ${padNum} SysEx Sent`);
      return;
    }

    const existingChannels = midiEngine.getChannels();
    const routing = resolveUnifiedSoundRouting(smartModelId, activeBrand, keyboardMode);

    // 3. KEYBOARD SET / PERFORMANCE TAB — Exact Stage Screen sendSoundPadToKorg logic
    if (activeTab === 'kbdset') {
      if (resolved.stageCapturedRaw && !resolved.hasExplicitMidiOverride) {
        const raw = resolved.stageCapturedRaw;
        midiEngine.sendCapturedVoiceOrdered(
          raw.channel,
          raw.msb,
          raw.lsb,
          raw.pc,
          resolved.name,
          resolved.stageOctave
        );
        flashMidiStatus(`PRF Ch${raw.channel} · M${raw.msb}/L${raw.lsb}/P${raw.pc}`);
      } else if (
        resolved.source === 'stage' &&
        !resolved.hasExplicitMidiOverride &&
        resolved.stagePerformanceNumber !== undefined
      ) {
        const bankNumber = resolved.stageBankNumber ?? Math.max(0, bankIndex - 1);
        const performanceNumber = resolved.stagePerformanceNumber;
        midiEngine.sendUnifiedSoundBurst({
          mode: routing.mode,
          modelLabel: routing.modelLabel,
          bankNumber,
          performanceNumber,
          soundId: resolved.id,
          soundName: resolved.name,
          octaveShift: resolved.stageOctave,
        });
        flashMidiStatus(
          `${routing.mode === 'synth' ? 'Ch1' : 'Ch16'} KB Set · B${bankNumber} #${performanceNumber}`
        );
      } else if (resolved.source === 'set' || resolved.hasExplicitMidiOverride) {
        // Explicit MSB/LSB/PC from .SET or ✏️ editor (never forces channel edits)
        const targetCh = resolved.msb > 0 ? 16 : existingChannels.upper1 || 1;
        midiEngine.sendCapturedVoiceOrdered(
          targetCh,
          resolved.msb,
          resolved.lsb,
          resolved.pc,
          resolved.name
        );
        flashMidiStatus(`PRF Ch${targetCh} · M${resolved.msb}/L${resolved.lsb}/P${resolved.pc}`);
      } else {
        const bankNumber = Math.max(0, bankIndex - 1);
        const performanceNumber = Math.max(1, Math.min(40, slotPos));
        midiEngine.sendUnifiedSoundBurst({
          mode: routing.mode,
          modelLabel: routing.modelLabel,
          bankNumber,
          performanceNumber,
          soundId: resolved.id,
          soundName: resolved.name,
        });
        flashMidiStatus(
          `${routing.mode === 'synth' ? 'Ch1' : 'Ch16'} KB Set · B${bankNumber} #${performanceNumber}`
        );
      }

      // Sync active sound state with Stage Screen (visual-only, zero double MIDI)
      if (resolved.source === 'stage') {
        try {
          localStorage.setItem('korg_stage_active_sound_id', resolved.id);
          if (resolved.stagePage) {
            localStorage.setItem('korg_stage_active_sound_bank', String(resolved.stagePage));
          }
        } catch {}
        window.dispatchEvent(
          new CustomEvent('korg-stage-select-pad', {
            detail: { padId: resolved.id, page: resolved.stagePage ?? bankIndex },
          })
        );
      }
      return;
    }

    // 4. SOUND TAB (PCG) — Real Bank Select (MSB/LSB) + Program Change on existing Upper 1 channel
    if (resolved.stageCapturedRaw && !resolved.hasExplicitMidiOverride) {
      const raw = resolved.stageCapturedRaw;
      midiEngine.sendCapturedVoiceOrdered(
        raw.channel,
        raw.msb,
        raw.lsb,
        raw.pc,
        resolved.name,
        resolved.stageOctave
      );
      flashMidiStatus(`SND Ch${raw.channel} · M${raw.msb}/L${raw.lsb}/P${raw.pc}`);
    } else if (
      resolved.source === 'stage' &&
      !resolved.hasExplicitMidiOverride &&
      resolved.stagePerformanceNumber !== undefined
    ) {
      const bankNumber = resolved.stageBankNumber ?? Math.max(0, bankIndex - 1);
      const performanceNumber = resolved.stagePerformanceNumber;
      midiEngine.sendUnifiedSoundBurst({
        mode: routing.mode,
        modelLabel: routing.modelLabel,
        bankNumber,
        performanceNumber,
        soundId: resolved.id,
        soundName: resolved.name,
        octaveShift: resolved.stageOctave,
      });
      flashMidiStatus(
        `${routing.mode === 'synth' ? 'Ch1' : 'Ch16'} SND · B${bankNumber} #${performanceNumber}`
      );
    } else {
      const upper1Ch = existingChannels.upper1 || 1;
      midiEngine.sendProgramChange(
        upper1Ch,
        resolved.msb,
        resolved.lsb,
        resolved.pc,
        resolved.name
      );
      flashMidiStatus(`SND Ch${upper1Ch} · M${resolved.msb}/L${resolved.lsb}/P${resolved.pc}`);
    }

    if (resolved.source === 'stage') {
      try {
        localStorage.setItem('korg_stage_active_sound_id', resolved.id);
        if (resolved.stagePage) {
          localStorage.setItem('korg_stage_active_sound_bank', String(resolved.stagePage));
        }
      } catch {}
      window.dispatchEvent(
        new CustomEvent('korg-stage-select-pad', {
          detail: { padId: resolved.id, page: resolved.stagePage ?? bankIndex },
        })
      );
    }
  };

  // Open independent slot editor modal
  const handleOpenEditSlot = (
    e: React.MouseEvent,
    slotPos: number,
    visualSlot: number,
    item: SelectSlotItem | null
  ) => {
    e.stopPropagation();
    const overrideKey = `${currentBankKey}:${slotPos}`;
    const ov = slotOverrides[overrideKey];
    const fallbackAddr = getFallbackAddress(slotPos);

    setEditingSlot({
      overrideKey,
      slotPos,
      visualSlot,
      name: ov?.name ?? item?.name ?? '',
      color: ov?.color ?? item?.color ?? 'dark',
      icon: ov?.icon ?? item?.icon ?? 'none',
      msb: typeof ov?.msb === 'number' ? ov.msb : item?.msb ?? fallbackAddr.msb,
      lsb: typeof ov?.lsb === 'number' ? ov.lsb : item?.lsb ?? fallbackAddr.lsb,
      pc: typeof ov?.pc === 'number' ? ov.pc : item?.pc ?? fallbackAddr.pc,
    });
  };

  const handleSaveEditingSlot = () => {
    if (!editingSlot) return;
    const nextOverride: SlotOverrideData = {
      name: editingSlot.name.trim() || undefined,
      color: editingSlot.color,
      icon: editingSlot.icon,
      msb: clampMidiByte(editingSlot.msb),
      lsb: clampMidiByte(editingSlot.lsb),
      pc: clampMidiByte(editingSlot.pc),
    };
    const nextAll = { ...slotOverrides, [editingSlot.overrideKey]: nextOverride };
    setSlotOverrides(nextAll);
    saveSlotOverrides(nextAll);
    setEditingSlot(null);
  };

  const handleResetEditingSlot = () => {
    if (!editingSlot) return;
    const nextAll = { ...slotOverrides };
    delete nextAll[editingSlot.overrideKey];
    setSlotOverrides(nextAll);
    saveSlotOverrides(nextAll);
    setEditingSlot(null);
  };

  // Full Landscape button (Fullscreen API + screen.orientation.lock('landscape'))
  const handleFullLandscapeClick = async () => {
    if (onToggleFullLandscape) {
      onToggleFullLandscape();
      return;
    }
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } else {
        if (el.requestFullscreen) {
          await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        };
        if (orient && typeof orient.lock === 'function') {
          await orient.lock('landscape').catch(() => {});
        }
      }
    } catch {}
  };

  // Real Arranger Control Bar handlers (MIDI Realtime + CC + Korg Pa SysEx F0 42 30 00 01 38 ... F7)
  // ZERO changes to any MIDI channel settings!
  const handleVariationClick = (v: 1 | 2 | 3 | 4) => {
    if (autoFillEnabled && isPlaying && v !== activeVar) {
      midiEngine.sendStyleElement('fill', activeVar);
      if (activeBrand !== 'yamaha') {
        sendKorgArrangerSysex(0x02, activeVar - 1, `Korg Arranger Auto-Fill ${activeVar}`);
      }
    }
    setActiveVar(v);
    setActiveFill(null);
    setActiveIntro(null);
    setActiveEnding(null);
    setIsBreakActive(false);
    midiEngine.sendStyleElement('variation', v);
    if (activeBrand !== 'yamaha') {
      sendKorgArrangerSysex(0x01, v - 1, `Korg Arranger Variation ${v}`);
    }
    window.dispatchEvent(
      new CustomEvent('korg-stage-rhythm-state', { detail: { variation: v } })
    );
    flashMidiStatus(
      autoFillEnabled && isPlaying ? `AUTO-FILL → VAR ${v}` : `VAR ${v} (CC86 + SysEx)`
    );
  };

  const handleFillClick = (f: 1 | 2 | 3 | 4) => {
    setActiveFill(f);
    setIsBreakActive(false);
    midiEngine.sendStyleElement('fill', f);
    if (activeBrand !== 'yamaha') {
      sendKorgArrangerSysex(0x02, f - 1, `Korg Arranger Fill ${f}`);
    }
    flashMidiStatus(`FILL ${f} (CC87 + SysEx)`);
    window.setTimeout(() => setActiveFill((prev) => (prev === f ? null : prev)), 900);
  };

  const handleBreakClick = () => {
    setIsBreakActive(true);
    setActiveFill(null);
    midiEngine.sendStyleElement('break', 1);
    if (activeBrand !== 'yamaha') {
      sendKorgArrangerSysex(0x05, 0x00, 'Korg Arranger Break');
    }
    flashMidiStatus('BREAK (CC90 + SysEx)');
    window.setTimeout(() => setIsBreakActive(false), 900);
  };

  const handleIntroClick = (n: 1 | 2 | 3) => {
    setActiveIntro(n);
    setActiveEnding(null);
    midiEngine.sendStyleElement('intro', n);
    if (activeBrand !== 'yamaha') {
      sendKorgArrangerSysex(0x03, n - 1, `Korg Arranger Intro ${n}`);
    }
    flashMidiStatus(`INTRO ${n} (CC88 + SysEx)`);
  };

  const handleEndingClick = (n: 1 | 2 | 3) => {
    setActiveEnding(n);
    setActiveIntro(null);
    midiEngine.sendStyleElement('ending', n);
    if (activeBrand !== 'yamaha') {
      sendKorgArrangerSysex(0x04, n - 1, `Korg Arranger Ending ${n}`);
    }
    if (isPlaying) {
      setIsPlaying(false);
      window.dispatchEvent(
        new CustomEvent('korg-stage-rhythm-state', { detail: { isPlaying: false } })
      );
    }
    flashMidiStatus(`ENDING ${n} (CC89 + SysEx)`);
  };

  const handleStartStop = () => {
    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);
    if (activeBrand === 'yamaha') {
      sendYamahaStyleStartStop(nextPlaying ? 'start' : 'stop', yamahaModel);
      flashMidiStatus(nextPlaying ? 'YAMAHA START' : 'YAMAHA STOP');
    } else {
      midiEngine.sendArrangerCommand(nextPlaying ? 'start' : 'stop');
      sendKorgArrangerSysex(
        0x00,
        nextPlaying ? 0x01 : 0x00,
        nextPlaying
          ? 'Korg Arranger Start (F0 42 30 00 01 38 00 01 F7)'
          : 'Korg Arranger Stop (F0 42 30 00 01 38 00 00 F7)'
      );
      flashMidiStatus(nextPlaying ? 'START (0xFA + SysEx)' : 'STOP (0xFC + SysEx)');
    }
    window.dispatchEvent(
      new CustomEvent('korg-stage-rhythm-state', {
        detail: { isPlaying: nextPlaying, variation: activeVar },
      })
    );
  };

  const handleToggleAutoFill = () => {
    setAutoFillEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTOFILL_STORAGE_KEY, next ? '1' : '0');
      } catch {}
      flashMidiStatus(next ? 'Auto Fill: ON' : 'Auto Fill: OFF');
      return next;
    });
  };

  // Direct .SET / .ZIP import button
  const handleSetFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsLoadingSet(true);
    setSetStatusMsg(isAr ? 'جاري قراءة فهرس السيت...' : 'Indexing .SET archive...');
    try {
      const first = files[0];
      const loaded =
        files.length === 1 && /\.zip$/i.test(first.name)
          ? await readSetFromZip(first, (p) => setSetStatusMsg(p.label))
          : await readSetFromFileList(files, (p) => setSetStatusMsg(p.label));
      setActiveLoadedKorgSet(loaded);
      setLoadedSet(loaded);
      setSetStatusMsg(null);
    } catch (err) {
      setSetStatusMsg(
        err instanceof Error
          ? err.message
          : isAr
          ? 'تعذر قراءة ملف السيت.'
          : 'Failed to load .SET file.'
      );
      window.setTimeout(() => setSetStatusMsg(null), 4000);
    } finally {
      setIsLoadingSet(false);
      e.target.value = '';
    }
  };

  const setDisplayName = loadedSet?.setName || 'Korg-Stage-Pro';
  const statusBarPath = loadedSet
    ? `SET · ${loadedSet.setName}`
    : `KORG PA · ${modelSpec.labelEn}`;

  const activePosDisplay =
    selectedItemInfo &&
    selectedItemInfo.bankType === bankType &&
    selectedItemInfo.bankIndex === bankIndex
      ? `${selectedItemInfo.slotPos}`
      : '-';

  return (
    <div
      dir="ltr"
      style={{
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
      className="w-full h-full flex-1 min-h-0 flex flex-col bg-[#0B0C10] text-[#F1F5F9] overflow-hidden select-none"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".zip,.set,.SET,.sty,.STY,.prf,.PRF,.kbd,.KBD,.kst,.KST,.pcg,.PCG,.pad,.PAD"
        onChange={handleSetFilePicked}
        className="hidden"
      />

      {/* 1. Slim Single-Row Top Bar (height: 34px in Landscape for maximum pad height) */}
      <div className="shrink-0 bg-[#111218] border-b border-white/10 px-1.5 sm:px-2 py-1 [@media(orientation:landscape)]:h-[34px] [@media(orientation:landscape)]:py-0 flex items-center justify-between gap-1.5 overflow-x-auto">
        {/* Category Tabs */}
        <div className="flex items-center gap-1 shrink-0">
          {(['style', 'kbdset', 'pad', 'sound'] as KorgSelectTabId[]).map((tabId) => {
            const cfg = TAB_CONFIG[tabId];
            const isActive = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => {
                  setActiveTab(tabId);
                  setPageIndex(1);
                }}
                className={`px-2 sm:px-2.5 h-[28px] [@media(orientation:landscape)]:h-[26px] rounded-md text-[10px] sm:text-xs font-black inline-flex items-center gap-1 whitespace-nowrap border transition-colors ${
                  isActive
                    ? `${cfg.activeTabBg} ${cfg.activeTabBorder} text-white`
                    : 'bg-[#191B22] border-white/5 text-slate-300 hover:bg-[#22252F]'
                }`}
              >
                <span
                  className={`px-1 py-0.5 rounded text-[8px] sm:text-[9px] font-mono font-black leading-none tracking-wide ${cfg.badgeBg} ${cfg.badgeText}`}
                >
                  {cfg.code}
                </span>
                <span className="hidden sm:inline">{cfg.label}</span>
              </button>
            );
          })}
        </div>

        {/* Inline Factory / User / Favorite Switcher (Landscape ONLY — saves an entire bar!) */}
        <div className="hidden [@media(orientation:landscape)]:inline-flex items-center gap-0.5 bg-[#0A0B0F] border border-white/10 rounded-md p-0.5 shrink-0 h-[26px]">
          {(['factory', 'user', 'favorite'] as SelectBankType[]).map((bt) => {
            const active = bankType === bt;
            const label = bt === 'factory' ? 'Factory' : bt === 'user' ? 'User' : 'Fav';
            return (
              <button
                key={bt}
                type="button"
                onClick={() => {
                  setBankType(bt);
                  setBankIndex(1);
                  setPageIndex(1);
                }}
                className={`px-2 h-full rounded text-[10px] font-bold whitespace-nowrap ${
                  active
                    ? 'bg-[#333640] text-white border border-white/15'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Right Controls: Set name + Floating Scale + Import .SET + Full Landscape + Main Menu */}
        <div className="flex items-center gap-1 shrink-0">
          <span className="hidden xl:inline font-mono text-[10px] font-bold text-[#F5D061] truncate max-w-[140px] px-1">
            {setStatusMsg || setDisplayName}
          </span>

          <button
            type="button"
            onClick={() => {
              if (onToggleFloatingScale) {
                onToggleFloatingScale();
              } else {
                window.dispatchEvent(new CustomEvent('korg-toggle-floating-scale'));
              }
            }}
            className={`px-2 h-[28px] [@media(orientation:landscape)]:h-[26px] rounded-md border text-[10px] sm:text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap ${
              isFloatingScaleOpen
                ? 'bg-[#1D3557] border-[#F5D061] text-[#FEF08A]'
                : activeQuarterCount > 0
                ? 'bg-[#1A2538] hover:bg-[#22324A] border-[#3B82F6] text-[#BAE6FD]'
                : 'bg-[#19160C] hover:bg-[#2A2310] border-[#D4AF37]/60 text-[#F5D061]'
            }`}
            title={isAr ? 'فتح أو إغلاق لوحة التشريق العائمة' : 'Toggle Floating Quarter-Tone Keyboard'}
          >
            <span className="leading-none">🎹</span>
            <span>{isAr ? 'تشريق' : 'Scale'}</span>
            {activeQuarterCount > 0 && (
              <span className="px-1 rounded bg-[#2563EB] text-white text-[9px] font-mono leading-tight tabular-nums">
                {activeQuarterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoadingSet}
            className="px-2 h-[28px] [@media(orientation:landscape)]:h-[26px] rounded-md bg-[#1E1A0E] hover:bg-[#2E2610] border border-[#D4AF37]/55 text-[10px] sm:text-[11px] font-black text-[#F5D061] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
            title={isAr ? 'استيراد ملف .SET أو .ZIP' : 'Import .SET or .ZIP'}
          >
            <FolderOpen className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline">{isAr ? 'استيراد .SET' : '.SET'}</span>
          </button>

          <button
            type="button"
            onClick={handleFullLandscapeClick}
            className={`px-2 h-[28px] [@media(orientation:landscape)]:h-[26px] rounded-md border text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap ${
              isFullscreen
                ? 'bg-[#1D3557] border-[#38BDF8] text-[#BAE6FD]'
                : 'bg-[#1A1D25] hover:bg-[#252936] border-white/15 text-slate-200'
            }`}
            title={isAr ? 'تدوير الشاشة وملء الشاشة بالعرض' : 'Full Landscape Mode'}
          >
            <RotateCw className="w-3 h-3 shrink-0 text-[#38BDF8]" />
            <span className="hidden md:inline">
              {isAr ? 'تدوير الشاشة' : 'Landscape'}
            </span>
          </button>

          {/* Compact Floating-style Main Menu Button (essential in Landscape when App Header is hidden) */}
          <button
            type="button"
            onClick={() => setIsMainMenuOpen(true)}
            className="px-2 h-[28px] [@media(orientation:landscape)]:h-[26px] rounded-md bg-[#1A1508] hover:bg-[#2A220C] border border-[#D4AF37]/70 text-[10px] sm:text-[11px] font-black text-[#F5D061] inline-flex items-center gap-1 whitespace-nowrap"
            title={isAr ? 'القائمة الرئيسية والإعدادات' : 'Main Menu & Settings'}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {isAr ? 'القائمة الرئيسية' : 'Menu'}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Portrait-Only Sub-Bar (Factory / User / Favorite + Search) — hidden in Landscape to free height! */}
      <div className="shrink-0 [@media(orientation:landscape)]:hidden bg-[#0E0F14] px-1.5 sm:px-2.5 py-1 flex items-center justify-between gap-2 border-b border-white/5">
        <div className="inline-flex items-center gap-0.5 bg-[#16181F] border border-white/10 rounded-lg p-0.5 shrink-0">
          {(['factory', 'user', 'favorite'] as SelectBankType[]).map((bt) => {
            const active = bankType === bt;
            const label = bt === 'factory' ? 'Factory' : bt === 'user' ? 'User' : 'Favorite';
            return (
              <button
                key={bt}
                type="button"
                onClick={() => {
                  setBankType(bt);
                  setBankIndex(1);
                  setPageIndex(1);
                }}
                className={`px-2.5 sm:px-4 py-1 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap ${
                  active
                    ? 'bg-[#333640] text-white border border-white/20'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <span className="text-[10px] font-mono font-bold text-[#F5D061] truncate flex-1 text-center">
          {setStatusMsg || setDisplayName}
        </span>

        <div className="relative w-[135px] sm:w-[220px] shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search names"
            className="w-full pl-8 pr-2.5 py-1 rounded-lg bg-[#090A0D] border border-white/12 text-[11px] sm:text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]"
          />
        </div>
      </div>

      {/* 3. Main Edge-to-Edge Workspace: Equal 4-Row Bank Rail + Equal 4-Row 2x4 Pad Grid (1..4 left, 5..8 right) */}
      <div
        dir="ltr"
        className="flex-1 h-full min-h-[340px] [@media(orientation:landscape)]:min-h-0 w-full px-1.5 sm:px-2 py-1.5 flex items-stretch gap-2 overflow-hidden"
      >
        {/* Left Vertical Bank Column — narrow 95px–108px, strictly 4 equal rows aligned 1:1 with pad rows */}
        <div
          dir="ltr"
          className="w-[95px] sm:w-[100px] lg:w-[108px] h-full shrink-0 min-h-0 grid grid-cols-1 grid-rows-[repeat(4,minmax(0,1fr))] gap-2"
        >
          {[0, 1, 2, 3].map((rowIdx) => {
            const num = visibleBankNumbers[rowIdx];
            if (!num) {
              return (
                <div
                  key={`bank-empty-${rowIdx}`}
                  className="w-full h-full rounded-xl border border-dashed border-white/10 bg-[#121319]"
                />
              );
            }
            const isSelected = num === bankIndex;
            return (
              <button
                key={num}
                type="button"
                onClick={() => {
                  setBankIndex(num);
                  setPageIndex(1);
                }}
                className={`w-full h-full min-h-0 px-1.5 rounded-xl text-[13px] sm:text-[14px] font-bold border-2 whitespace-nowrap overflow-hidden text-ellipsis flex items-center justify-center ${
                  isSelected
                    ? `${tabStyle.activeBankBg} ${tabStyle.activeBankBorder} ${tabStyle.activeBankText}`
                    : 'bg-[#171920] border-white/10 text-[#60A5FA] hover:bg-[#222530]'
                }`}
              >
                {formatBankTitle(bankType, num)}
              </button>
            );
          })}
        </div>

        {/* Center 2x4 Slot Grid (Left Column: 1..4, Right Column: 5..8) — equal repeat(4, 1fr) rows */}
        <div
          dir="ltr"
          className="flex-1 h-full min-w-0 min-h-0 grid grid-flow-col grid-cols-2 grid-rows-[repeat(4,minmax(0,1fr))] gap-2"
        >
          {visiblePageSlots.map(({ slotPos, item }, visualIdx) => {
            const slotNumber1to8 = visualIdx + 1;
            const slotKey = `${currentBankKey}:${slotPos}`;
            const isSelected = selectedSlotKey === slotKey;
            const colorId: SlotColorPresetId = item?.color || 'dark';
            const colorPreset = SLOT_COLOR_PRESETS[colorId] || SLOT_COLOR_PRESETS.dark;
            const hasCustomColor = Boolean(item?.color && item.color !== 'dark');
            const cornerClass = hasCustomColor ? colorPreset.cornerBorder : tabStyle.cornerColor;

            return (
              <div
                key={`${slotPos}:${visualIdx}`}
                role="button"
                tabIndex={0}
                onClick={() => handleSelectSlot(slotPos, item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectSlot(slotPos, item);
                  }
                }}
                className={`relative w-full h-full min-h-0 rounded-xl border-2 px-3 sm:px-5 py-1 flex items-center justify-center text-center overflow-hidden cursor-pointer transition-colors ${
                  isSelected
                    ? hasCustomColor
                      ? `${colorPreset.selectedBg} ${colorPreset.selectedBorder}`
                      : `${tabStyle.activeBg} ${tabStyle.activeBorder}`
                    : `${colorPreset.bg} ${colorPreset.hoverBg} ${colorPreset.border}`
                }`}
              >
                {/* Top-left per-slot Edit Button (✏️) — neatly inside border, stops propagation */}
                <button
                  type="button"
                  onClick={(e) => handleOpenEditSlot(e, slotPos, slotNumber1to8, item)}
                  aria-label={isAr ? `تعديل الخانة ${slotNumber1to8}` : `Edit slot ${slotNumber1to8}`}
                  title={isAr ? 'تعديل الاسم واللون والـ MIDI' : 'Edit name, color & MIDI'}
                  className="absolute top-1.5 left-1.5 z-10 w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-black/50 hover:bg-[#D4AF37]/30 border border-white/15 hover:border-[#F5D061] flex items-center justify-center text-slate-200 hover:text-[#F5D061]"
                >
                  <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>

                {/* Top-right Korg Pa colored triangle corner indicator inside border */}
                {item && (
                  <span
                    aria-hidden="true"
                    className={`w-0 h-0 absolute top-0 right-0 border-t-[11px] border-l-[11px] border-l-transparent ${cornerClass}`}
                  />
                )}

                {/* Slot Icon + Large Bold Distant-Readable Name */}
                <div className="flex items-center justify-center gap-2 max-w-full px-8 sm:px-10">
                  {item?.icon && item.icon !== 'none' && (
                    <span className="shrink-0 text-[#F5D061]">
                      {renderSlotIcon(item.icon, 'w-5 h-5 sm:w-6 sm:h-6')}
                    </span>
                  )}
                  <span
                    className={`text-[15px] sm:text-[18px] md:text-[20px] lg:text-[22px] [@media(orientation:landscape)]:text-[18px] [@media(orientation:landscape)]:lg:text-[22px] font-black truncate max-w-full tracking-tight leading-tight ${
                      item ? colorPreset.text : 'text-slate-600'
                    }`}
                  >
                    {item ? item.name : '—'}
                  </span>
                </div>

                {/* Bottom-right slot number (1..4 left column, 5..8 right column) neatly inside border */}
                <span className="absolute bottom-1.5 right-2.5 text-[11px] sm:text-xs font-mono font-black leading-none text-slate-300/90 tabular-nums pointer-events-none">
                  {searchQuery.trim() ? slotPos : slotNumber1to8}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Bank Stepper & Large Touch-Friendly Page Navigation Bar (P1..P6) */}
      <div
        dir="ltr"
        className="shrink-0 bg-[#101116] px-1.5 sm:px-2.5 py-1.5 min-h-[46px] flex flex-wrap items-center justify-center md:flex-nowrap md:justify-between [@media(orientation:landscape)]:flex-nowrap [@media(orientation:landscape)]:justify-between gap-2 border-t border-white/10"
      >
        <div className="inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setBankIndex((b) => (b > 1 ? b - 1 : bankListCount));
              setPageIndex(1);
            }}
            aria-label="Previous Bank"
            className="w-8 h-[34px] rounded-lg bg-[#1C1E26] hover:bg-[#272A35] border border-white/12 text-slate-200 flex items-center justify-center"
          >
            <ChevronUp className="w-4 h-4" />
          </button>

          <div className="min-w-[78px] text-center leading-none inline-flex items-center justify-center gap-1">
            <span className="text-[12px] font-bold text-white whitespace-nowrap">
              {formatBankTitle(bankType, bankIndex)}
            </span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              ({filledCountInBank}/{SLOTS_PER_BANK})
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setBankIndex((b) => (b < bankListCount ? b + 1 : 1));
              setPageIndex(1);
            }}
            aria-label="Next Bank"
            className="w-8 h-[34px] rounded-lg bg-[#1C1E26] hover:bg-[#272A35] border border-white/12 text-slate-200 flex items-center justify-center"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>

        {/* Live MIDI Output feedback & Path indicator */}
        <div className="hidden lg:flex items-center justify-center gap-2 text-[10px] font-mono min-w-0 truncate flex-1 px-1">
          {lastMidiStatus ? (
            <span
              className={`truncate font-bold px-2 py-1 rounded border leading-none ${
                hasMidiOutput
                  ? 'bg-emerald-950 border-emerald-500/50 text-emerald-300'
                  : 'bg-amber-950 border-amber-500/50 text-amber-300'
              }`}
            >
              {hasMidiOutput
                ? `OUT: ${lastMidiStatus}`
                : `${lastMidiStatus} · ${isAr ? 'لا يوجد كابل MIDI' : 'No MIDI Out'}`}
            </span>
          ) : (
            <div className="flex items-center gap-3 text-slate-300 min-w-0 truncate">
              <span className="truncate text-[#F5D061]/90">{statusBarPath}</span>
              <span className="shrink-0 tabular-nums text-slate-200">
                Pos: {activePosDisplay}
                {selectedItemInfo
                  ? ` · M${selectedItemInfo.msb}/L${selectedItemInfo.lsb}/P${selectedItemInfo.pc}`
                  : ''}
              </span>
            </div>
          )}
        </div>

        <div className="inline-flex items-center gap-[6px] max-w-full overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setPageIndex((p) => (p > 1 ? p - 1 : PAGES_PER_BANK))}
            aria-label="Previous Page"
            className="min-w-[44px] h-[34px] rounded-lg bg-[#1C1E26] hover:bg-[#272A35] border border-white/12 text-slate-200 hover:text-white flex items-center justify-center shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="inline-flex items-center bg-[#181A22] border border-white/12 rounded-lg p-[3px] gap-[6px] shrink-0">
            {([1, 2, 3, 4, 5, 6] as const).map((p) => {
              const active = pageIndex === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPageIndex(p)}
                  className={`min-w-[44px] h-[34px] px-2.5 rounded-md text-[14px] font-mono font-bold leading-none flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#3A3E4A] text-white border border-white/20'
                      : 'text-[#60A5FA] hover:text-white hover:bg-[#242733] border border-transparent'
                  }`}
                >
                  P{p}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setPageIndex((p) => (p < PAGES_PER_BANK ? p + 1 : 1))}
            aria-label="Next Page"
            className="min-w-[44px] h-[34px] rounded-lg bg-[#1C1E26] hover:bg-[#272A35] border border-white/12 text-slate-200 hover:text-white flex items-center justify-center shrink-0"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* 5. Compact Bottom Arranger Control Bar (STRICTLY LTR, 2 sleek rows × 32px) */}
      <div
        dir="ltr"
        className="shrink-0 w-full bg-[#090A0D] border-t border-white/10 px-1.5 sm:px-2 py-1 space-y-0.5"
      >
        {/* Row 1 (32px): VAR 1..4 | FILL 1..4 | BREAK | Auto Fill */}
        <div className="w-full h-[32px] flex flex-nowrap items-stretch gap-1">
          <div className="flex-[4] min-w-0 grid grid-cols-4 bg-[#171920] border border-white/10 rounded-lg p-0.5 gap-0.5">
            {([1, 2, 3, 4] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => handleVariationClick(v)}
                className={`h-full rounded-md text-[10px] sm:text-xs font-black whitespace-nowrap leading-none ${
                  activeVar === v
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-200 hover:bg-[#242733]'
                }`}
              >
                VAR {v}
              </button>
            ))}
          </div>

          <div className="flex-[4] min-w-0 grid grid-cols-4 bg-[#171920] border border-white/10 rounded-lg p-0.5 gap-0.5">
            {([1, 2, 3, 4] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => handleFillClick(f)}
                className={`h-full rounded-md text-[10px] sm:text-xs font-bold whitespace-nowrap leading-none ${
                  activeFill === f
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-slate-200 hover:bg-[#242733]'
                }`}
              >
                FILL {f}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleBreakClick}
            className={`flex-[1.1] min-w-0 h-full rounded-lg border text-[10px] sm:text-xs font-black whitespace-nowrap px-1 leading-none ${
              isBreakActive
                ? 'bg-[#D4AF37] border-[#F5D061] text-[#0B0D12]'
                : 'bg-[#171920] border-white/10 text-slate-200 hover:bg-[#242733]'
            }`}
          >
            BREAK
          </button>

          <button
            type="button"
            onClick={handleToggleAutoFill}
            className="flex-[1.2] min-w-0 h-full rounded-lg bg-[#171920] border border-white/10 text-[10px] sm:text-xs font-bold text-slate-200 hover:bg-[#242733] inline-flex items-center justify-center gap-1 whitespace-nowrap px-1 leading-none"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                autoFillEnabled ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span>Auto Fill</span>
          </button>
        </div>

        {/* Row 2 (32px): INTRO 1..3 | Prominent Red Start ► / Stop ■ Centered | ENDING 1..3 */}
        <div className="w-full h-[32px] flex flex-nowrap items-stretch gap-1">
          <div className="flex-[3] min-w-0 grid grid-cols-3 bg-[#171920] border border-white/10 rounded-lg p-0.5 gap-0.5">
            {([1, 2, 3] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handleIntroClick(n)}
                className={`h-full rounded-md text-[10px] sm:text-xs font-bold whitespace-nowrap leading-none ${
                  activeIntro === n
                    ? 'bg-[#38BDF8] text-[#0B0D12]'
                    : 'text-slate-200 hover:bg-[#242733]'
                }`}
              >
                INTRO {n}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleStartStop}
            className={`flex-[2.2] min-w-0 h-full rounded-lg font-black text-xs sm:text-sm text-white border-2 inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-2 leading-none ${
              isPlaying
                ? 'bg-[#B91C1C] hover:bg-[#991B1B] border-red-300'
                : 'bg-[#FF0000] hover:bg-[#E11D1D] border-red-400'
            }`}
          >
            {isPlaying ? (
              <>
                <span>Stop</span>
                <Square className="w-3 h-3 fill-current shrink-0" />
              </>
            ) : (
              <>
                <span>Start</span>
                <Play className="w-3 h-3 fill-current shrink-0" />
              </>
            )}
          </button>

          <div className="flex-[3] min-w-0 grid grid-cols-3 bg-[#171920] border border-white/10 rounded-lg p-0.5 gap-0.5">
            {([1, 2, 3] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handleEndingClick(n)}
                className={`h-full rounded-md text-[10px] sm:text-xs font-bold whitespace-nowrap leading-none ${
                  activeEnding === n
                    ? 'bg-[#38BDF8] text-[#0B0D12]'
                    : 'text-slate-300 hover:text-white hover:bg-[#242733]'
                }`}
              >
                ENDING {n}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 6. Royal Black & Gold (Korg Pa5X Style) Per-Slot Edit Modal */}
      {editingSlot && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-[120] bg-black/80 flex items-center justify-center p-3"
          onClick={() => setEditingSlot(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] rounded-2xl bg-[#090A0E] border-2 border-[#D4AF37]/80 text-white overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-4 py-3 bg-[#141108] border-b border-[#D4AF37]/35 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#F5D061]" />
                <h3 className="text-sm sm:text-base font-black text-[#F5D061]">
                  {isAr
                    ? `تعديل الخانة #${editingSlot.visualSlot} (${formatBankTitle(bankType, bankIndex)})`
                    : `Edit Slot #${editingSlot.visualSlot} (${formatBankTitle(bankType, bankIndex)})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingSlot(null)}
                aria-label="Close"
                className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 flex items-center justify-center text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto">
              {/* Name Input */}
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#F5D061]">
                  {isAr ? 'اسم المربع' : 'Slot Name'}
                </label>
                <input
                  type="text"
                  value={editingSlot.name}
                  onChange={(e) => setEditingSlot({ ...editingSlot, name: e.target.value })}
                  placeholder={isAr ? 'اكتب اسم الصوت أو الإيقاع...' : 'Enter style or sound name...'}
                  className="w-full px-3 py-2 rounded-lg bg-[#12141B] border border-[#D4AF37]/40 text-sm font-bold text-white focus:outline-none focus:border-[#F5D061]"
                />
              </div>

              {/* Independent Color Picker */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-[#F5D061]">
                  {isAr ? 'لون مستقل لهذا المربع فقط' : 'Independent Color (This Slot Only)'}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {SLOT_COLOR_ORDER.map((cid) => {
                    const preset = SLOT_COLOR_PRESETS[cid];
                    const selected = editingSlot.color === cid;
                    return (
                      <button
                        key={cid}
                        type="button"
                        onClick={() => setEditingSlot({ ...editingSlot, color: cid })}
                        className={`px-2.5 py-2 rounded-lg border text-[11px] font-bold flex items-center gap-2 ${
                          selected
                            ? 'bg-[#1D180A] border-[#F5D061] text-[#FEF3C7]'
                            : 'bg-[#12141B] border-white/10 text-slate-300 hover:border-white/30'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full border shrink-0 ${preset.swatchBg}`} />
                        <span className="truncate">{isAr ? preset.labelAr : preset.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Icon Picker */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-[#F5D061]">
                  {isAr ? 'الأيقونة' : 'Icon'}
                </label>
                <div className="grid grid-cols-7 gap-1">
                  {SLOT_ICONS.map((ic) => {
                    const active = editingSlot.icon === ic.id;
                    return (
                      <button
                        key={ic.id}
                        type="button"
                        onClick={() => setEditingSlot({ ...editingSlot, icon: ic.id })}
                        title={ic.label}
                        className={`h-9 rounded-lg border flex items-center justify-center text-xs font-bold ${
                          active
                            ? 'bg-[#2B2108] border-[#F5D061] text-[#F5D061]'
                            : 'bg-[#12141B] border-white/10 text-slate-300 hover:border-white/30'
                        }`}
                      >
                        {ic.id === 'none' ? '—' : ic.render('w-4 h-4')}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* MSB / LSB / PC Inputs */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-[#F5D061]">
                  {isAr ? 'إحداثيات MIDI (MSB / LSB / PC)' : 'MIDI Address (MSB / LSB / PC)'}
                </label>
                <div dir="ltr" className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="block text-[10px] font-mono text-slate-400 mb-0.5">MSB (0–127)</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={editingSlot.msb}
                      onChange={(e) =>
                        setEditingSlot({ ...editingSlot, msb: clampMidiByte(Number(e.target.value)) })
                      }
                      className="w-full px-2.5 py-2 rounded-lg bg-[#12141B] border border-[#D4AF37]/40 text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-[#F5D061]"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] font-mono text-slate-400 mb-0.5">LSB (0–127)</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={editingSlot.lsb}
                      onChange={(e) =>
                        setEditingSlot({ ...editingSlot, lsb: clampMidiByte(Number(e.target.value)) })
                      }
                      className="w-full px-2.5 py-2 rounded-lg bg-[#12141B] border border-[#D4AF37]/40 text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-[#F5D061]"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] font-mono text-slate-400 mb-0.5">PC (0–127)</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={editingSlot.pc}
                      onChange={(e) =>
                        setEditingSlot({ ...editingSlot, pc: clampMidiByte(Number(e.target.value)) })
                      }
                      className="w-full px-2.5 py-2 rounded-lg bg-[#12141B] border border-[#D4AF37]/40 text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-[#F5D061]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-3 bg-[#101116] border-t border-white/10 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetEditingSlot}
                className="px-3 py-2 rounded-lg bg-[#1B1D24] hover:bg-[#272A34] border border-white/15 text-xs font-bold text-slate-300 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isAr ? 'استعادة الافتراضي' : 'Reset'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  className="px-3.5 py-2 rounded-lg bg-[#1B1D24] hover:bg-[#272A34] border border-white/15 text-xs font-bold text-slate-200"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditingSlot}
                  className="px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C14D] border border-[#FEF08A] text-xs font-black text-[#090A0E] inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حفظ التعديلات' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* 7. Quick Main Menu & Search Modal (for Landscape Full-Screen navigation) */}
      {isMainMenuOpen && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-[125] bg-black/80 flex items-center justify-center p-3"
          onClick={() => setIsMainMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] rounded-2xl bg-[#090A0E] border-2 border-[#D4AF37]/80 text-white overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-[#141108] border-b border-[#D4AF37]/35 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#F5D061]" />
                <h3 className="text-sm font-black text-[#F5D061]">
                  {isAr ? 'القائمة الرئيسية والبحث السريع' : 'Main Menu & Quick Search'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsMainMenuOpen(false)}
                aria-label="Close"
                className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 flex items-center justify-center text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 space-y-3">
              {/* Quick Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 left-3 pointer-events-none" />
                <input
                  type="text"
                  dir="ltr"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isAr ? 'بحث في أسماء الأصوات والإيقاعات...' : 'Search names...'}
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#12141B] border border-[#D4AF37]/40 text-xs font-bold text-white placeholder:text-slate-500 focus:outline-none focus:border-[#F5D061]"
                />
              </div>

              {/* Navigation Grid */}
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { id: 'stage' as const, ar: 'شاشة المسرح', en: 'Stage Screen', icon: <LayoutGrid className="w-4 h-4 text-[#38BDF8]" /> },
                  { id: 'settings' as const, ar: 'إعدادات MIDI', en: 'MIDI Settings', icon: <Settings className="w-4 h-4 text-[#F5D061]" /> },
                  { id: 'pa_manager' as const, ar: 'مدير السيتات', en: 'Set Manager', icon: <FolderCog className="w-4 h-4 text-[#4ADE80]" /> },
                  { id: 'tashreeq' as const, ar: 'تشريق المقامات', en: 'Scale Tuning', icon: <Sliders className="w-4 h-4 text-[#FACC15]" /> },
                  { id: 'effects' as const, ar: 'الميكسر والـ EQ', en: 'MAXX EQ', icon: <Sparkles className="w-4 h-4 text-[#C084FC]" /> },
                  { id: 'pitch' as const, ar: 'بيتش باند', en: 'Pitch Bend', icon: <MoveHorizontal className="w-4 h-4 text-[#7DD3FC]" /> },
                  { id: 'bass' as const, ar: 'الباز التلقائي', en: 'Auto-Bass', icon: <Activity className="w-4 h-4 text-[#38BDF8]" /> },
                  { id: 'breath' as const, ar: 'النفخ بالميكرو', en: 'Breath', icon: <Wind className="w-4 h-4 text-[#38BDF8]" /> },
                ].map((nav) => (
                  <button
                    key={nav.id}
                    type="button"
                    onClick={() => {
                      setIsMainMenuOpen(false);
                      if (onNavigateTab) {
                        onNavigateTab(nav.id);
                      } else {
                        window.dispatchEvent(
                          new CustomEvent('korg-app-navigate-tab', { detail: { tab: nav.id } })
                        );
                      }
                    }}
                    className="px-3 py-2.5 rounded-xl bg-[#14161E] hover:bg-[#1E222E] border border-white/10 hover:border-[#D4AF37]/60 flex items-center gap-2 text-xs font-bold text-slate-100"
                  >
                    {nav.icon}
                    <span className="truncate">{isAr ? nav.ar : nav.en}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
