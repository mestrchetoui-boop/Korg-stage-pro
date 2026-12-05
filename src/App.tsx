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
import { ShieldAlert, Cpu, X, HelpCircle, Usb, Bluetooth, Pin } from 'lucide-react';
import {
  FloatingPipWindow,
  KaraokePipActions,
  KaraokePipStatus,
} from './components/FloatingPipWindow';
import { autoBassEngine, AutoBassState } from './services/autoBassEngine';
import { tapticSoundEngine } from './services/tapticSoundEngine';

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
  }, [activeTab]);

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

  return (
    <div
      dir="ltr"
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className="safe-area-fullscreen stage-smooth-surface min-h-full h-auto w-full m-0 p-0 border-0 rounded-none touch-pan-y bg-[#07090E] text-[#F8FAFC] flex flex-col font-sans selection:bg-[#38BDF8]/25 selection:text-[#BAE6FD]"
    >
      <div dir="ltr" className="flex-1 flex flex-col w-full ui-brightness-target m-0 p-0 border-0 rounded-none bg-[#07090E]">
      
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
      <section dir="ltr" className="bg-[#0D111A]/90 border-b border-[rgba(148,163,184,0.25)] px-3 sm:px-5 py-1">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
          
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
              {(canRestoreBassPip || canRestoreKaraokePip) && (
                <button
                  type="button"
                  onClick={handleRestoreFloatingPip}
                  title={isAr ? 'استعادة النافذة العائمة' : 'Restore Floating PiP'}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#14161D] hover:bg-[#1B1E28] border-[0.5px] border-[#38BDF8]/50 text-[#BAE6FD] font-bold text-[10px] active:scale-95"
                >
                  <Pin className="w-3 h-3 text-[#38BDF8]" />
                  <span>{isAr ? 'استعادة النافذة' : 'Restore PiP'}</span>
                </button>
              )}

              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border-[0.5px] font-bold text-[10px] ${
                  isMidiConnected
                    ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#14161D] border-[#38BDF8]/30 text-neutral-300'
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
                className="w-5 h-5 rounded-full bg-[#14161D] hover:bg-[#1E222D] border-[0.5px] border-[#38BDF8]/55 text-[#BAE6FD] font-black text-[11px] inline-flex items-center justify-center active:scale-95"
              >
                ?
              </button>
            </div>
          </div>

        </div>
      </section>

      {/* Main Workspace Stage */}
      <main dir="ltr" key={restoreRevision} className="flex-1 w-full max-w-[1440px] mx-auto px-2 sm:px-3.5 py-1.5">
        <ErrorBoundary lang={lang} sectionName={activeTab}>
        {activeTab === 'stage' && (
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
        )}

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
      </main>

      {/* Panic Feedback Toast */}
      {panicToast && (
        <div className="fixed top-20 start-1/2 -translate-x-1/2 z-50 bg-red-950/95 border border-red-500/60 text-red-100 px-6 py-3 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs font-bold">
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
        <footer dir="ltr" className="border-t border-[rgba(148,163,184,0.25)] bg-[#0D111A]/90 py-4 px-4 sm:px-6 mt-auto">
          <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-400">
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
              <span className="font-mono font-bold text-[#7DD3FC]">v1.0.21</span>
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
        <div className="fixed bottom-6 end-6 z-50 bg-[#14161D] border-[0.5px] border-[#38BDF8]/55 text-[#BAE6FD] px-4 py-2.5 rounded-xl text-xs font-bold shadow-2xl max-w-md">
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
          <div className="fixed inset-0 z-50 bg-[#0B0D12]/85 flex items-center justify-center p-3">
            <div className="bg-[#14161D] border-[0.5px] border-[#38BDF8]/45 rounded-2xl p-4 sm:p-5 max-w-lg w-full space-y-3.5 shadow-2xl">
              <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#38BDF8]/25">
                <h3 className="font-black text-[#BAE6FD] text-sm sm:text-base flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#38BDF8] shrink-0" />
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
                    className="bg-[#0E1016] border-[0.5px] border-[#38BDF8]/25 rounded-xl p-3 flex items-start gap-2.5"
                  >
                    {lineIcons[idx]}
                    <div>
                      <div className="font-black text-[#BAE6FD]">{line.title}</div>
                      <p className="text-neutral-300 mt-0.5">{line.detail}</p>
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
          className="w-9 h-9 rounded-full bg-[#0D111A]/90 hover:bg-[#161D2B] border border-[rgba(245,208,97,0.45)] text-[#F5D061] shadow-[0_4px_14px_rgba(0,0,0,0.75)] backdrop-blur-md flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer"
        >
          ▲
        </button>
        <button
          type="button"
          onClick={() => handleQuickScroll('down')}
          aria-label={isAr ? 'التمرير لأسفل الصفحة' : 'Scroll to bottom'}
          title={isAr ? 'للأسفل' : 'Scroll Down'}
          className="w-9 h-9 rounded-full bg-[#0D111A]/90 hover:bg-[#161D2B] border border-[rgba(245,208,97,0.45)] text-[#F5D061] shadow-[0_4px_14px_rgba(0,0,0,0.75)] backdrop-blur-md flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer"
        >
          ▼
        </button>
      </div>

      {/* Offline connectivity badge */}
      <OfflineIndicator lang={lang} />

    </div>
  );
}
