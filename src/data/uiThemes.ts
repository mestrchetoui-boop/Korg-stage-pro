export type UiThemeId = 'gold' | 'cyan' | 'red' | 'emerald' | 'purple' | 'orange' | 'pink' | 'blue';
export type UiButtonSize = 'small' | 'medium' | 'large' | 'xl';
export type UiColumnsCount = 2 | 3 | 4;

export interface AppTextColorPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  hex: string;
}

export const APP_TEXT_COLOR_PRESETS: AppTextColorPreset[] = [
  { id: 'ice_cyan', nameAr: 'سماوي ثلجي فاتح', nameEn: 'Ice Cyan Light', hex: '#BAE6FD' },
  { id: 'pearl_white', nameAr: 'أبيض لؤلؤي ناصع', nameEn: 'Pearl White', hex: '#F8FAFC' },
  { id: 'metallic_silver', nameAr: 'فضي معدني لامع', nameEn: 'Metallic Silver', hex: '#E2E8F0' },
  { id: 'platinum_silver', nameAr: 'فضي بلاتيني', nameEn: 'Platinum Silver', hex: '#CBD5E1' },
  { id: 'crystal_cyan', nameAr: 'سماوي كريستالي', nameEn: 'Crystal Cyan', hex: '#38BDF8' },
  { id: 'mint_emerald', nameAr: 'زمردي فاتح', nameEn: 'Mint Emerald', hex: '#34D399' },
  { id: 'ice_sapphire', nameAr: 'أزرق ملكي فاتح', nameEn: 'Ice Sapphire', hex: '#60A5FA' },
];

export interface UiCustomizationSettings {
  buttonSize: UiButtonSize;
  columns: UiColumnsCount;
  fontSize: number; // 1 (XS) to 5 (XL), default 3
  brightness: number; // 30 to 120 (%), default 100
  theme: UiThemeId; // Locked to 'gold' (Liquid Gold outer frame)
  soundColor: UiThemeId;
  styleColor: UiThemeId;
  useIndividualPadColors: boolean;
  appTextColor: string;
  customAppTextActive: boolean;
}

export const UI_SETTINGS_STORAGE_KEY = 'korg_ui_customization_v1';

export const DEFAULT_UI_SETTINGS: UiCustomizationSettings = {
  buttonSize: 'medium',
  columns: 3,
  fontSize: 3,
  brightness: 100,
  theme: 'gold',
  soundColor: 'gold',
  styleColor: 'cyan',
  useIndividualPadColors: true,
  appTextColor: '#F8FAFC',
  customAppTextActive: false,
};

export function normalizeHexColor(raw?: string, fallback = '#F8FAFC'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === '#E5C76B' || trimmed === '#D4AF37' || trimmed === '#9C7A1F' || trimmed === '#F59E0B' || trimmed === '#FBBF24' || trimmed === '#FDE68A') {
    return trimmed;
  }
  if (/^#[0-9A-F]{6}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export interface UiThemePreset {
  id: UiThemeId;
  nameAr: string;
  nameEn: string;
  swatchColor: string;
  panelBorder: string;
  headerBorder: string;
  accentText: string;
  secondaryAccentText: string;
  buttonIdle: string;
  buttonActive: string;
  buttonTextIdle: string;
  buttonTextActive: string;
  tabActive: string;
  pillActive: string;
  glowBox: string;
}

