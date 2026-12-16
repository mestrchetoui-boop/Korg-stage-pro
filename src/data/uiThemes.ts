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
  theme: UiThemeId; // Locked to 'gold' (Royal Gold outer frame)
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
    swatchColor: 'bg-[#D4AF37]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#F5D061]',
    secondaryAccentText: 'text-[#FDE68A]',
    buttonIdle: 'hardware-keycap-gold rounded-[12px]',
    buttonActive: 'hardware-keycap-gold-active rounded-[12px] border-2 border-[#FEF08A]',
    buttonTextIdle: 'text-[#000000] font-bold',
    buttonTextActive: 'text-[#000000] font-extrabold',
    tabActive: 'hardware-keycap-gold-active text-[#000000] font-extrabold rounded-[12px] border border-[#FEF08A]',
    pillActive: 'hardware-keycap-gold-active text-[#000000] font-extrabold rounded-[12px] border border-[#FEF08A]',
    glowBox: 'border border-[#F5D061]/60',
  },
  cyan: {
    id: 'cyan',
    nameAr: 'سافاير سماوي (Crystal Cyan)',
    nameEn: 'Crystal Cyan',
    swatchColor: 'bg-[#0284C7]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#38BDF8]',
    secondaryAccentText: 'text-[#7DD3FC]',
    buttonIdle: 'pad-fill-cyan rounded-[12px]',
    buttonActive: 'pad-fill-cyan-active rounded-[12px] border-2 border-[#BAE6FD]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#0C4A6E] text-sky-200 rounded-[12px] font-bold border border-[#38BDF8]',
    pillActive: 'pad-fill-cyan-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#BAE6FD]',
    glowBox: 'border border-[#38BDF8]/60',
  },
  emerald: {
    id: 'emerald',
    nameAr: 'زمرد كريستال (Crystal Emerald)',
    nameEn: 'Crystal Emerald',
    swatchColor: 'bg-[#059669]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#34D399]',
    secondaryAccentText: 'text-[#6EE7B7]',
    buttonIdle: 'pad-fill-emerald rounded-[12px]',
    buttonActive: 'pad-fill-emerald-active rounded-[12px] border-2 border-[#A7F3D0]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#064E3B] text-emerald-200 rounded-[12px] font-bold border border-[#34D399]',
    pillActive: 'pad-fill-emerald-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#A7F3D0]',
    glowBox: 'border border-[#34D399]/60',
  },
  purple: {
    id: 'purple',
    nameAr: 'بنفسجي ملكي (Crystal Purple)',
    nameEn: 'Crystal Purple',
    swatchColor: 'bg-[#7E22CE]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#C084FC]',
    secondaryAccentText: 'text-[#E9D5FF]',
    buttonIdle: 'pad-fill-purple rounded-[12px]',
    buttonActive: 'pad-fill-purple-active rounded-[12px] border-2 border-[#E9D5FF]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#4C1D95] text-purple-200 rounded-[12px] font-bold border border-[#C084FC]',
    pillActive: 'pad-fill-purple-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#E9D5FF]',
    glowBox: 'border border-[#A855F7]/60',
  },
  red: {
    id: 'red',
    nameAr: 'ياقوت أحمر (Crystal Ruby)',
    nameEn: 'Crystal Ruby',
    swatchColor: 'bg-[#E11D48]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#FDA4AF]',
    secondaryAccentText: 'text-[#FECDD3]',
    buttonIdle: 'pad-fill-crimson rounded-[12px]',
    buttonActive: 'pad-fill-crimson-active rounded-[12px] border-2 border-[#FECDD3]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#881337] text-rose-200 rounded-[12px] font-bold border border-[#FB7185]',
    pillActive: 'pad-fill-crimson-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FECDD3]',
    glowBox: 'border border-[#F43F5E]/60',
  },
  orange: {
    id: 'orange',
    nameAr: 'عنبري ناري (Amber Crystal)',
    nameEn: 'Amber Crystal',
    swatchColor: 'bg-[#EA580C]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#FB923C]',
    secondaryAccentText: 'text-[#FDBA74]',
    buttonIdle: 'pad-fill-orange rounded-[12px]',
    buttonActive: 'pad-fill-orange-active rounded-[12px] border-2 border-[#FED7AA]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#7C2D12] text-orange-200 rounded-[12px] font-bold border border-[#FB923C]',
    pillActive: 'pad-fill-orange-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FED7AA]',
    glowBox: 'border border-[#F97316]/60',
  },
  pink: {
    id: 'pink',
    nameAr: 'ماجنتا كريستال (Crystal Pink)',
    nameEn: 'Crystal Magenta',
    swatchColor: 'bg-[#DB2777]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#F472B6]',
    secondaryAccentText: 'text-[#F9A8D4]',
    buttonIdle: 'pad-fill-magenta rounded-[12px]',
    buttonActive: 'pad-fill-magenta-active rounded-[12px] border-2 border-[#FBCFE8]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#831843] text-pink-200 rounded-[12px] font-bold border border-[#F472B6]',
    pillActive: 'pad-fill-magenta-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#FBCFE8]',
    glowBox: 'border border-[#EC4899]/60',
  },
  blue: {
    id: 'blue',
    nameAr: 'سافاير ملكي (Royal Sapphire)',
    nameEn: 'Royal Sapphire',
    swatchColor: 'bg-[#1D4ED8]',
    panelBorder: 'rounded-[14px]',
    headerBorder: '',
    accentText: 'text-[#60A5FA]',
    secondaryAccentText: 'text-[#93C5FD]',
    buttonIdle: 'pad-fill-amber rounded-[12px]',
    buttonActive: 'pad-fill-amber-active rounded-[12px] border-2 border-[#BFDBFE]',
    buttonTextIdle: 'text-[#FFFFFF] font-bold',
    buttonTextActive: 'text-[#FFFFFF] font-extrabold',
    tabActive: 'bg-[#1E3A8A] text-blue-200 rounded-[12px] font-bold border border-[#60A5FA]',
    pillActive: 'pad-fill-amber-active text-[#FFFFFF] font-extrabold rounded-[12px] border border-[#BFDBFE]',
    glowBox: 'border border-[#3B82F6]/60',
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
    // Lock outer frame & borders permanently to Royal Gold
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
