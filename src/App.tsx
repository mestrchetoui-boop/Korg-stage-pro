/**
 * KORG Oriental Commander (متحكم كورج الشرقي)
 * Professional Web MIDI Controller for Korg Arranger & Synthesizer Workstations
 */

import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { KorgStageView } from './components/KorgStageView';
import { TashreeqSection } from './components/TashreeqSection';
import { PitchPageSection } from './components/PitchPageSection';
import { KaraokePageSection } from './components/KaraokePageSection';
import { AutoBassPageSection } from './components/AutoBassPageSection';
import { BreathPageSection } from './components/BreathPageSection';
import { MidiSettingsSection } from './components/MidiSettingsSection';
import { PaManagerSection } from './components/PaManagerSection';
import { EffectsMixerSection } from './components/EffectsMixerSection';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProActivationModal } from './components/ProActivationModal';
import { DeveloperKeygenModal } from './components/DeveloperKeygenModal';
import { UiCustomizationDrawer } from './components/UiCustomizationDrawer';
import { AutoUpdateModal } from './components/AutoUpdateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { appAutoUpdater, AutoUpdateState } from './services/pwaUpdater';
import {
  UiCustomizationSettings,
  UI_THEME_PRESETS,
  loadUiSettings,
  saveUiSettings,
} from './data/uiThemes';

import { NoteName, NoteTuning, KorgModelProfile, MidiChannelSettings } from './types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES, KORG_MODELS } from './data/korgPresets';
import { midiEngine } from './services/midiEngine';
import { bleMidiService } from './services/bleMidiService';
import { audioEngine } from './services/audioEngine';
import { isProActivated } from './services/licenseService';
import { KeyboardEngineMode, KEYBOARD_MODE_STORAGE_KEY } from './services/korgExtraMidi';
import {
  YamahaModelId,
  YAMAHA_MODEL_STORAGE_KEY,
  getYamahaModelSpec,
} from './services/yamahaMidi';
import {
  SmartModelId,
  applySmartModelConfiguration,
  getSmartModelSetupGuide,
  getSmartModelSpec,
  loadSavedSmartModelId,
} from './services/protocolRouter';
import {
  ShieldAlert,
  Cpu,
  X,
  HelpCircle,
  Usb,
  Bluetooth,
  Pin,
  Minus,
  Plus,
  Maximize2,
  Minimize2,
  GripHorizontal,
  Sliders,
  MoveHorizontal,
  Mic,
  Activity,
  Wind,
  Sparkles,
  FolderCog,
  Settings,
} from 'lucide-react';
import {
  FloatingPipWindow,
  KaraokePipActions,
  KaraokePipStatus,
} from './components/FloatingPipWindow';
import { autoBassEngine, AutoBassState } from './services/autoBassEngine';
import { tapticSoundEngine } from './services/tapticSoundEngine';

type AppTabId =
  | 'stage'
  | 'tashreeq'
  | 'pitch'
  | 'karaoke'
  | 'bass'
  | 'breath'
  | 'effects'
  | 'pa_manager'
  | 'settings';