export const UI_THEME_PRESETS: Record<UiThemeId, UiThemePreset> = {
  gold: {
    id: 'gold',
    nameAr: 'ذهبي ملكي فاخر (Royal Gold)',
    nameEn: 'Royal Gold',
    swatchColor: 'bg-gradient-to-br from-[#F5D061] via-[#D4AF37] to-[#B45309]',
    panelBorder: 'border border-[rgba(245,208,97,0.32)] rounded-[14px]',
    headerBorder: 'border-[rgba(245,208,97,0.28)]',
    accentText: 'text-[#F5D061]',
    secondaryAccentText: 'text-[#FDE68A]',
    buttonIdle:
      'hardware-keycap-gold rounded-[12px] border border-[rgba(253,230,138,0.75)]',
    buttonActive:
      'hardware-keycap-gold-active rounded-[12px] border border-[#FEF08A] ring-2 ring-[#F5D061]/85',
    buttonTextIdle: 'text-[#000000] font-bold',
    buttonTextActive: 'text-[#000000] font-extrabold',
    tabActive:
      'hardware-keycap-gold-active text-[#000000] font-extrabold rounded-[12px] border border-[#FEF08A] shadow-[0_0_16px_rgba(245,208,97,0.58)]',
    pillActive: 'hardware-keycap-gold-active text-[#000000] font-extrabold rounded-[12px] border border-[#FEF08A] shadow-[0_0_14px_rgba(245,208,97,0.48)]',
    glowBox: 'shadow-[0_0_20px_rgba(245,208,97,0.4)]',
  },
  cyan: {
    id: 'cyan',
    nameAr: 'سافاير سماوي (Crystal Cyan)',
    nameEn: 'Crystal Cyan',
    swatchColor: 'bg-gradient-to-br from-[#38BDF8] to-[#0284C7]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#38BDF8]',
    secondaryAccentText: 'text-[#7DD3FC]',
    buttonIdle:
      'pad-fill-cyan rounded-[12px] border border-[rgba(186,230,253,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-cyan-active rounded-[12px] border border-[#BAE6FD] ring-1 ring-[#38BDF8]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-sky-500/20 text-sky-300 border border-[#38BDF8]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(56,189,248,0.35)]',
    pillActive: 'pad-fill-cyan-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#BAE6FD] led-glow-cyan',
    glowBox: 'shadow-[0_0_14px_rgba(56,189,248,0.28)]',
  },
  emerald: {
    id: 'emerald',
    nameAr: 'زمرد كريستال (Crystal Emerald)',
    nameEn: 'Crystal Emerald',
    swatchColor: 'bg-gradient-to-br from-[#10B981] to-[#047857]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#34D399]',
    secondaryAccentText: 'text-[#6EE7B7]',
    buttonIdle:
      'pad-fill-emerald rounded-[12px] border border-[rgba(167,243,208,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-emerald-active rounded-[12px] border border-[#D1FAE5] ring-1 ring-[#34D399]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-emerald-500/20 text-emerald-300 border border-[#34D399]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(16,185,129,0.35)]',
    pillActive: 'pad-fill-emerald-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#D1FAE5] led-glow-emerald',
    glowBox: 'shadow-[0_0_14px_rgba(16,185,129,0.28)]',
  },
  purple: {
    id: 'purple',
    nameAr: 'بنفسجي ملكي (Crystal Purple)',
    nameEn: 'Crystal Purple',
    swatchColor: 'bg-gradient-to-br from-[#A855F7] to-[#7E22CE]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#C084FC]',
    secondaryAccentText: 'text-[#E9D5FF]',
    buttonIdle:
      'pad-fill-purple rounded-[12px] border border-[rgba(233,213,255,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-purple-active rounded-[12px] border border-[#F3E8FF] ring-1 ring-[#C084FC]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-purple-500/20 text-purple-300 border border-[#C084FC]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(168,85,247,0.35)]',
    pillActive: 'pad-fill-purple-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#F3E8FF] shadow-[0_0_12px_rgba(168,85,247,0.65)]',
    glowBox: 'shadow-[0_0_14px_rgba(168,85,247,0.28)]',
  },
  red: {
    id: 'red',
    nameAr: 'ياقوت أحمر (Crystal Ruby)',
    nameEn: 'Crystal Ruby',
    swatchColor: 'bg-gradient-to-br from-[#FB7185] to-[#881337]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#FDA4AF]',
    secondaryAccentText: 'text-[#FECDD3]',
    buttonIdle:
      'pad-fill-crimson rounded-[12px] border border-[rgba(254,202,202,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-crimson-active rounded-[12px] border border-[#FEE2E2] ring-1 ring-[#FB7185]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-rose-500/20 text-rose-300 border border-[#FB7185]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(244,63,94,0.35)]',
    pillActive: 'pad-fill-crimson-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FEE2E2] led-glow-red',
    glowBox: 'shadow-[0_0_14px_rgba(244,63,94,0.28)]',
  },
  orange: {
    id: 'orange',
    nameAr: 'عنبري ناري (Amber Crystal)',
    nameEn: 'Amber Crystal',
    swatchColor: 'bg-gradient-to-br from-[#FB923C] to-[#EA580C]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#FB923C]',
    secondaryAccentText: 'text-[#FDBA74]',
    buttonIdle:
      'pad-fill-orange rounded-[12px] border border-[rgba(254,215,170,0.4)] hover:brightness-110',
    buttonActive:
      'pad-fill-orange-active rounded-[12px] border border-[#FFEDD5] ring-1 ring-[#FB923C]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-orange-500/20 text-orange-300 border border-[#FB923C]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(249,115,22,0.35)]',
    pillActive: 'pad-fill-orange-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FFEDD5] shadow-[0_0_12px_rgba(249,115,22,0.65)]',
    glowBox: 'shadow-[0_0_14px_rgba(249,115,22,0.28)]',
  },
  pink: {
    id: 'pink',
    nameAr: 'ماجنتا كريستال (Crystal Pink)',
    nameEn: 'Crystal Magenta',
    swatchColor: 'bg-gradient-to-br from-[#F472B6] to-[#DB2777]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#F472B6]',
    secondaryAccentText: 'text-[#F9A8D4]',
    buttonIdle:
      'pad-fill-magenta rounded-[12px] border border-[rgba(251,207,232,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-magenta-active rounded-[12px] border border-[#FCE7F3] ring-1 ring-[#F472B6]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-pink-500/20 text-pink-300 border border-[#F472B6]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(236,72,153,0.35)]',
    pillActive: 'pad-fill-magenta-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FCE7F3] shadow-[0_0_12px_rgba(236,72,153,0.65)]',
    glowBox: 'shadow-[0_0_14px_rgba(236,72,153,0.28)]',
  },
  blue: {
    id: 'blue',
    nameAr: 'سافاير ملكي (Royal Sapphire)',
    nameEn: 'Royal Sapphire',
    swatchColor: 'bg-gradient-to-br from-[#60A5FA] to-[#1D4ED8]',
    panelBorder: 'border border-[rgba(148,163,184,0.25)] rounded-[14px]',
    headerBorder: 'border-[rgba(148,163,184,0.25)]',
    accentText: 'text-[#60A5FA]',
    secondaryAccentText: 'text-[#93C5FD]',
    buttonIdle:
      'pad-fill-amber rounded-[12px] border border-[rgba(191,219,254,0.35)] hover:brightness-110',
    buttonActive:
      'pad-fill-amber-active rounded-[12px] border border-[#DBEAFE] ring-1 ring-[#60A5FA]/80',
    buttonTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
    tabActive:
      'bg-blue-500/20 text-blue-300 border border-[#60A5FA]/65 rounded-[12px] font-bold shadow-[0_0_10px_rgba(59,130,246,0.35)]',
    pillActive: 'pad-fill-amber-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#DBEAFE] shadow-[0_0_12px_rgba(59,130,246,0.65)]',
    glowBox: 'shadow-[0_0_14px_rgba(59,130,246,0.28)]',
  },
};

