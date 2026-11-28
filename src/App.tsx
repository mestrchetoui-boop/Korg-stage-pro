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
import { SoundSection } from './components/SoundSection';
import { StyleSection } from './components/StyleSection';
import { VirtualKeyboard } from './components/VirtualKeyboard';
import { MidiSettingsSection } from './components/MidiSettingsSection';
import { PaManagerSection } from './components/PaManagerSection';
import { EffectsMixerSection } from './components/EffectsMixerSection';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProActivationModal } from './components/ProActivationModal';
import { DeveloperKeygenModal } from './components/DeveloperKeygenModal';
import { UiCustomizationDrawer } from './components/UiCustomizationDrawer';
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
  getSmartModelSpec,
  loadSavedSmartModelId,
} from './services/protocolRouter';
import { ShieldAlert, Cpu, Bluetooth, X, HelpCircle, Usb } from 'lucide-react';

export default function App() {
  const [lang, setLang] = useState<'ar' | 'en'>(() => {
    try {
      const saved = localStorage.getItem('korg_lang');
      return saved === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const [activeTab, setActiveTab] = useState<'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'sounds' | 'styles' | 'keyboard' | 'pa_manager' | 'settings'>(() => {
    try {
      const saved = localStorage.getItem('korg_active_tab');
      if (saved === 'stage' || saved === 'tashreeq' || saved === 'pitch' || saved === 'karaoke' || saved === 'bass' || saved === 'breath' || saved === 'effects' || saved === 'sounds' || saved === 'styles' || saved === 'keyboard' || saved === 'pa_manager' || saved === 'settings') {
        return saved;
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
  const [bleAutoNotice, setBleAutoNotice] = useState<{ text: string; kind: 'prompt' | 'connected' } | null>(null);
  const [isUiDrawerOpen, setIsUiDrawerOpen] = useState<boolean>(false);
  const [uiSettings, setUiSettings] = useState<UiCustomizationSettings>(() => loadUiSettings());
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

  // Persist user settings automatically
  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    try { localStorage.setItem('korg_lang', lang); } catch {}
  }, [lang]);

  useEffect(() => {
    try { localStorage.setItem('korg_active_tab', activeTab); } catch {}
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
  }, [uiSettings]);

  useEffect(() => {
    try { localStorage.setItem('korg_active_brand', activeBrand); } catch {}
  }, [activeBrand]);

  useEffect(() => {
    try { localStorage.setItem(KEYBOARD_MODE_STORAGE_KEY, keyboardMode); } catch {}
  }, [keyboardMode]);

  useEffect(() => {
    try { localStorage.setItem(YAMAHA_MODEL_STORAGE_KEY, yamahaModel); } catch {}
  }, [yamahaModel]);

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
    audioEngine.setTunings(tunings);
    midiEngine.setInitialTunings(tunings);

    const syncMidiState = () => {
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
    };

    const unsubState = midiEngine.subscribeState(syncMidiState);
    const unsubBleState = bleMidiService.subscribeState(syncMidiState);

    let noticeTimer: number | null = null;
    const showBleNotice = (text: string, kind: 'prompt' | 'connected') => {
      setBleAutoNotice({ text, kind });
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => {
        setBleAutoNotice(null);
      }, 4500);
    };

    const unsubBleAuto = bleMidiService.subscribeAutoEvents((evt) => {
      const currentLangIsAr = (localStorage.getItem('korg_lang') || 'en') === 'ar';
      if (evt.type === 'connected') {
        showBleNotice(
          currentLangIsAr
            ? `تم ربط البلوتوث تلقائياً: ${evt.deviceName}`
            : `Bluetooth MIDI auto-connected: ${evt.deviceName}`,
          'connected'
        );
      } else if (evt.type === 'prompt_permission') {
        showBleNotice(
          currentLangIsAr
            ? 'يرجى تشغيل البلوتوث وإذن الأجهزة القريبة (Nearby Devices) للربط التلقائي عبر BLE MIDI.'
            : 'Please enable Bluetooth & Nearby Devices permission for automatic BLE MIDI pairing.',
          'prompt'
        );
      }
    });

    midiEngine.initialize().then(() => {
      syncMidiState();
    });

    // Attempt silent auto-reconnect to any paired BLE MIDI device on app startup
    void bleMidiService.tryAutoReconnectPaired().then(() => {
      syncMidiState();
    });

    // Trigger automatic Bluetooth / Nearby Devices permission + paired reconnect on first screen touch
    const onFirstUserTouch = () => {
      if (bleMidiService.hasPendingAutoPrompt()) {
        void bleMidiService.handleFirstScreenTouch();
      }
    };
    window.addEventListener('click', onFirstUserTouch, { passive: true, capture: true });
    window.addEventListener('touchend', onFirstUserTouch, { passive: true, capture: true });

    return () => {
      unsubState();
      unsubBleState();
      unsubBleAuto();
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      window.removeEventListener('click', onFirstUserTouch, { capture: true });
      window.removeEventListener('touchend', onFirstUserTouch, { capture: true });
    };
  }, []);

  const handleBackupRestored = () => {
    try {
      const savedLang = localStorage.getItem('korg_lang');
      if (savedLang === 'ar' || savedLang === 'en') {
        setLang(savedLang);
      }
    } catch {}
    setCurrentModel(midiEngine.getModel());
    setChannels(midiEngine.getChannels());
    setIsPro(isProActivated());
    setRestoreRevision(r => r + 1);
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
    const spec = applySmartModelConfiguration(nextId, { resetChannelsToFactory: false });
    setSmartModelId(spec.id);
    setActiveBrand(spec.brand);
    setKeyboardMode(spec.keyboardMode);
    if (spec.yamahaModelId) {
      setYamahaModel(spec.yamahaModelId);
    }
    setCurrentModel(midiEngine.getModel());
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

  return (
    <div
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className="safe-area-fullscreen min-h-[100dvh] w-full overscroll-none bg-[#000000] text-[#FFFFFF] flex flex-col font-sans selection:bg-[#FACC15]/30 selection:text-amber-100"
    >
      <div className="flex-1 flex flex-col w-full ui-brightness-target">
      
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
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />

      {/* Slim Pro Studio Hardware Status Strip */}
      <section className="bg-[#000000] border-b-[0.5px] border-[#FACC15]/35 px-3 sm:px-5 py-1">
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
              <span className="font-mono font-bold text-[#FDE047]">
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
              {isAr ? 'الباز:' : 'Bass:'} <strong className="text-[#FDE047]">Ch 5</strong>
            </span>
            <span className="hidden md:inline">
              {isAr ? 'الإيقاع:' : 'Arr:'} <strong className="text-[#F8FAFC]">Ch {channels.arranger}</strong>
            </span>

            <div className="inline-flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border-[0.5px] font-bold text-[10px] ${
                  isMidiConnected
                    ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#090909] border-[#FACC15]/30 text-neutral-300'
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
                className="w-5 h-5 rounded-full bg-[#0A0A0A] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/70 text-[#FDE047] font-black text-[11px] inline-flex items-center justify-center active:scale-95"
              >
                ?
              </button>
            </div>
          </div>

        </div>
      </section>

      {/* Main Workspace Stage */}
      <main key={restoreRevision} className="flex-1 w-full max-w-[1440px] mx-auto px-2 sm:px-3.5 py-1.5">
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

        {activeTab === 'karaoke' && (
          <KaraokePageSection
            lang={lang}
          />
        )}

        {activeTab === 'bass' && (
          <AutoBassPageSection
            lang={lang}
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

        {activeTab === 'sounds' && (
          <SoundSection
            isPro={isPro}
            onRequirePro={openProModal}
            lang={lang}
            activeBrand={activeBrand}
            yamahaModel={yamahaModel}
          />
        )}

        {activeTab === 'styles' && (
          <StyleSection
            lang={lang}
            activeBrand={activeBrand}
            yamahaModel={yamahaModel}
          />
        )}

        {activeTab === 'keyboard' && (
          <VirtualKeyboard
            tunings={tunings}
            lang={lang}
          />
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
      </main>

      {/* Auto Bluetooth MIDI Notification Toast */}
      {bleAutoNotice && (
        <div
          className={`fixed bottom-20 start-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] px-4 py-2.5 rounded-xl border shadow-2xl flex items-center justify-between gap-2.5 text-xs font-bold backdrop-blur-md ${
            bleAutoNotice.kind === 'connected'
              ? 'bg-emerald-950/95 border-emerald-500/70 text-emerald-100'
              : 'bg-sky-950/95 border-sky-500/70 text-sky-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Bluetooth className={`w-4 h-4 shrink-0 ${bleAutoNotice.kind === 'connected' ? 'text-emerald-400' : 'text-sky-400'}`} />
            <span className="leading-snug">{bleAutoNotice.text}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {bleAutoNotice.kind === 'prompt' && bleMidiService.isSupported() && (
              <button
                type="button"
                onClick={() => void bleMidiService.connect()}
                className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-[#030508] font-black text-[11px]"
              >
                {isAr ? 'اتصال' : 'Pair'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setBleAutoNotice(null)}
              className="p-1 text-neutral-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Panic Feedback Toast */}
      {panicToast && (
        <div className="fixed top-20 start-1/2 -translate-x-1/2 z-50 bg-red-950 border border-red-500 text-red-200 px-6 py-3 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs font-bold animate-bounce">
          <ShieldAlert className="w-5 h-5 text-red-400" />
          <span>
            {isAr 
              ? 'تم تنفيذ أمر الطوارئ: إيقاف جميع الأصوات وإعادة ضبط لوحة المفاتيح!' 
              : 'PANIC EXECUTED: All notes muted and controllers reset!'}
          </span>
        </div>
      )}

      {/* Subtle Hardware Footer (hidden in fullscreen Stage mode for clean screen lock) */}
      {!(isFullscreen && activeTab === 'stage') && (
        <footer className="border-t-[0.5px] border-[#FACC15]/35 bg-[#000000] py-4 px-4 sm:px-6 mt-auto">
          <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-500">
            <div>
              <span className="font-bold text-[#FFF08A]">Korg &amp; Yamaha Pro</span>
              <span className="mx-1.5 text-neutral-600">·</span>
              <span className="font-black bg-gradient-to-r from-[#FFF08A] via-[#FACC15] to-[#B45309] bg-clip-text text-transparent drop-shadow-[0_0_6px_rgba(250,204,21,0.45)]">Wael Chetoui</span>
              <span className="mx-2">·</span>
              <span>{isAr ? 'التحكم الاحترافي في أورجات KORG و Yamaha' : 'Pro Workstation Controller for KORG & Yamaha'}</span>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setActiveTab('keyboard')}
                className="hover:text-neutral-200 transition-colors"
              >
                {isAr ? 'الكلافيي (الأورج)' : 'Organ Keyboard'}
              </button>
              <button
                onClick={() => setActiveTab('settings')}
                className="hover:text-neutral-200 transition-colors"
              >
                {isAr ? 'إعدادات MIDI' : 'MIDI Log'}
              </button>
              <span>v2.4 Pro</span>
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
        <div className="fixed bottom-6 end-6 z-50 bg-[#050505] border-[0.5px] border-[#FACC15]/75 text-[#FFF08A] px-4 py-2.5 rounded-xl text-xs font-bold shadow-2xl max-w-md">
          {protocolNotice}
        </div>
      )}

      {/* 3-Line Quick Connection Guide Modal (?) */}
      {isConnectionGuideOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="bg-[#050505] border-[0.5px] border-[#FACC15]/65 rounded-2xl p-4 sm:p-5 max-w-lg w-full space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b-[0.5px] border-[#FACC15]/30">
              <h3 className="font-black text-[#FDE047] text-sm sm:text-base flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-[#FACC15]" />
                <span>
                  {isAr ? 'دليل التوصيل السريع (USB / Bluetooth MIDI)' : 'Quick Connection Guide (USB / BLE MIDI)'}
                </span>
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
              <div className="bg-[#000000] border-[0.5px] border-[#FACC15]/30 rounded-xl p-3 flex items-start gap-2.5">
                <Usb className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-[#FFF08A]">
                    {isAr ? '1. التوصيل بالكابل (USB OTG):' : '1. USB OTG Cable:'}
                  </div>
                  <p className="text-neutral-300 mt-0.5">
                    {isAr
                      ? 'صل الكابل بمنفذ USB DEVICE المربع خلف الأورج (وليس USB HOST)، وعلى الهاتف اختر وضع USB: MIDI.'
                      : 'Plug into the square USB DEVICE port behind the keyboard (not USB HOST), and set phone USB mode to MIDI.'}
                  </p>
                </div>
              </div>

              <div className="bg-[#000000] border-[0.5px] border-[#FACC15]/30 rounded-xl p-3 flex items-start gap-2.5">
                <Bluetooth className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-[#FFF08A]">
                    {isAr ? '2. التوصيل بالبلوتوث (BLE MIDI):' : '2. Bluetooth MIDI (Wireless):'}
                  </div>
                  <p className="text-neutral-300 mt-0.5">
                    {isAr
                      ? 'شغّل البلوتوث وإذن «الأجهزة القريبة» ليتم الاقتران التلقائي مع محوّل BLE MIDI في الأورج.'
                      : 'Enable Bluetooth and Nearby Devices permission so your BLE MIDI adapter auto-pairs automatically.'}
                  </p>
                </div>
              </div>

              <div className="bg-[#000000] border-[0.5px] border-[#FACC15]/30 rounded-xl p-3 flex items-start gap-2.5">
                <Cpu className="w-4 h-4 text-[#FACC15] shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-[#FFF08A]">
                    {isAr ? '3. أين تجد MIDI IN في الأورج:' : '3. Where to find MIDI IN:'}
                  </div>
                  <p className="text-neutral-300 mt-0.5">
                    {isAr
                      ? 'في الكورج (Korg PA): GLOBAL ← MIDI ← MIDI IN CHANNELS (Ch1 للعزف، Ch5 للباز، Ch16 للإيقاع) · في الياماها (Yamaha): FUNCTION ← MIDI ← Receive.'
                      : 'On Korg PA: GLOBAL -> MIDI -> MIDI IN CHANNELS (Ch1 Play, Ch5 Bass, Ch16 Control) · On Yamaha: FUNCTION -> MIDI -> Receive.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setIsConnectionGuideOpen(false)}
                className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#000000] font-black text-xs"
              >
                {isAr ? 'فهمت · إغلاق' : 'Got It · Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline connectivity badge */}
      <OfflineIndicator lang={lang} />

    </div>
  );
}