export default function App() {
  const [lang, setLang] = useState<'ar' | 'en'>(() => {
    try {
      const saved = localStorage.getItem('korg_lang');
      return saved === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const [activeTab, setActiveTab] = useState<'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings'>(() => {
    const validTabs = new Set(['stage', 'tashreeq', 'pitch', 'karaoke', 'bass', 'breath', 'effects', 'pa_manager', 'settings']);
    try {
      const fromSession = sessionStorage.getItem('korg_active_tab');
      if (fromSession && validTabs.has(fromSession)) {
        return fromSession as 'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings';
      }
    } catch {}
    try {
      const saved = localStorage.getItem('korg_active_tab');
      if (saved && validTabs.has(saved)) {
        return saved as 'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings';
      }
    } catch {}
    return 'stage';
  });

  const [currentModel, setCurrentModel] = useState<KorgModelProfile>(() => {
    const pa600Default = KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
    try {
      const savedId = localStorage.getItem('korg_selected_model_id');
      return (savedId && KORG_MODELS.find(m => m.id === savedId)) || pa600Default;
    } catch {
      return pa600Default;
    }
  });

  const [channels, setChannels] = useState<MidiChannelSettings>(() => midiEngine.getChannels());
  const [restoreRevision, setRestoreRevision] = useState<number>(0);

  const [isPro, setIsPro] = useState<boolean>(() => isProActivated());
  const [proModal, setProModal] = useState<{ open: boolean; feature?: string }>({ open: false });
  const [devModalOpen, setDevModalOpen] = useState<boolean>(false);
  const devTapTimestampsRef = React.useRef<number[]>([]);

  const [isMidiConnected, setIsMidiConnected] = useState<boolean>(false);
  const [selectedOutputName, setSelectedOutputName] = useState<string>('KORG Workstation');
  const [panicToast, setPanicToast] = useState<boolean>(false);
  const [isUiDrawerOpen, setIsUiDrawerOpen] = useState<boolean>(false);
  const [uiSettings, setUiSettings] = useState<UiCustomizationSettings>(() => loadUiSettings());
  const [autoUpdateState, setAutoUpdateState] = useState<AutoUpdateState>(() =>
    appAutoUpdater.getState()
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const wakeLockRef = React.useRef<{ release: () => Promise<void> } | null>(null);
  const [activeBrand, setActiveBrand] = useState<'korg' | 'yamaha'>(() => {
    try {
      const saved = localStorage.getItem('korg_active_brand');
      return saved === 'yamaha' ? 'yamaha' : 'korg';
    } catch {
      return 'korg';
    }
  });
  const [keyboardMode, setKeyboardMode] = useState<KeyboardEngineMode>(() => {
    try {
      const saved = localStorage.getItem(KEYBOARD_MODE_STORAGE_KEY);
      return saved === 'kronos' ? 'kronos' : 'pa_series';
    } catch {
      return 'pa_series';
    }
  });
  const [yamahaModel, setYamahaModel] = useState<YamahaModelId>(() => {
    try {
      const saved = localStorage.getItem(YAMAHA_MODEL_STORAGE_KEY);
      if (saved === 'psr_a5000' || saved === 'genos' || saved === 'psr_sx' || saved === 'psr_or700_a3000') {
        return saved;
      }
    } catch {}
    return 'psr_a5000';
  });
  const [smartModelId, setSmartModelId] = useState<SmartModelId>(() => loadSavedSmartModelId());
  const [isConnectionGuideOpen, setIsConnectionGuideOpen] = useState<boolean>(false);
  const [protocolNotice, setProtocolNotice] = useState<string | null>(null);

  // Smart Floating PiP Window State (Opt-in, Dismiss on X, Minimize to small edge icon)
  const [bassState, setBassState] = useState<AutoBassState>(() => autoBassEngine.getState());
  const [karaokeMounted, setKaraokeMounted] = useState<boolean>(() => activeTab === 'karaoke');
  const [karaokeStatus, setKaraokeStatus] = useState<KaraokePipStatus>({
    hasTrack: false,
    trackName: '',
    isPlaying: false,
    isRecordingMix: false,
    recordingSeconds: 0,
    currentTime: 0,
    duration: 0,
    vocalRemoverOn: false,
    isLoop: false,
  });
  const karaokeActionsRef = React.useRef<KaraokePipActions | null>(null);

  const [bassPipEnabled, setBassPipEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('korg_bass_pip_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [karaokePipEnabled, setKaraokePipEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('korg_karaoke_pip_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [bassPipDismissed, setBassPipDismissed] = useState<boolean>(false);
  const [karaokePipDismissed, setKaraokePipDismissed] = useState<boolean>(false);
  const [bassDismissedRestorable, setBassDismissedRestorable] = useState<boolean>(false);
  const [karaokeDismissedRestorable, setKaraokeDismissedRestorable] = useState<boolean>(false);
  const [isPipMinimized, setIsPipMinimized] = useState<boolean>(false);

  const [tapticEnabled, setTapticEnabled] = useState<boolean>(() => tapticSoundEngine.isEnabled());
  const [midiPulseActive, setMidiPulseActive] = useState<boolean>(false);
  const [midiPulseDir, setMidiPulseDir] = useState<'tx' | 'rx'>('tx');
  const midiPulseTimerRef = React.useRef<number | null>(null);

  // Manual Float Toggle State for non-stage tabs (Default is fullscreen view)
  const [isTabFloating, setIsTabFloating] = useState<boolean>(false);
  const [tabWinSize, setTabWinSize] = useState<{ width: number; height: number }>(() => {
    if (typeof window === 'undefined') return { width: 760, height: 540 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = vw >= 768 ? Math.min(860, vw - 48) : Math.max(300, vw - 16);
    const height = Math.min(Math.max(320, Math.round(vh * 0.74)), Math.max(260, vh - 126));
    return { width, height };
  });
  const [tabWinPos, setTabWinPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 112 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = vw >= 768 ? Math.min(860, vw - 48) : Math.max(300, vw - 16);
    const height = Math.min(Math.max(320, Math.round(vh * 0.74)), Math.max(260, vh - 126));
    return {
      x: Math.max(8, Math.round((vw - width) / 2)),
      y: Math.max(8, Math.min(114, vh - height - 12)),
    };
  });
  const [isTabWinMinimized, setIsTabWinMinimized] = useState<boolean>(false);
  const [isTabWinMaximized, setIsTabWinMaximized] = useState<boolean>(false);
  const tabWinRef = React.useRef<HTMLDivElement | null>(null);
  const tabWinDragRef = React.useRef<{ offsetX: number; offsetY: number } | null>(null);
  const tabWinResizeRef = React.useRef<{
    edge: string;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startPosX: number;
    startPosY: number;
  } | null>(null);

  // Always start in Equal Temperament (0 cents) on open without sending any SysEx automatically
  const [tunings, setTunings] = useState<Record<NoteName, NoteTuning>>(() => {
    const initial: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach(note => {
      initial[note] = {
        note,
        nameAr: NOTE_ARABIC_NAMES[note].ar,
        nameEn: note,
        isQuarterTone: false,
        cents: 0,
      };
    });
    return initial;
  });

  // Persist user settings automatically (keep structural layout LTR across all languages)
  useEffect(() => {
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = lang;
    try { localStorage.setItem('korg_lang', lang); } catch {}
  }, [lang]);

  useEffect(() => {
    const persistTab = () => {
      try { sessionStorage.setItem('korg_active_tab', activeTab); } catch {}
      try { localStorage.setItem('korg_active_tab', activeTab); } catch {}
    };
    persistTab();
    const handleBackgroundFlush = () => {
      if (document.visibilityState === 'hidden') {
        persistTab();
      }
    };
    document.addEventListener('visibilitychange', handleBackgroundFlush);
    window.addEventListener('pagehide', persistTab);
    return () => {
      document.removeEventListener('visibilitychange', handleBackgroundFlush);
      window.removeEventListener('pagehide', persistTab);
    };
  }, [activeTab]);

  useEffect(() => {
    try { localStorage.setItem('korg_selected_model_id', currentModel.id); } catch {}
  }, [currentModel]);

  useEffect(() => {
    try { localStorage.setItem('korg_active_tunings', JSON.stringify(tunings)); } catch {}
  }, [tunings]);

  useEffect(() => {
    saveUiSettings(uiSettings);
    document.documentElement.style.setProperty('--ui-brightness', `${uiSettings.brightness}%`);
    document.documentElement.style.setProperty('--app-text-color', uiSettings.appTextColor || '#F8FAFC');
    document.documentElement.dataset.customAppText = uiSettings.customAppTextActive ? 'true' : 'false';
  }, [uiSettings]);

  useEffect(() => {
    return appAutoUpdater.subscribe(setAutoUpdateState);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('korg_active_brand', activeBrand); } catch {}
  }, [activeBrand]);

  useEffect(() => {
    try { localStorage.setItem(KEYBOARD_MODE_STORAGE_KEY, keyboardMode); } catch {}
  }, [keyboardMode]);

  useEffect(() => {
    try { localStorage.setItem(YAMAHA_MODEL_STORAGE_KEY, yamahaModel); } catch {}
  }, [yamahaModel]);

  useEffect(() => {
    if (activeTab === 'karaoke') {
      setKaraokeMounted(true);
    }
    if (activeTab !== 'stage') {
      setIsTabWinMinimized(false);
    }
  }, [activeTab]);

  // Keep floating tab window within viewport bounds on orientation/window resize
  useEffect(() => {
    const clampToViewport = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setTabWinSize((prev) => ({
        width: Math.max(280, Math.min(prev.width, vw - 12)),
        height: Math.max(220, Math.min(prev.height, vh - 16)),
      }));
      setTabWinPos((prev) => ({
        x: Math.max(4, Math.min(prev.x, Math.max(4, vw - 140))),
        y: Math.max(4, Math.min(prev.y, Math.max(4, vh - 64))),
      }));
    };
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, []);

  useEffect(() => {
    return autoBassEngine.subscribe(setBassState);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('korg_bass_pip_enabled', String(bassPipEnabled)); } catch {}
  }, [bassPipEnabled]);

  useEffect(() => {
    try { localStorage.setItem('korg_karaoke_pip_enabled', String(karaokePipEnabled)); } catch {}
  }, [karaokePipEnabled]);

  // Global iPhone Taptic UI click feedback (excludes live musical piano/scale keys & sliders via [data-no-taptic="true"])
  useEffect(() => {
    const unsubTaptic = tapticSoundEngine.subscribe(setTapticEnabled);
    const onGlobalPointerDown = (e: PointerEvent) => {
      if (!tapticSoundEngine.isEnabled()) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-no-taptic="true"]')) return;
      if (
        target.closest(
          'input[type="range"], input[type="text"], input[type="number"], input[type="url"], input[type="password"], input[type="color"], textarea'
        )
      ) {
        return;
      }
      if (
        target.closest(
          'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), select, a[href], summary, input[type="checkbox"], input[type="radio"]'
        )
      ) {
        tapticSoundEngine.playClick();
      }
    };
    window.addEventListener('pointerdown', onGlobalPointerDown, { capture: true, passive: true });
    return () => {
      unsubTaptic();
      window.removeEventListener('pointerdown', onGlobalPointerDown, { capture: true });
    };
  }, []);

  // Live Header MIDI Activity Pulse LED (flashes Ice Cyan on TX, Emerald on RX)
  useEffect(() => {
    const unsubActivity = midiEngine.subscribeActivity((dir) => {
      setMidiPulseDir(dir);
      setMidiPulseActive(true);
      if (midiPulseTimerRef.current !== null) {
        window.clearTimeout(midiPulseTimerRef.current);
      }
      midiPulseTimerRef.current = window.setTimeout(() => {
        midiPulseTimerRef.current = null;
        setMidiPulseActive(false);
      }, 135);
    });
    return () => {
      unsubActivity();
      if (midiPulseTimerRef.current !== null) {
        window.clearTimeout(midiPulseTimerRef.current);
        midiPulseTimerRef.current = null;
      }
    };
  }, []);

  // Sync browser Fullscreen state
  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(document.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    syncFullscreen();
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  // Keep screen awake during Stage performance or Fullscreen fixation
  useEffect(() => {
    let active = true;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock || (!isFullscreen && activeTab !== 'stage')) return;
        if (document.visibilityState !== 'visible') return;
        const lock = await nav.wakeLock.request('screen');
        if (!active) {
          lock.release().catch(() => {});
          return;
        }
        wakeLockRef.current = lock;
      } catch {}
    };

    if (activeTab === 'stage' || isFullscreen) {
      requestWakeLock();
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && (activeTab === 'stage' || isFullscreen)) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [activeTab, isFullscreen]);

  const toggleFullscreen = async () => {
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else {
        if (el.requestFullscreen) {
          await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
      }
    } catch {}
  };

  // Initialize MIDI & Audio engines (NO SysEx sent on open or MIDI connect)
  useEffect(() => {
    try {
      audioEngine.setTunings(tunings);
      midiEngine.setInitialTunings(tunings);
    } catch {}

    const syncMidiState = () => {
      try {
        const usbConnected = midiEngine.hasConnectedOutput();
        const bleConnected = bleMidiService.isConnected();
        setIsMidiConnected(usbConnected || bleConnected);
        setChannels(midiEngine.getChannels());
        setCurrentModel(midiEngine.getModel());
        const outName = midiEngine.getSelectedOutputName();
        const bleName = bleMidiService.getDeviceName();
        if (outName && bleConnected) {
          setSelectedOutputName(`${outName} + BLE`);
        } else if (outName) {
          setSelectedOutputName(outName);
        } else if (bleConnected) {
          setSelectedOutputName(bleName || 'Bluetooth MIDI');
        } else {
          setSelectedOutputName('KORG Workstation');
        }
      } catch {}
    };

    let unsubState: () => void = () => {};
    let unsubBleState: () => void = () => {};

    try {
      unsubState = midiEngine.subscribeState(syncMidiState);
    } catch {}
    try {
      unsubBleState = bleMidiService.subscribeState(syncMidiState);
    } catch {}

    try {
      void midiEngine
        .initialize()
        .then(() => {
          syncMidiState();
        })
        .catch(() => {
          syncMidiState();
        });
    } catch {
      syncMidiState();
    }

    return () => {
      try {
        unsubState();
      } catch {}
      try {
        unsubBleState();
      } catch {}
    };
  }, []);

  const handleBackupRestored = (restoredCount?: number) => {
    let nextLang: 'ar' | 'en' = lang;
    try {
      const savedLang = localStorage.getItem('korg_lang');
      if (savedLang === 'ar' || savedLang === 'en') {
        nextLang = savedLang;
        setLang(savedLang);
        document.documentElement.dir = 'ltr';
        document.documentElement.lang = savedLang;
      }
    } catch {}

    const nextSmartId = loadSavedSmartModelId();
    const spec = getSmartModelSpec(nextSmartId);
    setSmartModelId(nextSmartId);

    try {
      const savedBrand = localStorage.getItem('korg_active_brand');
      setActiveBrand(savedBrand === 'yamaha' || savedBrand === 'korg' ? savedBrand : spec.brand);
    } catch {
      setActiveBrand(spec.brand);
    }

    try {
      const savedKbMode = localStorage.getItem(KEYBOARD_MODE_STORAGE_KEY);
      setKeyboardMode(savedKbMode === 'kronos' || savedKbMode === 'pa_series' ? savedKbMode : spec.keyboardMode);
    } catch {
      setKeyboardMode(spec.keyboardMode);
    }

    try {
      const savedYamaha = localStorage.getItem(YAMAHA_MODEL_STORAGE_KEY);
      if (savedYamaha === 'psr_a5000' || savedYamaha === 'genos' || savedYamaha === 'psr_sx' || savedYamaha === 'psr_or700_a3000') {
        setYamahaModel(savedYamaha);
      } else if (spec.yamahaModelId) {
        setYamahaModel(spec.yamahaModelId);
      }
    } catch {}

    setCurrentModel(midiEngine.getModel());
    setChannels(midiEngine.getChannels());
    setUiSettings(loadUiSettings());

    try {
      const rawTunings = localStorage.getItem('korg_active_tunings');
      if (rawTunings) {
        const parsed = JSON.parse(rawTunings) as Partial<Record<NoteName, NoteTuning>>;
        const restoredTunings: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
        let allValid = true;
        NOTE_NAMES.forEach((note) => {
          const item = parsed?.[note];
          if (item && typeof item.cents === 'number' && typeof item.isQuarterTone === 'boolean') {
            restoredTunings[note] = {
              note,
              nameAr: item.nameAr || NOTE_ARABIC_NAMES[note].ar,
              nameEn: item.nameEn || note,
              isQuarterTone: item.isQuarterTone,
              cents: item.cents,
            };
          } else {
            allValid = false;
          }
        });
        if (allValid) {
          setTunings(restoredTunings);
          audioEngine.setTunings(restoredTunings);
          midiEngine.setInitialTunings(restoredTunings);
        }
      }
    } catch {}

    setIsPro(isProActivated());
    setRestoreRevision(r => r + 1);

    const noticeText = nextLang === 'ar'
      ? `تمت استعادة النسخة الاحتياطية وتطبيق ${typeof restoredCount === 'number' ? restoredCount : 'جميع'} الإعدادات بنجاح!`
      : `Backup restored and ${typeof restoredCount === 'number' ? restoredCount : 'all'} settings applied!`;
    setProtocolNotice(noticeText);
    window.setTimeout(() => {
      setProtocolNotice((prev) => (prev === noticeText ? null : prev));
    }, 3500);
  };

  const openProModal = (featureLabel?: string) => {
    setProModal({ open: true, feature: featureLabel });
  };

  const handleDevSignatureTap = () => {
    const now = Date.now();
    const recentTaps = devTapTimestampsRef.current.filter(ts => now - ts <= 3000);
    recentTaps.push(now);
    if (recentTaps.length >= 5) {
      devTapTimestampsRef.current = [];
      setDevModalOpen(true);
    } else {
      devTapTimestampsRef.current = recentTaps;
    }
  };

  const handleChangeSmartModel = (nextId: SmartModelId) => {
    const spec = applySmartModelConfiguration(nextId, {
      resetChannelsToFactory: false,
      autoRouteChannels: true,
    });
    setSmartModelId(spec.id);
    setActiveBrand(spec.brand);
    setKeyboardMode(spec.keyboardMode);
    if (spec.yamahaModelId) {
      setYamahaModel(spec.yamahaModelId);
    }
    setCurrentModel(midiEngine.getModel());
    setChannels(midiEngine.getChannels());
    const currentLangIsAr = lang === 'ar';
    const noticeText = currentLangIsAr
      ? `${spec.label} · ${spec.protocolSummaryAr}`
      : `${spec.label} · ${spec.protocolSummaryEn}`;
    setProtocolNotice(noticeText);
    window.setTimeout(() => {
      setProtocolNotice((prev) => (prev === noticeText ? null : prev));
    }, 3000);
  };

  const handlePanic = () => {
    midiEngine.sendPanic();
    audioEngine.stopAllNotes();
    audioEngine.stopRhythm();
    setPanicToast(true);
    setTimeout(() => setPanicToast(false), 2500);
  };

  const isAr = lang === 'ar';
  const activeSmartModel = getSmartModelSpec(smartModelId);
  const activeQuarterNotes = NOTE_NAMES.filter(n => tunings[n].isQuarterTone);
  const activeTheme = UI_THEME_PRESETS[uiSettings.theme] || UI_THEME_PRESETS.gold;

  const bassIsActive = bassState.isPlaying || bassState.isRecording;
  const karaokeIsActive = karaokeStatus.isPlaying || karaokeStatus.isRecordingMix;

  const showBassPip = activeTab !== 'bass' && (bassPipEnabled || bassIsActive) && !bassPipDismissed;
  const showKaraokePip = activeTab !== 'karaoke' && (karaokePipEnabled || karaokeIsActive) && !karaokePipDismissed;

  const canRestoreBassPip = activeTab !== 'bass' && bassPipDismissed && (bassIsActive || bassDismissedRestorable);
  const canRestoreKaraokePip = activeTab !== 'karaoke' && karaokePipDismissed && (karaokeIsActive || karaokeDismissedRestorable);

  const handleToggleBassPip = () => {
    if (bassPipEnabled) {
      setBassPipEnabled(false);
      setBassPipDismissed(true);
      setBassDismissedRestorable(false);
    } else {
      setBassPipEnabled(true);
      setBassPipDismissed(false);
      setBassDismissedRestorable(false);
      setIsPipMinimized(false);
    }
  };

  const handleToggleKaraokePip = () => {
    if (karaokePipEnabled) {
      setKaraokePipEnabled(false);
      setKaraokePipDismissed(true);
      setKaraokeDismissedRestorable(false);
    } else {
      setKaraokePipEnabled(true);
      setKaraokePipDismissed(false);
      setKaraokeDismissedRestorable(false);
      setIsPipMinimized(false);
    }
  };

  const handleCloseFloatingPip = () => {
    if (showBassPip) {
      setBassPipEnabled(false);
      setBassPipDismissed(true);
      setBassDismissedRestorable(true);
    }
    if (showKaraokePip) {
      setKaraokePipEnabled(false);
      setKaraokePipDismissed(true);
      setKaraokeDismissedRestorable(true);
    }
  };

  const handleRestoreFloatingPip = () => {
    if (canRestoreBassPip) {
      setBassPipEnabled(true);
      setBassPipDismissed(false);
      setBassDismissedRestorable(false);
    }
    if (canRestoreKaraokePip) {
      setKaraokePipEnabled(true);
      setKaraokePipDismissed(false);
      setKaraokeDismissedRestorable(false);
    }
    setIsPipMinimized(false);
  };

  const handleQuickScroll = (direction: 'up' | 'down') => {
    const maxScroll = Math.max(
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0,
      document.getElementById('root')?.scrollHeight || 0
    );
    const targetY = direction === 'up' ? 0 : maxScroll;
    try {
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, targetY);
    }
    [
      document.scrollingElement,
      document.documentElement,
      document.body,
      document.getElementById('root'),
    ].forEach((el) => {
      if (!el) return;
      try {
        el.scrollTo({ top: targetY, behavior: 'smooth' });
      } catch {
        (el as HTMLElement).scrollTop = targetY;
      }
    });
  };

  const handleTabWinDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isTabWinMaximized) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, a')) return;
    tabWinDragRef.current = {
      offsetX: e.clientX - tabWinPos.x,
      offsetY: e.clientY - tabWinPos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleTabWinDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = tabWinDragRef.current;
    if (!drag) return;
    const nextX = e.clientX - drag.offsetX;
    const nextY = e.clientY - drag.offsetY;
    const maxX = Math.max(8, window.innerWidth - 120);
    const maxY = Math.max(8, window.innerHeight - 56);
    setTabWinPos({
      x: Math.max(-Math.round(tabWinSize.width * 0.4), Math.min(maxX, nextX)),
      y: Math.max(4, Math.min(maxY, nextY)),
    });
  };

  const handleTabWinDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tabWinDragRef.current) {
      tabWinDragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  const handleTabWinResizeStart = (edge: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isTabWinMaximized || isTabWinMinimized) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = tabWinRef.current?.getBoundingClientRect();
    tabWinResizeRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startW: rect?.width || tabWinSize.width,
      startH: rect?.height || tabWinSize.height,
      startPosX: tabWinPos.x,
      startPosY: tabWinPos.y,
    };
  };

  const handleTabWinResizeMove = (e: React.PointerEvent<HTMLElement>) => {
    const r = tabWinResizeRef.current;
    if (!r) return;
    e.stopPropagation();
    const dx = e.clientX - r.startX;
    const dy = e.clientY - r.startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let nextW = r.startW;
    let nextH = r.startH;
    let nextX = r.startPosX;
    let nextY = r.startPosY;

    if (r.edge.includes('right')) {
      nextW = Math.max(280, Math.min(vw - r.startPosX - 4, r.startW + dx));
    }
    if (r.edge.includes('left')) {
      const candidateW = r.startW - dx;
      if (candidateW >= 280 && r.startPosX + dx >= 4) {
        nextW = candidateW;
        nextX = r.startPosX + dx;
      }
    }
    if (r.edge.includes('bottom')) {
      nextH = Math.max(220, Math.min(vh - r.startPosY - 4, r.startH + dy));
    }
    if (r.edge.includes('top')) {
      const candidateH = r.startH - dy;
      if (candidateH >= 220 && r.startPosY + dy >= 4) {
        nextH = candidateH;
        nextY = r.startPosY + dy;
      }
    }

    setTabWinSize({ width: Math.round(nextW), height: Math.round(nextH) });
    if (nextX !== tabWinPos.x || nextY !== tabWinPos.y) {
      setTabWinPos({ x: Math.round(nextX), y: Math.round(nextY) });
    }
  };

  const handleTabWinResizeEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (tabWinResizeRef.current) {
      tabWinResizeRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  const handleTabWinZoom = (factor: number) => {
    if (isTabWinMaximized) setIsTabWinMaximized(false);
    if (isTabWinMinimized) setIsTabWinMinimized(false);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setTabWinSize((prev) => {
      const nextW = Math.max(280, Math.min(vw - 12, Math.round(prev.width * factor)));
      const nextH = Math.max(220, Math.min(vh - 16, Math.round(prev.height * factor)));
      setTabWinPos((p) => ({
        x: Math.max(6, Math.min(p.x, Math.max(6, vw - nextW - 6))),
        y: Math.max(6, Math.min(p.y, Math.max(6, vh - nextH - 6))),
      }));
      return { width: nextW, height: nextH };
    });
  };

  const TAB_WINDOW_META: Record<Exclude<AppTabId, 'stage'>, { titleAr: string; titleEn: string; icon: React.ReactNode }> = {
    tashreeq: {
      titleAr: 'تشريق المقامات (Scale Tuning)',
      titleEn: 'Scale Tuning (Tashreeq)',
      icon: <Sliders className="w-4 h-4 text-[#F5D061]" />,
    },
    pitch: {
      titleAr: 'بيتش ومودوليشن (Pitch & Mod)',
      titleEn: 'Pitch & Modulation',
      icon: <MoveHorizontal className="w-4 h-4 text-[#7DD3FC]" />,
    },
    karaoke: {
      titleAr: 'استوديو الكاريوكي (Karaoke)',
      titleEn: 'Karaoke Studio',
      icon: <Mic className="w-4 h-4 text-[#F5D061]" />,
    },
    bass: {
      titleAr: 'عازف الباز التلقائي (Auto-Bass)',
      titleEn: 'Auto-Bass Engine',
      icon: <Activity className="w-4 h-4 text-[#38BDF8]" />,
    },
    breath: {
      titleAr: 'النفخ بالميكروفون (Breath Controller)',
      titleEn: 'Breath Controller',
      icon: <Wind className="w-4 h-4 text-[#38BDF8]" />,
    },
    effects: {
      titleAr: 'الماسترينغ والمؤثرات (MAXX EQ)',
      titleEn: 'MAXX EQ & Audio Mixer',
      icon: <Sparkles className="w-4 h-4 text-[#BAE6FD]" />,
    },
    pa_manager: {
      titleAr: 'إدارة السيتات والبادات (Set Manager)',
      titleEn: 'Set & Pad Manager',
      icon: <FolderCog className="w-4 h-4 text-[#F5D061]" />,
    },
    settings: {
      titleAr: 'إعدادات MIDI والأجهزة',
      titleEn: 'MIDI Setup & Preferences',
      icon: <Settings className="w-4 h-4 text-[#BAE6FD]" />,
    },
  };

  const isFloatingTabOpen = activeTab !== 'stage';
  const activeTabMeta = activeTab !== 'stage' ? TAB_WINDOW_META[activeTab] : null;

  return (
    <div
      dir="ltr"
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className="safe-area-fullscreen stage-smooth-surface min-h-full h-auto w-full m-0 p-0 border-0 rounded-none touch-pan-y bg-[#050507] text-[#F8FAFC] flex flex-col font-sans selection:bg-[#38BDF8]/25 selection:text-[#BAE6FD]"
    >
      <div dir="ltr" className="flex-1 flex flex-col w-full ui-brightness-target m-0 p-0 border-0 rounded-none bg-[#050507]">
      
      {/* Top Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        lang={lang}
        setLang={setLang}
        onPanic={handlePanic}
        onOpenUiSettings={() => setIsUiDrawerOpen(true)}
        onSignatureTap={handleDevSignatureTap}
        onOpenPro={() => openProModal()}
        themeId={uiSettings.theme}
        isMidiConnected={isMidiConnected}
        selectedOutputName={selectedOutputName}
        isPro={isPro}
        activeBrand={activeBrand}
        onSelectBrand={setActiveBrand}
        keyboardMode={keyboardMode}
        onChangeKeyboardMode={setKeyboardMode}
        yamahaModel={yamahaModel}
        onChangeYamahaModel={setYamahaModel}
        smartModelId={smartModelId}
        onChangeSmartModel={handleChangeSmartModel}
        onOpenSetupGuide={() => setIsConnectionGuideOpen(true)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        hasAppUpdate={autoUpdateState.updateAvailable}
        tapticEnabled={tapticEnabled}
        onToggleTaptic={() => tapticSoundEngine.toggle()}
        midiPulseActive={midiPulseActive}
        midiPulseDir={midiPulseDir}
        onOpenAppUpdate={() => {
          if (autoUpdateState.updateAvailable) {
            appAutoUpdater.openUpdateModal();
            return;
          }
          void appAutoUpdater.checkNow(true).then((found) => {
            if (!found) {
              const msg = !navigator.onLine
                ? isAr
                  ? 'أنت في وضع أوفلاين حالياً — يعمل التطبيق بدون إنترنت'
                  : 'Offline Mode — running locally'
                : isAr
                ? 'التطبيق محدّث بالفعل إلى أحدث إصدار ✓'
                : 'App is already up to date ✓';
              setProtocolNotice(msg);
              window.setTimeout(() => {
                setProtocolNotice((prev) => (prev === msg ? null : prev));
              }, 2600);
            }
          });
        }}
      />

      {/* Slim Pro Studio Hardware Status Strip */}
      <section dir="ltr" className="bg-[#050507] px-1.5 sm:px-2.5 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.65)]">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs">
          
          {/* Active Model & Scale */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 text-neutral-300 font-mono min-w-0">
              <Cpu className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span className="font-bold text-[#F8FAFC] leading-tight truncate">
                {activeSmartModel.label}
              </span>
            </div>
            <span className="text-[#1F2937] hidden sm:inline">|</span>
            <div className="flex items-center gap-1.5">
              <span className="text-neutral-500">{isAr ? 'التشريق:' : 'Scale:'}</span>
              <span className="font-mono font-bold text-[#BAE6FD]">
                {activeQuarterNotes.length > 0
                  ? `${activeQuarterNotes.map(n => NOTE_ARABIC_NAMES[n].ar).join(' · ')} (-50¢)`
                  : (isAr ? 'طبيعي (0¢)' : 'Natural (0¢)')}
              </span>
            </div>
          </div>

          {/* Quick Arranger, USB/BLE Status & Quick Connection Guide (?) */}
          <div className="flex items-center gap-2.5 text-neutral-400 font-mono text-[11px]">
            <span className="hidden md:inline">
              {isAr ? 'العزف:' : 'Upper 1:'} <strong className="text-[#F8FAFC]">Ch {channels.upper1}</strong>
            </span>
            <span className="hidden md:inline">
              {isAr ? 'الباز:' : 'Bass:'} <strong className="text-[#BAE6FD]">Ch 5</strong>
            </span>
            <span className="hidden md:inline">
              {isAr ? 'الإيقاع:' : 'Arr:'} <strong className="text-[#F8FAFC]">Ch {channels.arranger}</strong>
            </span>

            <div className="inline-flex items-center gap-1.5">
              {activeTab !== 'stage' && (
                <button
                  type="button"
                  onClick={() => setIsTabFloating((f) => !f)}
                  title={isAr ? 'تشغيل أو إيقاف النافذة العائمة للصفحة الحالية' : 'Toggle floating window for current page'}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-mono font-bold text-[10px] transition-all active:scale-95 ${
                    isTabFloating
                      ? 'hardware-keycap-gold text-[#0B0D12] shadow-[0_0_12px_rgba(245,208,97,0.45)]'
                      : 'bg-[#0C0D12] text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.7)] hover:bg-[#12141C]'
                  }`}
                >
                  <Pin className="w-3 h-3 text-[#F5D061]" />
                  <span>{isTabFloating ? (isAr ? 'Float: تشغيل' : 'Float: ON') : (isAr ? 'Float: إيقاف' : 'Float: OFF')}</span>
                </button>
              )}

              {(canRestoreBassPip || canRestoreKaraokePip) && (
                <button
                  type="button"
                  onClick={handleRestoreFloatingPip}
                  title={isAr ? 'استعادة النافذة العائمة' : 'Restore Floating PiP'}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0C0D12] hover:bg-[#14151C] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.7)] text-[#BAE6FD] font-bold text-[10px] active:scale-95"
                >
                  <Pin className="w-3 h-3 text-[#38BDF8]" />
                  <span>{isAr ? 'استعادة النافذة' : 'Restore PiP'}</span>
                </button>
              )}

              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[10px] ${
                  isMidiConnected
                    ? 'bg-emerald-950/60 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22),inset_0_1px_0_rgba(16,185,129,0.2)]'
                    : 'bg-[#0C0D12] text-neutral-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isMidiConnected
                      ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]'
                      : 'bg-neutral-500'
                  }`}
                />
                <span>
                  {isMidiConnected
                    ? `USB/BLE · ${activeSmartModel.shortLabel}`
                    : 'USB / BLE'}
                </span>
              </span>

              <button
                type="button"
                onClick={() => setIsConnectionGuideOpen(true)}
                aria-label={isAr ? 'دليل التوصيل السريع' : 'Quick Connection Guide'}
                title={isAr ? 'دليل التوصيل السريع (USB / BLE)' : 'Quick Connection Guide (USB / BLE)'}
                className="w-5 h-5 rounded-full bg-[#0C0D12] hover:bg-[#14151C] shadow-[inset_0_1px_0_rgba(245,208,97,0.18),0_2px_8px_rgba(0,0,0,0.75)] text-[#F5D061] font-black text-[11px] inline-flex items-center justify-center active:scale-95"
              >
                ?
              </button>
            </div>
          </div>

        </div>
      </section>

      {/* Permanent Background Stage Workspace (Always Active & Ready) */}
      <main dir="ltr" key={restoreRevision} className="flex-1 w-full px-0.5 sm:px-1 py-1 flex flex-col min-h-0">
        <ErrorBoundary lang={lang} sectionName={activeTab}>
          <div className={activeTab === 'stage' || isTabFloating ? 'block flex-1 min-h-0' : 'hidden'}>
            <KorgStageView
              tunings={tunings}
              setTunings={setTunings}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              uiSettings={uiSettings}
              keyboardMode={keyboardMode}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
              smartModelId={smartModelId}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
            />
          </div>

          {!isTabFloating && activeTab === 'tashreeq' && (
            <TashreeqSection
              tunings={tunings}
              setTunings={setTunings}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
              smartModelId={smartModelId}
            />
          )}

          {!isTabFloating && activeTab === 'pitch' && (
            <PitchPageSection
              channel={channels.upper1}
              lang={lang}
            />
          )}

          {!isTabFloating && karaokeMounted && (
            <div className={activeTab === 'karaoke' ? 'block' : 'hidden'}>
              <KaraokePageSection
                lang={lang}
                pipEnabled={karaokePipEnabled}
                onTogglePip={handleToggleKaraokePip}
                onPipStateChange={setKaraokeStatus}
                pipActionsRef={karaokeActionsRef}
              />
            </div>
          )}

          {!isTabFloating && activeTab === 'bass' && (
            <AutoBassPageSection
              lang={lang}
              pipEnabled={bassPipEnabled}
              onTogglePip={handleToggleBassPip}
            />
          )}

          {!isTabFloating && activeTab === 'breath' && (
            <BreathPageSection
              lang={lang}
            />
          )}

          {!isTabFloating && activeTab === 'effects' && (
            <EffectsMixerSection lang={lang} />
          )}

          {!isTabFloating && activeTab === 'pa_manager' && (
            <PaManagerSection
              isPro={isPro}
              onRequirePro={openProModal}
              onPadsImported={() => setRestoreRevision(r => r + 1)}
              onGoToStage={() => setActiveTab('stage')}
              lang={lang}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
            />
          )}

          {!isTabFloating && activeTab === 'settings' && (
            <MidiSettingsSection
              currentModel={currentModel}
              setCurrentModel={setCurrentModel}
              onBackupRestored={handleBackupRestored}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              uiSettings={uiSettings}
              onChangeUiSettings={setUiSettings}
              onOpenUiSettings={() => setIsUiDrawerOpen(true)}
              smartModelId={smartModelId}
              onResetToModelDefaults={() => {
                setChannels(midiEngine.getChannels());
                setCurrentModel(midiEngine.getModel());
              }}
            />
          )}
        </ErrorBoundary>
      </main>

      {/* Unified Floating Draggable & Resizable Window (When manual Float is ON) */}
      {(() => {
        const isTabWindowVisible = activeTab !== 'stage' && isTabFloating;
        return (isTabWindowVisible || karaokeMounted) && (
          <div
            ref={tabWinRef}
            dir="ltr"
            style={
              isTabWindowVisible
                ? isTabWinMaximized
                  ? {
                      position: 'fixed',
                      left: '8px',
                      top: '8px',
                      width: 'calc(100vw - 16px)',
                      height: isTabWinMinimized ? 'auto' : 'calc(100vh - 16px)',
                      zIndex: 45,
                    }
                  : {
                      position: 'fixed',
                      left: `${tabWinPos.x}px`,
                      top: `${tabWinPos.y}px`,
                      width: `${tabWinSize.width}px`,
                      height: isTabWinMinimized ? 'auto' : `${tabWinSize.height}px`,
                      zIndex: 45,
                    }
                : undefined
            }
            className={
              isTabWindowVisible
                ? 'flex flex-col rounded-2xl bg-[#09090D]/96 backdrop-blur-xl shadow-[0_24px_64px_rgba(0,0,0,0.96),0_0_28px_rgba(245,208,97,0.16),inset_0_1px_0_rgba(245,208,97,0.22)] overflow-hidden'
                : 'hidden'
            }
          >
            {/* Draggable Royal-Gold Floating Title Bar */}
            {isTabWindowVisible && activeTabMeta && (
              <div
                onPointerDown={handleTabWinDragStart}
                onPointerMove={handleTabWinDragMove}
                onPointerUp={handleTabWinDragEnd}
                onPointerCancel={handleTabWinDragEnd}
                style={{ touchAction: 'none', userSelect: 'none' }}
                className={`flex items-center justify-between gap-2 px-3 py-2 bg-gradient-to-r from-[#120E05] via-[#0B0B0E] to-[#050507] shadow-[0_4px_14px_rgba(0,0,0,0.75)] shrink-0 ${
                  isTabWinMaximized ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <GripHorizontal className="w-4 h-4 text-[#F5D061]/75 shrink-0" />
                  <span className="shrink-0 flex items-center justify-center">
                    {activeTabMeta.icon}
                  </span>
                  <span className="text-xs sm:text-sm font-black text-[#F5D061] truncate tracking-wide">
                    {isAr ? activeTabMeta.titleAr : activeTabMeta.titleEn}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTabWinZoom(0.88)}
                    title={isAr ? 'تصغير الحجم (-)' : 'Shrink Window (-)'}
                    aria-label={isAr ? 'تصغير الحجم' : 'Shrink Window'}
                    className="w-7 h-7 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(245,208,97,0.2)] text-[#F5D061] flex items-center justify-center active:scale-90 transition-all"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTabWinZoom(1.14)}
                    title={isAr ? 'تكبير الحجم (+)' : 'Expand Window (+)'}
                    aria-label={isAr ? 'تكبير الحجم' : 'Expand Window'}
                    className="w-7 h-7 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(245,208,97,0.2)] text-[#F5D061] flex items-center justify-center active:scale-90 transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsTabWinMinimized((m) => !m)}
                    title={isTabWinMinimized ? (isAr ? 'فتح النافذة' : 'Expand Bar') : (isAr ? 'طيّ النافذة للشريط' : 'Minimize to Bar')}
                    aria-label={isTabWinMinimized ? (isAr ? 'فتح النافذة' : 'Expand Bar') : (isAr ? 'طيّ النافذة' : 'Minimize Window')}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center active:scale-90 transition-all ${
                      isTabWinMinimized
                        ? 'bg-[#12131A] shadow-[0_0_10px_rgba(245,208,97,0.28)] text-[#F5D061]'
                        : 'bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] text-white'
                    }`}
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsTabWinMinimized(false);
                      setIsTabWinMaximized((m) => !m);
                    }}
                    title={isTabWinMaximized ? (isAr ? 'استعادة الحجم' : 'Restore Size') : (isAr ? 'ملء الشاشة' : 'Maximize Window')}
                    aria-label={isTabWinMaximized ? (isAr ? 'استعادة الحجم' : 'Restore Size') : (isAr ? 'ملء الشاشة' : 'Maximize Window')}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center active:scale-90 transition-all ${
                      isTabWinMaximized
                        ? 'bg-[#12131A] shadow-[0_0_10px_rgba(245,208,97,0.28)] text-[#F5D061]'
                        : 'bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] text-white'
                    }`}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsTabFloating(false)}
                    title={isAr ? 'إغلاق والعودة لملء الشاشة' : 'Close Floating Window'}
                    aria-label={isAr ? 'إغلاق النافذة' : 'Close Window'}
                    className="w-7 h-7 rounded-lg bg-rose-950/85 hover:bg-rose-900 shadow-[0_0_10px_rgba(244,63,94,0.3)] text-rose-200 flex items-center justify-center active:scale-90 transition-all"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Scrollable Floating Tab Content */}
            <div
              className={
                isTabWindowVisible && !isTabWinMinimized
                  ? 'flex-1 overflow-y-auto overscroll-contain p-2 sm:p-3.5 touch-pan-y'
                  : 'hidden'
              }
            >
              <ErrorBoundary lang={lang} sectionName={activeTab}>
                {activeTab === 'tashreeq' && (
                  <TashreeqSection
                    tunings={tunings}
                    setTunings={setTunings}
                    isPro={isPro}
                    onRequirePro={openProModal}
                    lang={lang}
                    activeBrand={activeBrand}
                    yamahaModel={yamahaModel}
                    smartModelId={smartModelId}
                  />
                )}

                {activeTab === 'pitch' && (
                  <PitchPageSection
                    channel={channels.upper1}
                    lang={lang}
                  />
                )}

                {karaokeMounted && (
                  <div className={activeTab === 'karaoke' ? 'block' : 'hidden'}>
                    <KaraokePageSection
                      lang={lang}
                      pipEnabled={karaokePipEnabled}
                      onTogglePip={handleToggleKaraokePip}
                      onPipStateChange={setKaraokeStatus}
                      pipActionsRef={karaokeActionsRef}
                    />
                  </div>
                )}

                {activeTab === 'bass' && (
                  <AutoBassPageSection
                    lang={lang}
                    pipEnabled={bassPipEnabled}
                    onTogglePip={handleToggleBassPip}
                  />
                )}

                {activeTab === 'breath' && (
                  <BreathPageSection
                    lang={lang}
                  />
                )}

                {activeTab === 'effects' && (
                  <EffectsMixerSection lang={lang} />
                )}

                {activeTab === 'pa_manager' && (
                  <PaManagerSection
                    isPro={isPro}
                    onRequirePro={openProModal}
                    onPadsImported={() => setRestoreRevision(r => r + 1)}
                    onGoToStage={() => setActiveTab('stage')}
                    lang={lang}
                    activeBrand={activeBrand}
                    yamahaModel={yamahaModel}
                  />
                )}

                {activeTab === 'settings' && (
                  <MidiSettingsSection
                    currentModel={currentModel}
                    setCurrentModel={setCurrentModel}
                    onBackupRestored={handleBackupRestored}
                    isPro={isPro}
                    onRequirePro={openProModal}
                    lang={lang}
                    uiSettings={uiSettings}
                    onChangeUiSettings={setUiSettings}
                    onOpenUiSettings={() => setIsUiDrawerOpen(true)}
                    smartModelId={smartModelId}
                    onResetToModelDefaults={() => {
                      setChannels(midiEngine.getChannels());
                      setCurrentModel(midiEngine.getModel());
                    }}
                  />
                )}
              </ErrorBoundary>
            </div>

            {/* Edge & Bottom-Right Corner Resize Handles */}
            {isTabWindowVisible && !isTabWinMinimized && !isTabWinMaximized && (
              <>
                <div
                  onPointerDown={(e) => handleTabWinResizeStart('right', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute top-10 bottom-6 right-0 w-2 cursor-ew-resize z-20"
                />
                <div
                  onPointerDown={(e) => handleTabWinResizeStart('left', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute top-10 bottom-6 left-0 w-2 cursor-ew-resize z-20"
                />
                <div
                  onPointerDown={(e) => handleTabWinResizeStart('bottom', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute bottom-0 left-6 right-6 h-2 cursor-ns-resize z-20"
                />
                <div
                  onPointerDown={(e) => handleTabWinResizeStart('bottom-right', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  title={isAr ? 'اسحب لتغيير الحجم' : 'Drag to resize'}
                  className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize z-30 flex items-end justify-end p-1 text-[#F5D061]/80 hover:text-[#F5D061]"
                >
                  <svg viewBox="0 0 12 12" className="w-3.5 h-3.5">
                    <path d="M10 2L2 10M10 6L6 10M10 9.5L9.5 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* Panic Feedback Toast */}
      {panicToast && (
        <div className="fixed top-20 start-1/2 -translate-x-1/2 z-50 bg-red-950/95 text-red-100 px-6 py-3 rounded-xl shadow-[0_14px_36px_rgba(0,0,0,0.9),0_0_20px_rgba(239,68,68,0.28)] flex items-center gap-2.5 text-xs font-bold">
          <ShieldAlert className="w-5 h-5 text-red-400" />
          <span>
            {isAr 
              ? 'تم إيقاف جميع الأصوات وإعادة ضبط وحدة التحكم.' 
              : 'PANIC: All notes muted and controllers reset.'}
          </span>
        </div>
      )}

      {/* Subtle Hardware Footer (hidden in fullscreen Stage mode for clean screen lock) */}
      {!(isFullscreen && activeTab === 'stage') && (
        <footer dir="ltr" className="bg-[#050507] py-4 px-2 sm:px-4 mt-auto shadow-[0_-10px_28px_rgba(0,0,0,0.8)]">
          <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-400">
            <div>
              <span className="font-extrabold text-[#F5D061]">Korg &amp; Yamaha Pro</span>
              <span className="mx-1.5 text-neutral-600">·</span>
              <span className="font-bold tracking-wider uppercase text-[#D4AF37]">WAEL CHETOUI</span>
              <span className="mx-2">·</span>
              <span>{isAr ? 'التحكم الاحترافي في أورغات KORG و Yamaha' : 'Pro Workstation Controller for KORG & Yamaha'}</span>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setActiveTab('settings')}
                className="hover:text-neutral-200 transition-colors"
              >
                {isAr ? 'إعدادات MIDI' : 'MIDI Log'}
              </button>
              <span className="font-mono font-bold text-[#7DD3FC]">v1.0.22</span>
            </div>
          </div>
        </footer>
      )}
      </div>

      {/* Collapsible Side Display & Theme Settings Drawer */}
      <UiCustomizationDrawer
        isOpen={isUiDrawerOpen}
        onClose={() => setIsUiDrawerOpen(false)}
        settings={uiSettings}
        onChange={setUiSettings}
        lang={lang}
      />

      {/* Offline Pro Version Activation Modal */}
      <ProActivationModal
        isOpen={proModal.open}
        onClose={() => setProModal({ open: false })}
        onActivated={() => setIsPro(true)}
        lockedFeatureLabel={proModal.feature}
        lang={lang}
      />

      {/* Secret Developer Key Generator Modal (5 rapid taps within 3s on signature + PIN 1234) */}
      <DeveloperKeygenModal
        isOpen={devModalOpen}
        onClose={() => setDevModalOpen(false)}
        onActivatedThisDevice={() => setIsPro(true)}
        lang={lang}
      />

      {/* Auto-Protocol Switch Toast */}
      {protocolNotice && (
        <div className="fixed bottom-6 end-6 z-50 bg-[#0B0B0E] text-[#F5D061] px-4 py-2.5 rounded-xl text-xs font-bold shadow-[0_14px_36px_rgba(0,0,0,0.92),0_0_20px_rgba(245,208,97,0.18)] max-w-md">
          {protocolNotice}
        </div>
      )}

      {/* 3-Line Model-Aware Quick Setup Guide Modal (? Setup Guide) */}
      {isConnectionGuideOpen && (() => {
        const setupGuide = getSmartModelSetupGuide(smartModelId, isAr);
        const lineIcons = [
          <Cpu key="cpu" className="w-4 h-4 text-[#7DD3FC] shrink-0 mt-0.5" />,
          <Usb key="usb" className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />,
          <Bluetooth key="ble" className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />,
        ];
        return (
          <div className="fixed inset-0 z-50 bg-black/88 flex items-center justify-center p-3">
            <div className="bg-[#09090D] rounded-2xl p-4 sm:p-5 max-w-lg w-full space-y-3.5 shadow-[0_24px_64px_rgba(0,0,0,0.96),0_0_24px_rgba(245,208,97,0.12),inset_0_1px_0_rgba(255,255,255,0.06)]">
              <div className="flex items-center justify-between pb-2">
                <h3 className="font-black text-[#F5D061] text-sm sm:text-base flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#F5D061] shrink-0" />
                  <span>{setupGuide.title}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setIsConnectionGuideOpen(false)}
                  className="text-neutral-400 hover:text-white p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs leading-relaxed">
                {setupGuide.lines.map((line, idx) => (
                  <div
                    key={idx}
                    className="bg-[#050507] rounded-xl p-3 flex items-start gap-2.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.04)]"
                  >
                    {lineIcons[idx]}
                    <div>
                      <div className="font-black text-[#F5D061]">{line.title}</div>
                      <p className="text-neutral-200 mt-0.5">{line.detail}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsConnectionGuideOpen(false)}
                  className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs"
                >
                  {isAr ? 'فهمت · إغلاق' : 'Got It · Close'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Auto-Update Alert Modal with Live Progress Bar */}
      <AutoUpdateModal
        state={autoUpdateState}
        lang={lang}
        onUpdateNow={() => void appAutoUpdater.applyUpdateNow()}
        onLater={() => appAutoUpdater.dismissForLater()}
      />

      {/* Smart Floating PiP Window (Auto-Bass & Karaoke) */}
      <FloatingPipWindow
        lang={lang}
        showBass={showBassPip}
        showKaraoke={showKaraokePip}
        bassState={bassState}
        karaokeStatus={karaokeStatus}
        karaokeActionsRef={karaokeActionsRef}
        isMinimized={isPipMinimized}
        onToggleMinimize={setIsPipMinimized}
        onClosePip={handleCloseFloatingPip}
        onOpenBassPage={() => setActiveTab('bass')}
        onOpenKaraokePage={() => setActiveTab('karaoke')}
      />

      {/* Floating Quick Top/Bottom Scroll Buttons (Bottom-Right Corner) */}
      <div
        dir="ltr"
        style={{ position: 'fixed', right: '14px', bottom: '20px', zIndex: 9999 }}
        className="flex flex-col gap-1.5 pointer-events-auto"
        aria-label={isAr ? 'أزرار التمرير السريع' : 'Quick Page Scroll'}
      >
        <button
          type="button"
          onClick={() => handleQuickScroll('up')}
          aria-label={isAr ? 'التمرير لأعلى الصفحة' : 'Scroll to top'}
          title={isAr ? 'للأعلى' : 'Scroll Up'}
          className="w-9 h-9 rounded-full bg-[#0B0B0E]/92 hover:bg-[#141418] text-[#F5D061] shadow-[0_6px_18px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(245,208,97,0.22)] backdrop-blur-md flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer"
        >
          ▲
        </button>
        <button
          type="button"
          onClick={() => handleQuickScroll('down')}
          aria-label={isAr ? 'التمرير لأسفل الصفحة' : 'Scroll to bottom'}
          title={isAr ? 'للأسفل' : 'Scroll Down'}
          className="w-9 h-9 rounded-full bg-[#0B0B0E]/92 hover:bg-[#141418] text-[#F5D061] shadow-[0_6px_18px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(245,208,97,0.22)] backdrop-blur-md flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer"
        >
          ▼
        </button>
      </div>

      {/* Offline connectivity badge */}
      <OfflineIndicator lang={lang} />

    </div>
  );
}