export function loadUiSettings(): UiCustomizationSettings {
  try {
    const raw = localStorage.getItem(UI_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UiCustomizationSettings> & { vibrantV15Migrated?: boolean };
    const buttonSize: UiButtonSize =
      parsed.buttonSize === 'small' ||
      parsed.buttonSize === 'medium' ||
      parsed.buttonSize === 'large' ||
      parsed.buttonSize === 'xl'
        ? parsed.buttonSize
        : DEFAULT_UI_SETTINGS.buttonSize;
    const columns: UiColumnsCount =
      parsed.columns === 2 || parsed.columns === 3 || parsed.columns === 4
        ? parsed.columns
        : DEFAULT_UI_SETTINGS.columns;
    const fontSize =
      typeof parsed.fontSize === 'number' && Number.isFinite(parsed.fontSize)
        ? Math.max(1, Math.min(5, Math.round(parsed.fontSize)))
        : DEFAULT_UI_SETTINGS.fontSize;
    const brightness =
      typeof parsed.brightness === 'number' && Number.isFinite(parsed.brightness)
        ? Math.max(30, Math.min(120, Math.round(parsed.brightness)))
        : DEFAULT_UI_SETTINGS.brightness;
    // Lock outer frame & borders permanently to Royal Liquid Gold
    const theme: UiThemeId = 'gold';
    const soundColor: UiThemeId =
      parsed.soundColor && parsed.soundColor in UI_THEME_PRESETS
        ? (parsed.soundColor as UiThemeId)
        : DEFAULT_UI_SETTINGS.soundColor;
    const styleColor: UiThemeId =
      parsed.styleColor && parsed.styleColor in UI_THEME_PRESETS
        ? (parsed.styleColor as UiThemeId)
        : DEFAULT_UI_SETTINGS.styleColor;
    let useIndividualPadColors =
      typeof parsed.useIndividualPadColors === 'boolean'
        ? parsed.useIndividualPadColors
        : DEFAULT_UI_SETTINGS.useIndividualPadColors;
    try {
      if (!localStorage.getItem('korg_vibrant_v15_migrated')) {
        useIndividualPadColors = true;
        localStorage.setItem('korg_vibrant_v15_migrated', '1');
        localStorage.setItem(
          UI_SETTINGS_STORAGE_KEY,
          JSON.stringify({ ...parsed, useIndividualPadColors: true })
        );
      }
    } catch {}
    const appTextColor = normalizeHexColor(parsed.appTextColor, DEFAULT_UI_SETTINGS.appTextColor);
    const customAppTextActive = Boolean(parsed.customAppTextActive);
    return {
      buttonSize,
      columns,
      fontSize,
      brightness,
      theme,
      soundColor,
      styleColor,
      useIndividualPadColors,
      appTextColor,
      customAppTextActive,
    };
  } catch {
    return DEFAULT_UI_SETTINGS;
  }
}

export function saveUiSettings(settings: UiCustomizationSettings): void {
  try {
    localStorage.setItem(
      UI_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        ...settings,
        theme: 'gold',
        appTextColor: normalizeHexColor(settings.appTextColor, DEFAULT_UI_SETTINGS.appTextColor),
      })
    );
  } catch {}
}

