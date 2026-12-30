import React, { useState, useRef, useEffect } from 'react';
import {
  LayoutGrid,
  Sliders,
  Settings,
  ShieldAlert,
  FolderCog,
  Lock,
  Crown,
  Palette,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Wind,
  Mic,
  Activity,
  Volume2,
  VolumeX,
  Bot,
  Camera,
  Monitor,
} from 'lucide-react';
import { UiThemeId, UI_THEME_PRESETS } from '../data/uiThemes';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import { YamahaModelId } from '../services/yamahaMidi';
import { SMART_MODELS, SmartModelId } from '../services/protocolRouter';

type AppTabId =
  | 'stage'
  | 'korg_select'
  | 'tashreeq'
  | 'pitch'
  | 'karaoke'
  | 'bass'
  | 'breath'
  | 'effects'
  | 'pa_manager'
  | 'settings';

interface HeaderProps {
  activeTab: AppTabId;
  setActiveTab: (tab: AppTabId) => void;
  lang: 'ar' | 'en';
  setLang: (lang: 'ar' | 'en') => void;
  onPanic: () => void;
  onOpenUiSettings: () => void;
  onSignatureTap: () => void;
  onOpenPro: () => void;
  themeId: UiThemeId;
  isMidiConnected: boolean;
  selectedOutputName: string;
  isPro: boolean;
  activeBrand: 'korg' | 'yamaha';
  onSelectBrand: (brand: 'korg' | 'yamaha') => void;
  keyboardMode: KeyboardEngineMode;
  onChangeKeyboardMode: (mode: KeyboardEngineMode) => void;
  yamahaModel: YamahaModelId;
  onChangeYamahaModel: (model: YamahaModelId) => void;
  smartModelId: SmartModelId;
  onChangeSmartModel: (modelId: SmartModelId) => void;
  onOpenSetupGuide?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  hasAppUpdate?: boolean;
  onOpenAppUpdate?: () => void;
  tapticEnabled?: boolean;
  onToggleTaptic?: () => void;
  midiPulseActive?: boolean;
  midiPulseDir?: 'tx' | 'rx';
  isPerformanceActive?: boolean;
  onOpenAiAssistant?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  lang,
  setLang,
  onPanic,
  onOpenUiSettings,
  onSignatureTap,
  onOpenPro,
  themeId,
  isMidiConnected,
  selectedOutputName,
  isPro,
  activeBrand,
  onSelectBrand,
  keyboardMode,
  onChangeKeyboardMode,
  yamahaModel,
  onChangeYamahaModel,
  smartModelId,
  onChangeSmartModel,
  onOpenSetupGuide,
  isFullscreen = false,
  onToggleFullscreen,
  hasAppUpdate = false,
  onOpenAppUpdate,
  tapticEnabled = true,
  onToggleTaptic,
  midiPulseActive = false,
  midiPulseDir = 'tx',
  isPerformanceActive = false,
  onOpenAiAssistant,
}) => {
  const isAr = lang === 'ar';
  const theme = UI_THEME_PRESETS[themeId] || UI_THEME_PRESETS.gold;

  const [isNavExpanded, setIsNavExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('korg_header_nav_expanded');
      if (saved !== null) return saved === 'true';
      if (typeof window !== 'undefined' && window.innerWidth > window.innerHeight && window.innerHeight < 520) {
        return false;
      }
      return true;
    } catch {
      return true;
    }
  });

  const [isCompactLandscape, setIsCompactLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );

  useEffect(() => {
    const syncViewportMetrics = () => {
      if (typeof window === 'undefined') return;
      setIsCompactLandscape(window.innerWidth > window.innerHeight);
    };
    syncViewportMetrics();
    window.addEventListener('resize', syncViewportMetrics);
    window.addEventListener('orientationchange', syncViewportMetrics);
    return () => {
      window.removeEventListener('resize', syncViewportMetrics);
      window.removeEventListener('orientationchange', syncViewportMetrics);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('korg_header_nav_expanded', String(isNavExpanded));
    } catch {}
  }, [isNavExpanded]);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [headerAvatar, setHeaderAvatar] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('maqam_stage_pro_header_avatar_v1');
      return saved && saved.startsWith('data:image/') ? saved : '';
    } catch {
      return '';
    }
  });
  const [activeSoundName, setActiveSoundName] = useState<string>(() => {
    try {
      const savedName = localStorage.getItem('korg_stage_active_sound_name');
      if (savedName && savedName.trim()) return savedName.trim();
      const activeId = localStorage.getItem('korg_stage_active_sound_id') || 'snd_0';
      const rawPads = localStorage.getItem('korg_arabscale_sounds');
      if (rawPads) {
        const parsed = JSON.parse(rawPads);
        if (Array.isArray(parsed)) {
          const match = parsed.find((p: { id?: string; name?: string }) => p?.id === activeId);
          if (match?.name?.trim()) return match.name.trim();
        }
      }
    } catch {}
    return 'STRING 1';
  });

  const [isRhythmActive, setIsRhythmActive] = useState<boolean>(false);
  const [tapSurgeActive, setTapSurgeActive] = useState<boolean>(false);
  const [isPageHidden, setIsPageHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const tapSurgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncVisibility = () => {
      const hidden = Boolean(document.hidden);
      setIsPageHidden(hidden);
      document.documentElement.classList.toggle('battery-saver-paused', hidden);
      if (hidden) {
        if (tapSurgeTimerRef.current !== null) {
          window.clearTimeout(tapSurgeTimerRef.current);
          tapSurgeTimerRef.current = null;
        }
        setTapSurgeActive(false);
      }
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      document.documentElement.classList.remove('battery-saver-paused');
    };
  }, []);

  const triggerTapSurge = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    setTapSurgeActive(true);
    if (tapSurgeTimerRef.current !== null) {
      window.clearTimeout(tapSurgeTimerRef.current);
    }
    tapSurgeTimerRef.current = window.setTimeout(() => {
      tapSurgeTimerRef.current = null;
      setTapSurgeActive(false);
    }, 780);
  };

  useEffect(() => {
    const onActiveSoundChanged = (ev: Event) => {
      const detailName = (ev as CustomEvent<{ name?: string }>).detail?.name;
      if (detailName && detailName.trim()) {
        setActiveSoundName(detailName.trim());
        triggerTapSurge();
      }
    };
    const onRhythmStatus = (ev: Event) => {
      const playing = Boolean((ev as CustomEvent<{ isPlaying?: boolean }>).detail?.isPlaying);
      setIsRhythmActive(playing);
      if (playing) {
        triggerTapSurge();
      }
    };
    const onMainInteraction = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.('main button, main [role="button"], main canvas')) {
        triggerTapSurge();
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'korg_stage_active_sound_name' && ev.newValue && ev.newValue.trim()) {
        setActiveSoundName(ev.newValue.trim());
      }
    };
    window.addEventListener('korg-active-sound-changed', onActiveSoundChanged as EventListener);
    window.addEventListener('korg-ecg-rhythm-status', onRhythmStatus as EventListener);
    window.addEventListener('pointerdown', onMainInteraction, { capture: true, passive: true });
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('korg-active-sound-changed', onActiveSoundChanged as EventListener);
      window.removeEventListener('korg-ecg-rhythm-status', onRhythmStatus as EventListener);
      window.removeEventListener('pointerdown', onMainInteraction, { capture: true });
      window.removeEventListener('storage', onStorage);
      if (tapSurgeTimerRef.current !== null) {
        window.clearTimeout(tapSurgeTimerRef.current);
        tapSurgeTimerRef.current = null;
      }
    };
  }, []);

  const isEcgLivePlaying = midiPulseActive || isRhythmActive || isPerformanceActive || tapSurgeActive;
  const ecgBaseStroke = isMidiConnected ? '#10B981' : '#D4AF37';
  const ecgGlowStroke = isEcgLivePlaying
    ? isMidiConnected
      ? '#6EE7B7'
      : '#FEF08A'
    : isMidiConnected
      ? '#34D399'
      : '#F5D061';
  const ecgTraceClass = isEcgLivePlaying
    ? 'ecg-trace-active'
    : isMidiConnected
      ? 'ecg-trace-connected'
      : 'ecg-trace-standby';

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const saveBase64 = (dataUrl: string) => {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
      setHeaderAvatar(dataUrl);
      try {
        localStorage.setItem('maqam_stage_pro_header_avatar_v1', dataUrl);
      } catch {}
    };

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) return;

      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 256;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || maxDim) * scale));
          const h = Math.max(1, Math.round((img.height || maxDim) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            saveBase64(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const isPngLike = file.type === 'image/png' || file.type === 'image/webp';
          const compressed = isPngLike
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL('image/jpeg', 0.88);
          saveBase64(compressed || rawDataUrl);
        } catch {
          saveBase64(rawDataUrl);
        }
      };
      img.onerror = () => saveBase64(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const updateNavScrollHints = () => {
    const el = navScrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 6);
    setCanScrollRight(maxScroll - el.scrollLeft > 6);
  };

  useEffect(() => {
    updateNavScrollHints();
    const timer = window.setTimeout(updateNavScrollHints, 60);
    window.addEventListener('resize', updateNavScrollHints);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updateNavScrollHints);
    };
  }, [lang, isNavExpanded]);

  const scrollTabsBy = (delta: number) => {
    const el = navScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if ((e.target as HTMLElement)?.closest?.('.nav-tabs-scroll')) {
      touchStartRef.current = null;
      return;
    }
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;

    if (Math.abs(dy) >= 22 && Math.abs(dy) > Math.abs(dx) * 1.25) {
      if (dy < 0) {
        setIsNavExpanded(false);
      } else {
        setIsNavExpanded(true);
      }
    }
  };

  const navItems: Array<{
    id: string;
    labelAr: string;
    labelEn: string;
    icon: React.ReactNode;
    isActive: boolean;
    onClick: () => void;
    badge?: React.ReactNode;
    tooltip?: string;
  }> = [
    {
      id: 'stage',
      labelAr: 'شاشة المسرح',
      labelEn: 'Stage',
      icon: <LayoutGrid className="w-5 h-5" />,
      isActive: activeTab === 'stage',
      onClick: () => setActiveTab('stage'),
    },
    {
      id: 'korg_select',
      labelAr: 'شاشة الكورج',
      labelEn: 'Korg Select',
      icon: <Monitor className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'korg_select',
      onClick: () => setActiveTab('korg_select'),
    },
    {
      id: 'tashreeq',
      labelAr: 'تشريق المقامات',
      labelEn: 'Scale Tuning',
      icon: <Sliders className="w-5 h-5" />,
      isActive: activeTab === 'tashreeq',
      onClick: () => setActiveTab('tashreeq'),
    },
    {
      id: 'pitch',
      labelAr: 'بيتش باند',
      labelEn: 'Pitch Bend',
      icon: <MoveHorizontal className="w-5 h-5 text-[#7DD3FC]" />,
      isActive: activeTab === 'pitch',
      onClick: () => setActiveTab('pitch'),
    },
    {
      id: 'karaoke',
      labelAr: 'كاريوكي',
      labelEn: 'Karaoke',
      icon: <Mic className="w-5 h-5 text-[#E2E8F0]" />,
      isActive: activeTab === 'karaoke',
      onClick: () => setActiveTab('karaoke'),
    },
    {
      id: 'bass',
      labelAr: 'الباز التلقائي',
      labelEn: 'Auto-Bass',
      icon: <Activity className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'bass',
      onClick: () => setActiveTab('bass'),
    },
    {
      id: 'breath',
      labelAr: 'النفخ بالميكرو',
      labelEn: 'Breath Control',
      icon: <Wind className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'breath',
      onClick: () => setActiveTab('breath'),
    },
    {
      id: 'effects',
      labelAr: 'الميكسر والـ EQ',
      labelEn: 'MAXX EQ & Audio',
      icon: <Sparkles className="w-5 h-5 text-[#BAE6FD]" />,
      isActive: activeTab === 'effects',
      onClick: () => setActiveTab('effects'),
    },
    {
      id: 'pa_manager',
      labelAr: 'إدارة السيتات',
      labelEn: 'Set Manager',
      icon: <FolderCog className="w-5 h-5" />,
      isActive: activeTab === 'pa_manager',
      onClick: () => setActiveTab('pa_manager'),
      badge: !isPro ? (
        <span className="absolute -top-1 -end-1 inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[#050507] border border-[#38BDF8]/50 text-[#BAE6FD] text-[8px] font-black leading-none">
          <Lock className="w-2 h-2" />
          PRO
        </span>
      ) : undefined,
    },
    {
      id: 'theme',
      labelAr: 'تخصيص الواجهة',
      labelEn: 'Theme UI',
      icon: <Palette className={`w-5 h-5 ${theme.accentText}`} />,
      isActive: false,
      onClick: onOpenUiSettings,
    },
    {
      id: 'settings',
      labelAr: 'إعدادات MIDI',
      labelEn: 'MIDI Setup',
      icon: <Settings className="w-5 h-5" />,
      isActive: activeTab === 'settings',
      onClick: () => setActiveTab('settings'),
      tooltip: isMidiConnected ? selectedOutputName : undefined,
      badge: (
        <span
          className={`absolute top-0.5 end-0.5 w-2.5 h-2.5 rounded-full ${
            isMidiConnected
              ? 'bg-emerald-400 border border-emerald-200'
              : 'bg-neutral-500'
          }`}
        />
      ),
    },
  ];

  return (
    <header
      dir="ltr"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        paddingTop: isCompactLandscape
          ? 'max(6px, env(safe-area-inset-top, 0px))'
          : 'max(10px, env(safe-area-inset-top, 0px))',
        paddingLeft: 'max(12px, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(12px, env(safe-area-inset-right, 0px))',
      }}
      className="w-full shrink-0 bg-[#09090D] border-b border-white/10 relative z-50 select-none touch-pan-y"
    >
      {/* Row 1: Model Selector + Mode Switcher -> Centered Gold Brand & PRO -> Action Controls */}
      <div
        dir="ltr"
        className={`w-full max-w-full flex flex-col items-center relative z-10 ${
          isCompactLandscape ? 'px-1 py-0.5 gap-1' : 'px-1.5 sm:px-2 py-1.5 gap-1.5'
        }`}
      >
        {/* Top + Middle Rows (merged onto 1 ultra-slim bar in Landscape; stacked in Portrait) */}
        <div
          dir="ltr"
          className={`w-full max-w-full flex min-w-0 ${
            isCompactLandscape
              ? 'flex-wrap items-center justify-between gap-2'
              : 'flex-col items-center gap-2'
          }`}
        >
        {/* Top Row: Model Selector (KORG Pa3X / Pa600) + ? button + [KORG PA | Synth | YAMAHA] */}
        <div
          dir="ltr"
          className={`flex flex-wrap items-center justify-center min-w-0 max-w-full ${
            isCompactLandscape ? 'gap-1.5' : 'w-full gap-2'
          }`}
        >
          {/* Unified Smart Model Selector + Quick ? Setup Guide */}
          <div dir="ltr" className="inline-flex items-center gap-1 shrink-0">
            <select
              value={smartModelId}
              onChange={(e) => {
                const nextId = e.target.value as SmartModelId;
                onChangeSmartModel(nextId);
              }}
              aria-label={isAr ? 'اختيار موديل الأورج (المبدل الذكي)' : 'Keyboard Model Auto-Protocol Switcher'}
              className={`rounded-xl bg-[#0D0E13] border border-white/15 text-white font-mono font-bold outline-none cursor-pointer ${
                isCompactLandscape
                  ? 'px-1.5 py-[1px] text-[9.5px] max-w-[115px]'
                  : 'px-2.5 py-1 text-[11px] max-w-[155px] sm:max-w-[210px]'
              }`}
            >
              <optgroup label={isAr ? '── عائلة KORG PA ──' : '── KORG PA Series ──'} className="bg-[#0B0B0E] text-[#F5D061]">
                {SMART_MODELS.filter((m) => m.category === 'korg_pa').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={isAr ? '── أورغات ياماها الشرقية ──' : '── Yamaha Oriental & Arranger ──'} className="bg-[#0B0B0E] text-[#38BDF8]">
                {SMART_MODELS.filter((m) => m.category === 'yamaha').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={isAr ? '── السينثسايزر (MTS + PB) ──' : '── Synthesizers (MTS + PB) ──'} className="bg-[#0B0B0E] text-emerald-400">
                {SMART_MODELS.filter((m) => m.category === 'synth').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
            </select>

            {onOpenSetupGuide && (
              <button
                type="button"
                onClick={onOpenSetupGuide}
                aria-label={isAr ? 'دليل الربط السريع' : 'Setup Guide'}
                title={isAr ? 'دليل الربط السريع حسب الموديل (? Setup Guide)' : 'Quick Setup Guide (?)'}
                className={`${
                  isCompactLandscape ? 'w-4 h-4 text-[9px]' : 'w-6 h-6 text-[11px]'
                } rounded-full bg-[#0D0E13] border border-[#F5D061]/35 text-[#F5D061] font-black inline-flex items-center justify-center shrink-0`}
              >
                ?
              </button>
            )}
          </div>

          <div
            dir="ltr"
            className="inline-flex items-center rounded-xl bg-[#0A0B0F] border border-white/10 p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                onSelectBrand('korg');
                onChangeKeyboardMode('pa_series');
                if (!smartModelId.startsWith('korg_')) {
                  onChangeSmartModel('korg_pa600');
                }
              }}
              aria-pressed={activeBrand === 'korg' && keyboardMode === 'pa_series'}
              className={`${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] gap-1' : 'px-2 sm:px-2.5 py-1 text-[10px] sm:text-[11px] gap-1.5'
              } rounded-lg font-mono font-black tracking-wide active-press flex items-center whitespace-nowrap ${
                activeBrand === 'korg' && keyboardMode === 'pa_series'
                  ? 'hardware-keycap-gold text-[#0B0D12]'
                  : 'text-slate-400 hover:text-white'
              }`}
              title={isAr ? 'وضع أورغات KORG PA (تشريق SysEx + استدعاء البيرفورمانس والإيقاعات على قناة 16)' : 'KORG PA Arranger Mode (Universal Scale SysEx + Ch 16 Performance & Style)'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeBrand === 'korg' && keyboardMode === 'pa_series'
                    ? 'bg-emerald-600'
                    : 'bg-slate-600'
                }`}
              />
              <span>KORG PA</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectBrand('korg');
                onChangeKeyboardMode('kronos');
                if (!smartModelId.startsWith('synth_')) {
                  onChangeSmartModel('synth_kronos');
                }
              }}
              aria-pressed={activeBrand === 'korg' && keyboardMode === 'kronos'}
              className={`${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px]' : 'px-2 py-1 text-[10px] sm:text-[11px]'
              } rounded-lg font-mono font-black tracking-wide active-press flex items-center gap-1 whitespace-nowrap ${
                activeBrand === 'korg' && keyboardMode === 'kronos'
                  ? 'crystal-sapphire-jewel-active text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
              title={isAr ? 'وضع السينثسايزر (تشريق MTS + بيتش باند و Bank+PC على قناة 1)' : 'Synthesizer Mode (MTS Real-Time SysEx + Pitch Bend & Bank+PC Ch1)'}
            >
              <span>Synth</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectBrand('yamaha');
                onChangeKeyboardMode('pa_series');
                if (!smartModelId.startsWith('yamaha_')) {
                  const mappedId =
                    yamahaModel === 'genos'
                      ? 'yamaha_genos'
                      : yamahaModel === 'psr_sx'
                      ? 'yamaha_psr_sx'
                      : yamahaModel === 'psr_or700_a3000'
                      ? 'yamaha_psr_a3000'
                      : 'yamaha_psr_a5000';
                  onChangeSmartModel(mappedId);
                }
              }}
              aria-pressed={activeBrand === 'yamaha'}
              className={`${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] gap-1' : 'px-2 sm:px-2.5 py-1 text-[10px] sm:text-[11px] gap-1.5'
              } rounded-lg font-mono font-black tracking-wide active-press flex items-center whitespace-nowrap ${
                activeBrand === 'yamaha'
                  ? 'hardware-keycap-gold text-[#0B0D12]'
                  : 'text-slate-400 hover:text-white'
              }`}
              title={isAr ? 'وضع أورغات ياماها الشرقية (تشريق Yamaha Scale Tune و بنوك XG)' : 'Yamaha Oriental & Arranger Mode (Yamaha Scale Tune SysEx & XG Banks)'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeBrand === 'yamaha'
                    ? 'bg-emerald-600'
                    : 'bg-slate-600'
                }`}
              />
              <span>YAMAHA</span>
            </button>
          </div>
        </div>

        {/* Middle Row: Gold PRO Button + Centered Solid Gold App Name / WAEL CHETOUI + Gold Profile/Logo Circle on Right */}
        <div
          dir="ltr"
          className={`flex flex-wrap items-center justify-center text-center min-w-0 max-w-full relative z-10 ${
            isCompactLandscape ? 'gap-2 py-0' : 'w-full gap-3 py-0.5'
          }`}
        >
          {isPro ? (
            <span
              className={`${
                isCompactLandscape ? 'px-1.5 py-[2px] text-[8.5px]' : 'px-2.5 py-1 text-[10px]'
              } rounded-lg hardware-keycap-gold-active text-[#0B0D12] font-black tracking-wider inline-flex items-center gap-1 shrink-0 leading-none`}
            >
              <Crown className={isCompactLandscape ? 'w-2.5 h-2.5 text-[#0B0D12]' : 'w-3 h-3 text-[#0B0D12]'} />
              PRO
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenPro}
              className={`${
                isCompactLandscape ? 'px-1.5 py-[2px] text-[8.5px]' : 'px-2.5 py-1 text-[10px]'
              } rounded-lg hardware-keycap-gold text-[#0B0D12] font-black inline-flex items-center gap-1 shrink-0 leading-none`}
            >
              <Lock className={isCompactLandscape ? 'w-2.5 h-2.5 text-[#0B0D12]' : 'w-3 h-3 text-[#0B0D12]'} />
              <span>{isAr ? 'تفعيل PRO' : 'PRO'}</span>
            </button>
          )}

          <div className="flex flex-col items-center justify-center text-center min-w-0 max-w-full overflow-hidden">
            <h1
              style={{
                color: '#F5D061',
                fontSize: isCompactLandscape ? '11.5px' : '16px',
                fontWeight: 800,
                lineHeight: isCompactLandscape ? 1.2 : 1.3,
              }}
              className="header-brand-gold truncate max-w-full"
            >
              Korg &amp; Yamaha Pro
            </h1>
            <span
              onClick={onSignatureTap}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                color: '#D4AF37',
                fontSize: isCompactLandscape ? '8.5px' : '11px',
                letterSpacing: isCompactLandscape ? '1px' : '2px',
                fontWeight: 700,
                lineHeight: isCompactLandscape ? 1.2 : 1.25,
              }}
              className={`header-dev-gold uppercase select-none cursor-default truncate max-w-full ${
                isCompactLandscape ? 'mt-0' : 'mt-0.5'
              }`}
            >
              WAEL CHETOUI
            </span>

            {/* Lightweight Static Gold/Emerald Divider Line (Zero SVG animations/filters) */}
            <div
              dir="ltr"
              aria-hidden="true"
              className={`${
                isCompactLandscape ? 'w-[84px] h-[2px] mt-0.5' : 'w-[140px] sm:w-[164px] h-[2px] mt-1'
              } rounded-full ${isMidiConnected ? 'bg-emerald-500/70' : 'bg-[#D4AF37]/60'}`}
            />
          </div>

          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            onChange={handleAvatarFileChange}
            className="hidden"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => avatarInputRef.current?.click()}
            aria-label={isAr ? 'اختيار صورة شخصية أو شعار' : 'Choose profile or logo photo'}
            title={isAr ? 'اضغط لاختيار صورة من المعرض' : 'Tap to choose photo from gallery'}
            className={`${
              isCompactLandscape ? 'w-[26px] h-[26px]' : 'w-[54px] h-[54px]'
            } rounded-full border-2 border-amber-400 bg-[#0D0E13] flex items-center justify-center overflow-hidden shrink-0 cursor-pointer p-0`}
          >
            {headerAvatar ? (
              <img
                src={headerAvatar}
                alt="Profile"
                className="w-full h-full object-cover"
              />
            ) : (
              <Camera className={isCompactLandscape ? 'w-3 h-3 text-amber-400' : 'w-5 h-5 text-amber-400'} />
            )}
          </button>
        </div>
        </div>

        {/* Bottom Action Row: Language (عربي/EN) / PANIC / Update / Fullscreen / Sound + MIDI Pulse LED + Active Voice */}
        <div
          dir="ltr"
          className={`w-full flex flex-wrap items-center justify-center ${
            isCompactLandscape ? 'gap-1' : 'gap-1.5'
          }`}
        >
          <button
            type="button"
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            className={`${
              isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
            } font-bold text-white crystal-sapphire-jewel rounded-lg whitespace-nowrap`}
            title={isAr ? 'تبديل اللغة إلى الإنجليزية' : 'Switch Language to Arabic'}
          >
            {lang === 'ar' ? 'EN' : 'عربي'}
          </button>

          <button
            type="button"
            onClick={onPanic}
            className={`flex items-center gap-1 ${
              isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
            } font-black text-white crystal-ruby-jewel rounded-lg whitespace-nowrap`}
            title={isAr ? 'كتم فوري لجميع الأصوات (Panic)' : 'Mute all sounds immediately (Panic)'}
          >
            <ShieldAlert className={isCompactLandscape ? 'w-2.5 h-2.5 text-rose-100' : 'w-3.5 h-3.5 text-rose-100'} />
            <span>{isAr ? 'طوارئ' : 'PANIC'}</span>
          </button>

          {onOpenAppUpdate && (
            <button
              type="button"
              onClick={onOpenAppUpdate}
              className={`flex items-center gap-1 ${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
              } font-black rounded-lg whitespace-nowrap cursor-pointer ${
                hasAppUpdate
                  ? 'bg-rose-600 border border-rose-300 text-[#FFFFFF]'
                  : 'crystal-emerald-jewel text-white'
              }`}
              title={
                hasAppUpdate
                  ? isAr
                    ? 'تحديث جديد متوفر — اضغط للتنزيل الآن'
                    : 'Update available — tap to install now'
                  : isAr
                  ? 'فحص التحديثات يدوياً'
                  : 'Check for updates'
              }
            >
              <span>
                {hasAppUpdate
                  ? isAr
                    ? '🔴 تحديث جديد متوفر'
                    : '🔴 Update Available'
                  : isAr
                  ? '🔄 تحديث'
                  : '🔄 Update'}
              </span>
            </button>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`flex items-center gap-1 ${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
              } font-bold rounded-lg whitespace-nowrap ${
                isFullscreen
                  ? 'crystal-sapphire-jewel-active text-white'
                  : 'crystal-orange-jewel text-white'
              }`}
              title={isAr ? 'تثبيت ملء الشاشة وإخفاء شريط المتصفح' : 'Lock Fullscreen Mode'}
            >
              {isFullscreen ? (
                <Minimize2 className={isCompactLandscape ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
              ) : (
                <Maximize2 className={isCompactLandscape ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
              )}
              <span>{isFullscreen ? (isAr ? 'خروج' : 'EXIT') : (isAr ? 'تكبير' : 'FULL')}</span>
            </button>
          )}

          {onToggleTaptic && (
            <button
              type="button"
              onClick={onToggleTaptic}
              className={`flex items-center gap-1 ${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
              } font-bold rounded-lg whitespace-nowrap ${
                tapticEnabled
                  ? 'crystal-cyan-jewel text-white'
                  : 'bg-[#0D0E13] border border-white/15 text-slate-400 hover:text-white'
              }`}
              title={isAr ? 'تفعيل أو كتم صوت نقرات الواجهة' : 'Toggle UI click sound'}
            >
              {tapticEnabled ? (
                <Volume2 className={isCompactLandscape ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
              ) : (
                <VolumeX className={isCompactLandscape ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
              )}
              <span>{isAr ? 'الصوت' : 'SFX'}</span>
            </button>
          )}

          {/* AI Assistant Quick Modal Button */}
          {onOpenAiAssistant && (
            <button
              type="button"
              onClick={onOpenAiAssistant}
              className={`flex items-center gap-1 ${
                isCompactLandscape ? 'px-1.5 py-[1px] text-[9px] leading-tight' : 'px-2.5 py-1 text-[11px]'
              } rounded-lg bg-[#0E2A47] border border-[#38BDF8]/50 text-[#BAE6FD] font-black whitespace-nowrap cursor-pointer`}
              title={isAr ? 'المساعد الذكي (حل المشاكل والشراء والتفعيل)' : 'AI Assistant (Troubleshooting & Activation)'}
            >
              <Bot className={isCompactLandscape ? 'w-2.5 h-2.5 text-[#38BDF8]' : 'w-3.5 h-3.5 text-[#38BDF8]'} />
              <span>{isAr ? 'مساعد AI' : 'AI Help'}</span>
            </button>
          )}

          {/* Live MIDI Connection & TX/RX Pulse LED */}
          <div
            dir="ltr"
            title={
              isMidiConnected
                ? `${selectedOutputName} (${midiPulseDir.toUpperCase()})`
                : isAr
                ? 'MIDI غير متصل'
                : 'MIDI Disconnected'
            }
            className={`inline-flex items-center gap-1 ${
              isCompactLandscape ? 'px-1.5 py-[1px]' : 'px-2 py-1'
            } rounded-lg ${
              isMidiConnected
                ? midiPulseActive
                  ? 'bg-emerald-950 border border-emerald-400'
                  : 'bg-[#081F17] border border-emerald-500/45'
                : 'bg-[#0D0E13] border border-white/15'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isMidiConnected
                  ? 'bg-emerald-400'
                  : 'bg-slate-500'
              }`}
            />
            <span
              className={`${
                isCompactLandscape ? 'text-[8.5px]' : 'text-[10px]'
              } font-mono font-black tracking-wider ${
                isMidiConnected ? 'text-emerald-300' : 'text-slate-400'
              }`}
            >
              MIDI
            </span>
            {isMidiConnected && selectedOutputName && (
              <span
                className={`${
                  isCompactLandscape ? 'text-[8.5px] max-w-[135px]' : 'text-[10px] max-w-[140px] sm:max-w-[200px]'
                } font-mono font-bold text-emerald-300 truncate`}
              >
                · {selectedOutputName}
              </span>
            )}
          </div>

          {/* Active Voice Badge */}
          <div
            dir="ltr"
            title={isAr ? `الصوت النشط حالياً: ${activeSoundName}` : `Active Voice: ${activeSoundName}`}
            className={`inline-flex items-center gap-1 ${
              isCompactLandscape ? 'px-1.5 py-[1px] max-w-[115px]' : 'px-2 py-1 max-w-[155px] sm:max-w-[205px]'
            } rounded-lg bg-[#0D0E13] border border-[#F5D061]/30`}
          >
            <span
              dir={isAr ? 'rtl' : 'ltr'}
              className={`${
                isCompactLandscape ? 'text-[8.5px]' : 'text-[10px]'
              } font-mono font-bold text-[#F5D061] truncate`}
            >
              {isAr ? `النشط: ${activeSoundName}` : `Active: ${activeSoundName}`}
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Collapsible Horizontal-Scroll Navigation Drawer */}
      <div
        dir="ltr"
        aria-hidden={!isNavExpanded}
        className={`w-full bg-[#050507] ${
          isNavExpanded
            ? isCompactLandscape
              ? 'max-h-[34px] overflow-visible'
              : 'max-h-[84px] overflow-visible'
            : 'max-h-0 pointer-events-none overflow-hidden'
        }`}
      >
        <nav
          dir="ltr"
          aria-label={isAr ? 'القائمة الرئيسية' : 'Main Navigation'}
          className="relative w-full"
        >
          {canScrollLeft && (
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-[#050507] flex items-center justify-start pl-1">
              <button
                type="button"
                onClick={() => scrollTabsBy(-180)}
                aria-label={isAr ? 'تمرير التبويبات لليسار' : 'Scroll tabs left'}
                className="pointer-events-auto w-6 h-6 rounded-full bg-[#0D0E13] border border-[#F5D061]/40 text-[#F5D061] flex items-center justify-center"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div
            ref={navScrollRef}
            dir="ltr"
            onScroll={updateNavScrollHints}
            className={`nav-tabs-scroll flex flex-nowrap pl-2 pr-10 w-full items-center ${
              isCompactLandscape ? 'gap-1 py-[2px]' : 'gap-2 py-2'
            }`}
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                tabIndex={isNavExpanded ? 0 : -1}
                onClick={item.onClick}
                title={item.tooltip || (isAr ? item.labelAr : item.labelEn)}
                className={`${
                  isCompactLandscape ? 'px-2 py-[2px] gap-1' : 'px-3 py-1.5 gap-1.5'
                } rounded-lg whitespace-nowrap flex items-center shrink-0 focus:outline-none relative ${
                  item.isActive
                    ? 'crystal-sapphire-jewel-active text-white font-extrabold'
                    : 'bg-[#0D0E13] border border-white/15 text-slate-200 hover:text-white hover:bg-[#14161E]'
                }`}
              >
                <span className={`${isCompactLandscape ? 'w-3 h-3' : 'w-4 h-4'} shrink-0 flex items-center justify-center`}>
                  {item.icon}
                </span>
                <span className={`${isCompactLandscape ? 'text-[9.5px]' : 'text-xs'} font-bold`}>
                  {isAr ? item.labelAr : item.labelEn}
                </span>
                {item.badge}
              </button>
            ))}
          </div>

          {canScrollRight && (
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-11 bg-[#050507] flex items-center justify-end pr-1">
              <button
                type="button"
                onClick={() => scrollTabsBy(180)}
                aria-label={isAr ? 'تمرير التبويبات لليمين' : 'Scroll tabs right'}
                className="pointer-events-auto w-6 h-6 rounded-full bg-[#0D0E13] border border-[#F5D061]/40 text-[#F5D061] flex items-center justify-center"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* Centered Sleek Pull-Tab Handle (Tap or Swipe Up/Down) */}
      <div className="w-full flex items-center justify-center bg-[#050507]">
        <button
          type="button"
          onClick={() => setIsNavExpanded((prev) => !prev)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          aria-expanded={isNavExpanded}
          aria-label={
            isNavExpanded
              ? isAr
                ? 'إخفاء شريط الأيقونات'
                : 'Collapse navigation icons'
              : isAr
                ? 'إظهار شريط الأيقونات'
                : 'Expand navigation icons'
          }
          title={
            isNavExpanded
              ? isAr
                ? 'اضغط أو اسحب للأعلى لإخفاء القائمة'
                : 'Tap or swipe up to hide menu'
              : isAr
                ? 'اضغط أو اسحب للأسفل لإظهار القائمة'
                : 'Tap or swipe down to show menu'
          }
          className={`touch-pan-y group flex items-center justify-center gap-1.5 px-6 rounded-full bg-[#0D0E13] border border-white/15 hover:bg-[#14161E] cursor-pointer select-none ${
            isCompactLandscape ? 'py-0 my-[1px]' : 'py-0.5 my-[2px]'
          }`}
        >
          <span className="w-7 h-1 rounded-full bg-slate-500 group-hover:bg-slate-300" />
          {isNavExpanded ? (
            <ChevronUp className={`w-3.5 h-3.5 ${theme.accentText}`} />
          ) : (
            <ChevronDown className={`w-3.5 h-3.5 ${theme.accentText}`} />
          )}
        </button>
      </div>
    </header>
  );
};