export function getButtonSizeClasses(size: UiButtonSize, isPortrait: boolean): string {
  if (isPortrait) {
    switch (size) {
      case 'small':
        return 'min-h-[44px] p-1.5';
      case 'medium':
        return 'min-h-[60px] p-2';
      case 'large':
        return 'min-h-[76px] p-2.5';
      case 'xl':
        return 'min-h-[94px] p-3';
    }
  }
  switch (size) {
    case 'small':
      return 'min-h-[38px] px-1.5 py-0.5';
    case 'medium':
      return 'min-h-[46px] px-1.5 py-1';
    case 'large':
      return 'min-h-[60px] px-2 py-1.5';
    case 'xl':
      return 'min-h-[76px] px-2.5 py-2';
  }
}

export function getColumnsGridClass(columns: UiColumnsCount): string {
  switch (columns) {
    case 2:
      return 'grid-cols-2';
    case 4:
      return 'grid-cols-4';
    default:
      return 'grid-cols-3';
  }
}

export function getButtonFontClasses(fontSize: number): { title: string; subtitle: string } {
  switch (fontSize) {
    case 1:
      return { title: 'text-xs', subtitle: 'text-[7px]' };
    case 2:
      return { title: 'text-[13px]', subtitle: 'text-[8px]' };
    case 3:
      return { title: 'text-sm sm:text-[15px]', subtitle: 'text-[9px]' };
    case 4:
      return { title: 'text-base sm:text-[17px]', subtitle: 'text-[10px]' };
    case 5:
      return { title: 'text-lg sm:text-xl', subtitle: 'text-[11px]' };
    default:
      return { title: 'text-sm sm:text-[15px]', subtitle: 'text-[9px]' };
  }
}
