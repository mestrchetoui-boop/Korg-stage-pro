import type { KorgFolderName, KorgSetFileEntry, KorgTargetModelId, LoadedKorgSet } from './korgSetEngine';

/**
 * Strict Korg .SET Model Families:
 * - pa3x:        Pa3X / Pa3X Le / Pa600 / Pa900 (PERFORMANCE/*.PRF, STYLE/*.STY, SOUND/*.PCG)
 * - pa_classic:  Pa800 / Pa500                  (PERFORMANCE/*.PRF, STYLE/*.STY, SOUND/*.PCG — classic banks)
 * - pa4x_family: Pa4X / Pa1000 / Pa700          (KBDSET/*.KBD/.KST, STYLE/*.STY, SOUND/*.PCG)
 * - pa5x:        Pa5X                           (KBDSET/*.KST/.KBD, STYLE/*.STY, SOUND/*.PCG — Pa5X modern OS)
 */
export type KorgParserModelFamily = 'pa3x' | 'pa_classic' | 'pa4x_family' | 'pa5x';

export type KorgSetBankType = 'user' | 'favorite' | 'direct' | 'factory' | 'dk';

export type KorgSetItemCategory = 'sound' | 'performance' | 'kbdset' | 'style';

export interface KorgModelParserSpec {
  family: KorgParserModelFamily;
  modelId: KorgTargetModelId;
  labelAr: string;
  labelEn: string;
  perfFolderLabel: 'PERFORMANCE' | 'KBDSET';
  perfExtensions: readonly string[];
  styleExtensions: readonly string[];
  soundExtensions: readonly string[];
  slotsPerBank: number; // Strictly 32 (4 pages x 8)
  maxUserBanks: number;
  maxFavoriteBanks: number;
  maxDirectBanks: number;
  supportsKbdSet: boolean;
}

export interface KorgBankLocation {
  bankType: KorgSetBankType;
  bankIndex: number; // 1-based (e.g. USER01 -> 1, USER16 -> 16)
  bankLabel: string; // e.g. "USER 01", "FAVORITE 02", "USER DK 01"
  slotIndex: number; // Strictly 1..32
  pageNumber: number; // 1..4 (8 slots per page)
  posInPage: number; // 1..8
  itemCategory: KorgSetItemCategory;
}

export interface KorgModelMidiAddress {
  family: KorgParserModelFamily;
  modelId: KorgTargetModelId;
  itemCategory: KorgSetItemCategory;
  bankType: KorgSetBankType;
  bankIndex: number;
  slotIndex: number; // 1..32
  msb: number; // 0..127
  lsb: number; // 0..127
  pc: number; // 0..127 (strictly 0..31 for bank slots 1..32)
  formulaLabel: string;
}

export interface ParsedKorgBinarySlot {
  name: string;
  nameByteOffset: number;
  nameByteLength: number;
  slotIndex: number; // 1..32
  pageNumber: number; // 1..4
  posInPage: number; // 1..8
  slotKind: 'sound' | 'combi' | 'style';
  sourceChunkTag: string;
}

export const KORG_SLOTS_PER_BANK = 32;
export const KORG_SLOTS_PER_PAGE = 8;

const MODEL_PARSER_FAMILY_MAP: Record<KorgTargetModelId, KorgParserModelFamily> = {
  pa3x: 'pa3x',
  pa3x_le: 'pa3x',
  pa600: 'pa3x',
  pa900: 'pa3x',
  pa800: 'pa_classic',
  pa500: 'pa_classic',
  pa4x: 'pa4x_family',
  pa700: 'pa4x_family',
  pa1000: 'pa4x_family',
  pa5x: 'pa5x',
};

export function getKorgParserFamily(modelId: KorgTargetModelId): KorgParserModelFamily {
  return MODEL_PARSER_FAMILY_MAP[modelId] || 'pa3x';
}

export function getKorgModelParserSpec(modelId: KorgTargetModelId): KorgModelParserSpec {
  const family = getKorgParserFamily(modelId);
  if (family === 'pa5x') {
    return {
      family: 'pa5x',
      modelId,
      labelAr: 'Korg Pa5X (KBDSET · STYLE · SOUND)',
      labelEn: 'Korg Pa5X (KBDSET · STYLE · SOUND)',
      perfFolderLabel: 'KBDSET',
      perfExtensions: ['KST', 'KBD', 'CMB'],
      styleExtensions: ['STY'],
      soundExtensions: ['PCG', 'PRG', 'SND'],
      slotsPerBank: KORG_SLOTS_PER_BANK,
      maxUserBanks: 16,
      maxFavoriteBanks: 12,
      maxDirectBanks: 16,
      supportsKbdSet: true,
    };
  }
  if (family === 'pa4x_family') {
    const name =
      modelId === 'pa1000' ? 'Korg Pa1000' : modelId === 'pa700' ? 'Korg Pa700' : 'Korg Pa4X';
    return {
      family: 'pa4x_family',
      modelId,
      labelAr: `${name} (KBDSET · STYLE · SOUND)`,
      labelEn: `${name} (KBDSET · STYLE · SOUND)`,
      perfFolderLabel: 'KBDSET',
      perfExtensions: ['KBD', 'KST', 'PRF', 'CMB'],
      styleExtensions: ['STY'],
      soundExtensions: ['PCG', 'PRG'],
      slotsPerBank: KORG_SLOTS_PER_BANK,
      maxUserBanks: 16,
      maxFavoriteBanks: 12,
      maxDirectBanks: 16,
      supportsKbdSet: true,
    };
  }
  if (family === 'pa_classic') {
    const name = modelId === 'pa500' ? 'Korg Pa500' : 'Korg Pa800';
    return {
      family: 'pa_classic',
      modelId,
      labelAr: `${name} (PERFORMANCE · بنوك كلاسيكية)`,
      labelEn: `${name} (PERFORMANCE · Classic Banks)`,
      perfFolderLabel: 'PERFORMANCE',
      perfExtensions: ['PRF', 'CMB'],
      styleExtensions: ['STY'],
      soundExtensions: ['PCG', 'PRG'],
      slotsPerBank: KORG_SLOTS_PER_BANK,
      maxUserBanks: modelId === 'pa500' ? 8 : 10,
      maxFavoriteBanks: modelId === 'pa500' ? 4 : 8,
      maxDirectBanks: 0,
      supportsKbdSet: false,
    };
  }
  const name =
    modelId === 'pa3x_le'
      ? 'Korg Pa3X Le'
      : modelId === 'pa600'
      ? 'Korg Pa600'
      : modelId === 'pa900'
      ? 'Korg Pa900'
      : 'Korg Pa3X';
  return {
    family: 'pa3x',
    modelId,
    labelAr: `${name} (PERFORMANCE · STYLE · SOUND)`,
    labelEn: `${name} (PERFORMANCE · STYLE · SOUND)`,
    perfFolderLabel: 'PERFORMANCE',
    perfExtensions: ['PRF', 'CMB'],
    styleExtensions: ['STY'],
    soundExtensions: ['PCG', 'PRG'],
    slotsPerBank: KORG_SLOTS_PER_BANK,
    maxUserBanks: 16,
    maxFavoriteBanks: 10,
    maxDirectBanks: 0,
    supportsKbdSet: false,
  };
}

/**
 * Detects the true model family of an imported .SET archive or folder by inspecting
 * real directory names (KBDSET vs PERFORMANCE), extensions (.KBD/.KST vs .PRF),
 * and binary header tags (PA5X/OC51 vs PA4X/PA1000/PA700/OC41 vs PA3X/OC31).
 */
export function detectKorgSetModelFamily(
  paths: string[],
  setName: string,
  headerHints?: Array<string | null | undefined>
): { family: KorgParserModelFamily; detectedModelId: KorgTargetModelId; evidence: string } {
  let hasKbdSetDir = false;
  let hasPerformDir = false;
  let hasKbdExt = false;
  let hasKstExt = false;
  let hasPrfExt = false;
  let hasPa5xPath = /pa5x|pa\s*5x/i.test(setName);
  let hasPa4xPath = /pa4x|pa\s*4x/i.test(setName);
  let hasPa1000Path = /pa1000|pa\s*1000/i.test(setName);
  let hasPa700Path = /pa700|pa\s*700/i.test(setName);
  let hasPa3xLePath = /pa3x\s*le|pa3xle/i.test(setName);
  let hasPa3xPath = !hasPa3xLePath && /pa3x|pa\s*3x/i.test(setName);
  let hasPa900Path = /pa900|pa\s*900/i.test(setName);
  let hasPa600Path = /pa600|pa\s*600/i.test(setName);
  let hasPa800Path = /pa800|pa\s*800/i.test(setName);
  let hasPa500Path = /pa500|pa\s*500/i.test(setName);

  for (const raw of paths) {
    const upper = raw.replace(/\\/g, '/').toUpperCase();
    const parts = upper.split('/').filter(Boolean);
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (seg === 'KBDSET' || seg === 'KEYBOARDSET' || seg === 'KEYBSET' || seg === 'KBDSETS') {
        hasKbdSetDir = true;
      } else if (seg === 'PERFORMANCE' || seg === 'PERFORM' || seg === 'PERF') {
        hasPerformDir = true;
      }
    }
    const file = parts[parts.length - 1] || '';
    if (file.endsWith('.KBD')) hasKbdExt = true;
    else if (file.endsWith('.KST')) hasKstExt = true;
    else if (file.endsWith('.PRF')) hasPrfExt = true;

    if (upper.includes('PA5X')) hasPa5xPath = true;
    if (upper.includes('PA4X')) hasPa4xPath = true;
    if (upper.includes('PA1000')) hasPa1000Path = true;
    if (upper.includes('PA700')) hasPa700Path = true;
    if (/PA3X\s*LE/.test(upper)) hasPa3xLePath = true;
    else if (upper.includes('PA3X')) hasPa3xPath = true;
    if (upper.includes('PA900')) hasPa900Path = true;
    if (upper.includes('PA600')) hasPa600Path = true;
    if (upper.includes('PA800')) hasPa800Path = true;
    if (upper.includes('PA500')) hasPa500Path = true;
  }

  let hasPa5xHeader = false;
  let hasPa4xHeader = false;
  let hasPa1000Header = false;
  let hasPa700Header = false;
  let hasPa3xLeHeader = false;
  let hasPa3xHeader = false;
  let hasPa900Header = false;
  let hasPa600Header = false;
  let hasPa800Header = false;
  let hasPa500Header = false;
  if (headerHints) {
    for (const h of headerHints) {
      if (!h) continue;
      const u = h.toUpperCase();
      if (u.includes('PA5X')) hasPa5xHeader = true;
      else if (u.includes('PA1000')) hasPa1000Header = true;
      else if (u.includes('PA700')) hasPa700Header = true;
      else if (u.includes('PA4X')) hasPa4xHeader = true;
      else if (u.includes('PA900')) hasPa900Header = true;
      else if (u.includes('PA600')) hasPa600Header = true;
      else if (/PA3X\s*LE/.test(u)) hasPa3xLeHeader = true;
      else if (u.includes('PA3X')) hasPa3xHeader = true;
      else if (u.includes('PA800')) hasPa800Header = true;
      else if (u.includes('PA500')) hasPa500Header = true;
    }
  }

  if (hasPa5xHeader || hasPa5xPath || (hasKstExt && !hasPrfExt && hasKbdSetDir && !hasPa4xHeader && !hasPa1000Header && !hasPa700Header)) {
    return {
      family: 'pa5x',
      detectedModelId: 'pa5x',
      evidence: hasPa5xHeader ? 'header:PA5X' : hasPa5xPath ? 'path:PA5X' : 'dir:KBDSET+.KST',
    };
  }
  if (hasPa1000Header || hasPa1000Path) {
    return {
      family: 'pa4x_family',
      detectedModelId: 'pa1000',
      evidence: hasPa1000Header ? 'header:PA1000' : 'path:PA1000',
    };
  }
  if (hasPa700Header || hasPa700Path) {
    return {
      family: 'pa4x_family',
      detectedModelId: 'pa700',
      evidence: hasPa700Header ? 'header:PA700' : 'path:PA700',
    };
  }
  if (hasPa4xHeader || hasPa4xPath || hasKbdSetDir || hasKbdExt || hasKstExt) {
    return {
      family: 'pa4x_family',
      detectedModelId: 'pa4x',
      evidence: hasKbdSetDir
        ? 'dir:KBDSET'
        : hasKbdExt
        ? 'ext:.KBD'
        : hasKstExt
        ? 'ext:.KST'
        : hasPa4xHeader
        ? 'header:PA4X'
        : 'path:PA4X',
    };
  }
  if (hasPa900Header || hasPa900Path) {
    return {
      family: 'pa3x',
      detectedModelId: 'pa900',
      evidence: hasPa900Header ? 'header:PA900' : 'path:PA900',
    };
  }
  if (hasPa600Header || hasPa600Path) {
    return {
      family: 'pa3x',
      detectedModelId: 'pa600',
      evidence: hasPa600Header ? 'header:PA600' : 'path:PA600',
    };
  }
  if (hasPa800Header || hasPa800Path) {
    return {
      family: 'pa_classic',
      detectedModelId: 'pa800',
      evidence: hasPa800Header ? 'header:PA800' : 'path:PA800',
    };
  }
  if (hasPa500Header || hasPa500Path) {
    return {
      family: 'pa_classic',
      detectedModelId: 'pa500',
      evidence: hasPa500Header ? 'header:PA500' : 'path:PA500',
    };
  }
  if (hasPa3xLeHeader || hasPa3xLePath) {
    return {
      family: 'pa3x',
      detectedModelId: 'pa3x_le',
      evidence: hasPa3xLeHeader ? 'header:PA3XLE' : 'path:PA3XLE',
    };
  }
  if (hasPerformDir || hasPrfExt || hasPa3xHeader || hasPa3xPath) {
    return {
      family: 'pa3x',
      detectedModelId: 'pa3x',
      evidence: hasPerformDir
        ? 'dir:PERFORMANCE'
        : hasPrfExt
        ? 'ext:.PRF'
        : hasPa3xHeader
        ? 'header:PA3X'
        : 'path:PA3X',
    };
  }
  return {
    family: 'pa3x',
    detectedModelId: 'pa3x',
    evidence: 'default:pa3x',
  };
}

/**
 * Classifies a path strictly by Korg's real folder names across Pa3X, Pa4X/Pa1000/Pa700, and Pa5X.
 * Never drops `PERFORMANCE`, `KBDSET`, `KEYBOARDSET`, `KEYBSET`, or `.KBD` / `.KST` / `.PRF` / `.STY` / `.PCG`.
 */
export function classifyKorgPathForAllModels(
  segments: string[],
  fileName: string
): {
  folder: KorgFolderName | 'OTHER';
  normalizedRelPath: string;
  originalFolderTag: string;
} {
  const canonicalSet = new Set<string>([
    'STYLE',
    'SOUND',
    'PERFORM',
    'PAD',
    'MULTISMP',
    'PCM',
    'GLOBAL',
  ]);
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toUpperCase() : '';

  for (let i = 0; i < segments.length - 1; i++) {
    const segUpper = segments[i].toUpperCase();
    // Pa4X / Pa1000 / Pa700 / Pa5X Keyboard Set folders
    if (
      segUpper === 'KBDSET' ||
      segUpper === 'KBDSETS' ||
      segUpper === 'KEYBOARDSET' ||
      segUpper === 'KEYBSET'
    ) {
      const subSegments = segments.slice(i + 1);
      return {
        folder: 'PERFORM',
        normalizedRelPath: `KBDSET/${subSegments.join('/')}`,
        originalFolderTag: segUpper === 'KEYBOARDSET' || segUpper === 'KEYBSET' ? segUpper : 'KBDSET',
      };
    }
    // Pa3X Performance folder (real folder is PERFORMANCE or PERFORM)
    if (segUpper === 'PERFORMANCE' || segUpper === 'PERFORM' || segUpper === 'PERF') {
      const subSegments = segments.slice(i + 1);
      return {
        folder: 'PERFORM',
        normalizedRelPath: `PERFORM/${subSegments.join('/')}`,
        originalFolderTag: segUpper === 'PERFORMANCE' ? 'PERFORMANCE' : 'PERFORM',
      };
    }
    // Style folder (including Pa5X nested STYLE/USER01, STYLE/FAVORITE01, etc.)
    if (segUpper === 'STYLE' || segUpper === 'STYLES') {
      const subSegments = segments.slice(i + 1);
      return {
        folder: 'STYLE',
        normalizedRelPath: `STYLE/${subSegments.join('/')}`,
        originalFolderTag: 'STYLE',
      };
    }
    // Sound folder (including Pa5X nested SOUND/USER01, SOUND/USERDK01, etc.)
    if (segUpper === 'SOUND' || segUpper === 'SOUNDS') {
      const subSegments = segments.slice(i + 1);
      return {
        folder: 'SOUND',
        normalizedRelPath: `SOUND/${subSegments.join('/')}`,
        originalFolderTag: 'SOUND',
      };
    }
    if (canonicalSet.has(segUpper)) {
      const subSegments = segments.slice(i + 1);
      return {
        folder: segUpper as KorgFolderName,
        normalizedRelPath: `${segUpper}/${subSegments.join('/')}`,
        originalFolderTag: segUpper,
      };
    }
  }

  // Extension fallback when files are imported loosely without parent folders
  if (ext === 'STY') {
    return { folder: 'STYLE', normalizedRelPath: `STYLE/${fileName}`, originalFolderTag: 'STYLE' };
  }
  if (ext === 'PCG' || ext === 'PRG' || ext === 'SND') {
    return { folder: 'SOUND', normalizedRelPath: `SOUND/${fileName}`, originalFolderTag: 'SOUND' };
  }
  if (ext === 'KBD' || ext === 'KST') {
    return { folder: 'PERFORM', normalizedRelPath: `KBDSET/${fileName}`, originalFolderTag: 'KBDSET' };
  }
  if (ext === 'PRF' || ext === 'CMB') {
    return { folder: 'PERFORM', normalizedRelPath: `PERFORM/${fileName}`, originalFolderTag: 'PERFORM' };
  }
  if (ext === 'PAD') {
    return { folder: 'PAD', normalizedRelPath: `PAD/${fileName}`, originalFolderTag: 'PAD' };
  }
  if (ext === 'KMP' || ext === 'KSF') {
    return { folder: 'MULTISMP', normalizedRelPath: `MULTISMP/${fileName}`, originalFolderTag: 'MULTISMP' };
  }
  if (ext === 'PCM') {
    return { folder: 'PCM', normalizedRelPath: `PCM/${fileName}`, originalFolderTag: 'PCM' };
  }
  if (ext === 'GBL') {
    return { folder: 'GLOBAL', normalizedRelPath: `GLOBAL/${fileName}`, originalFolderTag: 'GLOBAL' };
  }

  return {
    folder: 'OTHER',
    normalizedRelPath: segments.join('/'),
    originalFolderTag: 'OTHER',
  };
}

/**
 * Extracts exact Bank Type (user / favorite / direct / factory / dk) and 1-based Bank Index
 * from real Korg filenames and nested paths (e.g., USER01.PRF, FAVORITE03.KBD, USER_DK02.PCG,
 * STYLE/FAVORITE/FAV01.STY, KBDSET/USER05.KST).
 */
export function parseBankLocationFromPath(
  entry: Pick<KorgSetFileEntry, 'fileName' | 'relativePath' | 'originalPath' | 'folder' | 'ext'>,
  modelId: KorgTargetModelId,
  slotIndex1Based: number = 1
): KorgBankLocation {
  const spec = getKorgModelParserSpec(modelId);
  const fullPathUpper = (entry.originalPath || entry.relativePath || entry.fileName)
    .replace(/\\/g, '/')
    .toUpperCase();
  const fileUpper = entry.fileName.toUpperCase();
  const combined = `${fullPathUpper} ${fileUpper}`;

  let itemCategory: KorgSetItemCategory = 'sound';
  if (entry.folder === 'STYLE' || entry.ext === 'STY') {
    itemCategory = 'style';
  } else if (
    entry.ext === 'KBD' ||
    entry.ext === 'KST' ||
    /\/(KBDSET|KBDSETS|KEYBOARDSET|KEYBSET)\//.test(`/${fullPathUpper}`)
  ) {
    itemCategory = 'kbdset';
  } else if (
    entry.folder === 'PERFORM' ||
    entry.ext === 'PRF' ||
    entry.ext === 'CMB' ||
    /\/(PERFORMANCE|PERFORM|PERF)\//.test(`/${fullPathUpper}`)
  ) {
    itemCategory = spec.supportsKbdSet ? 'kbdset' : 'performance';
  }

  let bankType: KorgSetBankType = 'user';
  let bankIndex = 1;

  // Detect Bank Type strictly from path/filename tokens
  const favMatch = combined.match(/(?:FAVORITE|FAVOURITE|FAV)[\s_\-]*0*(\d+)?/);
  const dirMatch = combined.match(/(?:DIRECT|DIR)[\s_\-]*0*(\d+)?/);
  const dkMatch = combined.match(/(?:USER[\s_\-]*DK|USERDK|DRUM[\s_\-]*KIT|DRUM|\bDK)[\s_\-]*0*(\d+)?/);
  const facMatch = combined.match(/(?:FACTORY|FAC|PRESET|INT)[\s_\-]*0*(\d+)?/);
  const userMatch = combined.match(/(?:USER|USR)[\s_\-]*0*(\d+)/);
  const genericNumMatch = fileUpper.match(/(\d+)/);

  if (itemCategory === 'sound' && dkMatch) {
    bankType = 'dk';
    const rawNum = dkMatch[1] ? parseInt(dkMatch[1], 10) : genericNumMatch ? parseInt(genericNumMatch[1], 10) : 1;
    bankIndex = Math.max(1, Math.min(8, rawNum || 1));
  } else if (favMatch) {
    bankType = 'favorite';
    const rawNum = favMatch[1] ? parseInt(favMatch[1], 10) : genericNumMatch ? parseInt(genericNumMatch[1], 10) : 1;
    bankIndex = Math.max(1, Math.min(Math.max(1, spec.maxFavoriteBanks), rawNum || 1));
  } else if (dirMatch && spec.maxDirectBanks > 0) {
    bankType = 'direct';
    const rawNum = dirMatch[1] ? parseInt(dirMatch[1], 10) : genericNumMatch ? parseInt(genericNumMatch[1], 10) : 1;
    bankIndex = Math.max(1, Math.min(spec.maxDirectBanks, rawNum || 1));
  } else if (facMatch) {
    bankType = 'factory';
    const rawNum = facMatch[1] ? parseInt(facMatch[1], 10) : genericNumMatch ? parseInt(genericNumMatch[1], 10) : 1;
    bankIndex = Math.max(1, Math.min(64, rawNum || 1));
  } else if (userMatch) {
    bankType = 'user';
    const rawNum = parseInt(userMatch[1], 10);
    bankIndex = Math.max(1, Math.min(spec.maxUserBanks, rawNum || 1));
  } else if (genericNumMatch) {
    bankType = 'user';
    const rawNum = parseInt(genericNumMatch[1], 10);
    bankIndex = Math.max(1, Math.min(spec.maxUserBanks, rawNum || 1));
  }

  const paddedBank = String(bankIndex).padStart(2, '0');
  let bankLabel: string;
  if (itemCategory === 'style') {
    bankLabel =
      bankType === 'favorite'
        ? `STYLE FAV ${paddedBank}`
        : bankType === 'direct'
        ? `STYLE DIRECT ${paddedBank}`
        : bankType === 'factory'
        ? `STYLE FAC ${paddedBank}`
        : `STYLE USER ${paddedBank}`;
  } else if (itemCategory === 'kbdset') {
    bankLabel =
      bankType === 'favorite'
        ? `KBDSET FAV ${paddedBank}`
        : bankType === 'direct'
        ? `KBDSET DIRECT ${paddedBank}`
        : bankType === 'factory'
        ? `KBDSET FAC ${paddedBank}`
        : `KBDSET USER ${paddedBank}`;
  } else if (itemCategory === 'performance') {
    bankLabel =
      bankType === 'favorite'
        ? `PERF FAV ${paddedBank}`
        : bankType === 'factory'
        ? `PERF FAC ${paddedBank}`
        : `PERF USER ${paddedBank}`;
  } else {
    bankLabel =
      bankType === 'dk'
        ? `USER DK ${paddedBank}`
        : bankType === 'favorite'
        ? `SOUND FAV ${paddedBank}`
        : bankType === 'factory'
        ? `SOUND FAC ${paddedBank}`
        : `SOUND USER ${paddedBank}`;
  }

  const clampedSlot = Math.max(1, Math.min(KORG_SLOTS_PER_BANK, Math.round(slotIndex1Based) || 1));
  const pageNumber = Math.floor((clampedSlot - 1) / KORG_SLOTS_PER_PAGE) + 1;
  const posInPage = ((clampedSlot - 1) % KORG_SLOTS_PER_PAGE) + 1;

  return {
    bankType,
    bankIndex,
    bankLabel,
    slotIndex: clampedSlot,
    pageNumber,
    posInPage,
    itemCategory,
  };
}

function clamp7Bit(val: number): number {
  return Math.max(0, Math.min(127, Math.round(val)));
}

/**
 * Isolated Model Table 1: Korg Pa3X (also covers Pa600 / Pa900 legacy PERFORMANCE architecture).
 * Zero cross-talk with Pa4X/1000/700 or Pa5X tables.
 */
function calculatePa3xMidiAddress(
  modelId: KorgTargetModelId,
  itemCategory: KorgSetItemCategory,
  bankType: KorgSetBankType,
  bankIndex: number,
  slotIndex: number
): KorgModelMidiAddress {
  const b0 = Math.max(0, bankIndex - 1);
  const pc = clamp7Bit(Math.max(0, Math.min(KORG_SLOTS_PER_BANK - 1, slotIndex - 1)));
  const modelTag =
    modelId === 'pa3x_le'
      ? 'Pa3X Le'
      : modelId === 'pa900'
      ? 'Pa900'
      : modelId === 'pa600'
      ? 'Pa600'
      : 'Pa3X';

  if (itemCategory === 'style') {
    const msb = 0;
    const lsb =
      bankType === 'factory'
        ? clamp7Bit(b0)
        : bankType === 'favorite'
        ? clamp7Bit(32 + b0)
        : clamp7Bit(64 + b0); // User 01..16 -> 64..79
    return {
      family: 'pa3x',
      modelId,
      itemCategory,
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} STY · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  if (itemCategory === 'performance' || itemCategory === 'kbdset') {
    // Pa3X/Pa3X Le/Pa900/Pa600 Performance Bank Select: MSB = 1 isolates from Style MSB = 0
    const msb = 1;
    const lsb =
      bankType === 'favorite'
        ? clamp7Bit(16 + b0) // Fav 01..10 -> 16..25
        : bankType === 'factory'
        ? clamp7Bit(32 + b0)
        : clamp7Bit(b0); // User 01..16 -> 0..15
    return {
      family: 'pa3x',
      modelId,
      itemCategory: 'performance',
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} PRF · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  // Sound / Program / DrumKit
  if (bankType === 'dk') {
    return {
      family: 'pa3x',
      modelId,
      itemCategory: 'sound',
      bankType,
      bankIndex,
      slotIndex,
      msb: 120,
      lsb: clamp7Bit(64 + b0),
      pc,
      formulaLabel: `${modelTag} DK · MSB 120 / LSB ${clamp7Bit(64 + b0)} / PC ${pc}`,
    };
  }
  const msb = 121;
  const lsb =
    bankType === 'factory'
      ? clamp7Bit(b0)
      : bankType === 'favorite'
      ? clamp7Bit(96 + b0)
      : clamp7Bit(64 + b0); // User 01..16 -> 64..79
  return {
    family: 'pa3x',
    modelId,
    itemCategory: 'sound',
    bankType,
    bankIndex,
    slotIndex,
    msb,
    lsb,
    pc,
    formulaLabel: `${modelTag} SND · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
  };
}

/**
 * Isolated Model Table 1B: Korg Pa800 / Pa500 (classic PERFORMANCE & bank table).
 */
function calculatePaClassicMidiAddress(
  modelId: KorgTargetModelId,
  itemCategory: KorgSetItemCategory,
  bankType: KorgSetBankType,
  bankIndex: number,
  slotIndex: number
): KorgModelMidiAddress {
  const b0 = Math.max(0, bankIndex - 1);
  const pc = clamp7Bit(Math.max(0, Math.min(KORG_SLOTS_PER_BANK - 1, slotIndex - 1)));
  const modelTag = modelId === 'pa500' ? 'Pa500' : 'Pa800';

  if (itemCategory === 'style') {
    const msb = 0;
    const lsb =
      bankType === 'factory'
        ? clamp7Bit(b0)
        : bankType === 'favorite'
        ? clamp7Bit(32 + b0) // Fav 01..08 -> 32..39
        : clamp7Bit(64 + b0); // User 01..10 -> 64..73
    return {
      family: 'pa_classic',
      modelId,
      itemCategory,
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} STY · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  if (itemCategory === 'performance' || itemCategory === 'kbdset') {
    const msb = 1;
    const lsb =
      bankType === 'favorite'
        ? clamp7Bit(16 + b0) // Classic Favorite banks
        : bankType === 'factory'
        ? clamp7Bit(32 + b0)
        : clamp7Bit(b0); // User banks 0..9
    return {
      family: 'pa_classic',
      modelId,
      itemCategory: 'performance',
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} PRF · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  if (bankType === 'dk') {
    const lsb = clamp7Bit(64 + b0);
    return {
      family: 'pa_classic',
      modelId,
      itemCategory: 'sound',
      bankType,
      bankIndex,
      slotIndex,
      msb: 120,
      lsb,
      pc,
      formulaLabel: `${modelTag} DK · MSB 120 / LSB ${lsb} / PC ${pc}`,
    };
  }

  const msb = 121;
  const lsb =
    bankType === 'factory'
      ? clamp7Bit(b0)
      : bankType === 'favorite'
      ? clamp7Bit(80 + b0)
      : clamp7Bit(64 + b0); // User 01..08 -> 64..71
  return {
    family: 'pa_classic',
    modelId,
    itemCategory: 'sound',
    bankType,
    bankIndex,
    slotIndex,
    msb,
    lsb,
    pc,
    formulaLabel: `${modelTag} SND · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
  };
}

/**
 * Isolated Model Table 2: Korg Pa4X / Pa1000 / Pa700 (KBDSET architecture).
 * Strictly separated from Pa3X and Pa5X tables.
 */
function calculatePa4xFamilyMidiAddress(
  modelId: KorgTargetModelId,
  itemCategory: KorgSetItemCategory,
  bankType: KorgSetBankType,
  bankIndex: number,
  slotIndex: number
): KorgModelMidiAddress {
  const b0 = Math.max(0, bankIndex - 1);
  const pc = clamp7Bit(Math.max(0, Math.min(KORG_SLOTS_PER_BANK - 1, slotIndex - 1)));
  const modelTag = modelId === 'pa1000' ? 'Pa1000' : modelId === 'pa700' ? 'Pa700' : 'Pa4X';
  const factoryLsbOffset = modelId === 'pa1000' || modelId === 'pa700' ? 1 : 0;

  if (itemCategory === 'style') {
    const msb = 0;
    const lsb =
      bankType === 'factory'
        ? clamp7Bit(b0)
        : bankType === 'favorite'
        ? clamp7Bit(16 + b0) // Fav 01..12 -> 16..27
        : bankType === 'direct'
        ? clamp7Bit(48 + b0) // Direct 01..16 -> 48..63
        : clamp7Bit(32 + b0); // User 01..16 -> 32..47
    return {
      family: 'pa4x_family',
      modelId,
      itemCategory,
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} STY · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  if (itemCategory === 'kbdset' || itemCategory === 'performance') {
    // Pa4X/Pa1000/Pa700 Keyboard Set Select: MSB = 1 (never collides with Style MSB = 0)
    const msb = 1;
    const lsb =
      bankType === 'favorite'
        ? clamp7Bit(32 + b0) // Fav 01..12 -> 32..43
        : bankType === 'direct'
        ? clamp7Bit(48 + b0) // Direct 01..16 -> 48..63
        : bankType === 'factory'
        ? clamp7Bit(64 + b0)
        : clamp7Bit(b0); // User 01..16 -> 0..15
    return {
      family: 'pa4x_family',
      modelId,
      itemCategory: 'kbdset',
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `${modelTag} KBDSET · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  // Pa4X/Pa1000/Pa700 Sound / Program / DrumKit
  if (bankType === 'dk') {
    const lsb = clamp7Bit(64 + b0);
    return {
      family: 'pa4x_family',
      modelId,
      itemCategory: 'sound',
      bankType,
      bankIndex,
      slotIndex,
      msb: 120,
      lsb,
      pc,
      formulaLabel: `${modelTag} DK · MSB 120 / LSB ${lsb} / PC ${pc}`,
    };
  }
  const msb = 121;
  const lsb =
    bankType === 'factory'
      ? clamp7Bit(b0 + factoryLsbOffset)
      : bankType === 'favorite'
      ? clamp7Bit(80 + b0)
      : clamp7Bit(64 + b0); // User 01..16 -> 64..79
  return {
    family: 'pa4x_family',
    modelId,
    itemCategory: 'sound',
    bankType,
    bankIndex,
    slotIndex,
    msb,
    lsb,
    pc,
    formulaLabel: `${modelTag} SND · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
  };
}

/**
 * Isolated Model Table 3: Korg Pa5X (new Pa5X bank layout for KBDSET, STYLE, SOUND).
 * Strictly separated from Pa3X and Pa4X/Pa1000/Pa700 tables.
 */
function calculatePa5xMidiAddress(
  modelId: KorgTargetModelId,
  itemCategory: KorgSetItemCategory,
  bankType: KorgSetBankType,
  bankIndex: number,
  slotIndex: number
): KorgModelMidiAddress {
  const b0 = Math.max(0, bankIndex - 1);
  const pc = clamp7Bit(Math.max(0, Math.min(KORG_SLOTS_PER_BANK - 1, slotIndex - 1)));

  if (itemCategory === 'style') {
    const msb = 0;
    const lsb =
      bankType === 'factory'
        ? clamp7Bit(b0) // Factory 0..19
        : bankType === 'favorite'
        ? clamp7Bit(20 + b0) // Fav 01..12 -> 20..31
        : bankType === 'direct'
        ? clamp7Bit(112 + b0) // Direct 01..16 -> 112..127
        : clamp7Bit(96 + b0); // User 01..16 -> 96..111
    return {
      family: 'pa5x',
      modelId,
      itemCategory,
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `Pa5X STY · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  if (itemCategory === 'kbdset' || itemCategory === 'performance') {
    // Pa5X Keyboard Set Select: MSB = 1 with Pa5X User (96..111), Fav (64..75), Direct (112..127)
    const msb = 1;
    const lsb =
      bankType === 'favorite'
        ? clamp7Bit(64 + b0) // Fav 01..12 -> 64..75
        : bankType === 'direct'
        ? clamp7Bit(112 + b0) // Direct 01..16 -> 112..127
        : bankType === 'factory'
        ? clamp7Bit(b0)
        : clamp7Bit(96 + b0); // User 01..16 -> 96..111
    return {
      family: 'pa5x',
      modelId,
      itemCategory: 'kbdset',
      bankType,
      bankIndex,
      slotIndex,
      msb,
      lsb,
      pc,
      formulaLabel: `Pa5X KBDSET · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  // Pa5X Sound / Program / DrumKit
  if (bankType === 'dk') {
    const lsb = clamp7Bit(96 + b0); // User DK 01..08 -> 96..103
    return {
      family: 'pa5x',
      modelId,
      itemCategory: 'sound',
      bankType,
      bankIndex,
      slotIndex,
      msb: 120,
      lsb,
      pc,
      formulaLabel: `Pa5X DK · MSB 120 / LSB ${lsb} / PC ${pc}`,
    };
  }
  const msb = 121;
  const lsb =
    bankType === 'factory'
      ? clamp7Bit(1 + b0) // Factory starts at LSB 1 on Pa5X
      : bankType === 'favorite'
      ? clamp7Bit(80 + b0)
      : clamp7Bit(96 + b0); // User 01..16 -> 96..111
  return {
    family: 'pa5x',
    modelId,
    itemCategory: 'sound',
    bankType,
    bankIndex,
    slotIndex,
    msb,
    lsb,
    pc,
    formulaLabel: `Pa5X SND · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
  };
}

/**
 * Single authoritative dispatcher that routes MSB/LSB/PC calculation strictly
 * to the selected model's isolated table (Pa3X vs Pa4X/1000/700 vs Pa5X).
 */
export function calculateKorgModelMidiAddress(
  modelId: KorgTargetModelId,
  itemCategory: KorgSetItemCategory,
  bankType: KorgSetBankType,
  bankIndex: number,
  slotIndex: number
): KorgModelMidiAddress {
  const family = getKorgParserFamily(modelId);
  if (family === 'pa5x') {
    return calculatePa5xMidiAddress(modelId, itemCategory, bankType, bankIndex, slotIndex);
  }
  if (family === 'pa4x_family') {
    return calculatePa4xFamilyMidiAddress(modelId, itemCategory, bankType, bankIndex, slotIndex);
  }
  if (family === 'pa_classic') {
    return calculatePaClassicMidiAddress(modelId, itemCategory, bankType, bankIndex, slotIndex);
  }
  return calculatePa3xMidiAddress(modelId, itemCategory, bankType, bankIndex, slotIndex);
}

// =========================================================================
// STRICT BINARY NAME CLEANING & CHUNK HEADER PARSING
// =========================================================================

const STRICT_BINARY_NOISE_TOKENS = new Set([
  'KORF', 'KORG', 'PCG1', 'PCG2', 'PRF1', 'PRF2', 'KBD1', 'KBD2', 'KBS1', 'KST1', 'KST2',
  'KMP1', 'KSF1', 'PCM1', 'STY1', 'STY2', 'PAD1', 'PAD2', 'MSP1', 'SMP1', 'SMD1', 'RLP1',
  'ISM1', 'KSC1', 'SNG1', 'SQT1', 'TRK1', 'PRG1', 'PRG2', 'PBK1', 'MBK1', 'CMB1', 'CBK1',
  'DKT1', 'DBK1', 'WSQ1', 'WBK1', 'GLB1', 'SLS1', 'OC31', 'OC32', 'OC41', 'OC42', 'OC51',
  'KCP1', 'KSC', 'STYS', 'SBK1', 'SBK2', 'KSB1', 'KBK1', 'KBK2', 'PBK2', 'HDR1', 'NAME',
  'PA3X', 'PA4X', 'PA5X', 'PA600', 'PA700', 'PA900', 'PA1000', 'PA800', 'PA500', 'PA300',
  'KRONOS', 'NAUTILUS', 'OASYS', 'USER', 'USER01', 'USER02', 'USER03', 'USER04', 'USER05',
  'USER06', 'USER07', 'USER08', 'USER09', 'USER10', 'USER11', 'USER12', 'USER13', 'USER14',
  'USER15', 'USER16', 'USERDK', 'FAVORITE', 'FAV', 'DIRECT', 'EMPTY', 'NONE', 'INIT',
  'DEFAULT', 'SOUND', 'STYLE', 'PERFORM', 'PERFORMANCE', 'KBDSET', 'KEYBOARDSET', 'KEYBSET',
  'MULTISMP', 'SAMPLES', 'GLOBAL', 'SONGBOOK', 'DATA', 'HEADER', 'VERSION', 'ZLIB', 'COMP',
  'ENCR', 'KCRYPT', 'MONO', 'STEREO', 'LEFT', 'RIGHT', 'ROOT', 'BANK', 'MAIN', 'FILL',
  'INTRO', 'ENDING', 'VAR1', 'VAR2', 'VAR3', 'VAR4', 'CHORD', 'BASS', 'ACMP', 'UPPER',
  'LOWER', 'BREAK', 'COUNT', 'INIT PROGRAM', 'INIT COMBI', 'INIT DRUM KIT', 'NO ASSIGN',
  'NEW_SAMPLE', 'EMPTY SLOT', 'UNDEFINED', 'UNKNOWN', 'RESERVED', 'TEST',
]);

/**
 * Strips null bytes (\0), control bytes, replacement characters, and collapses spaces.
 */
export function cleanExtractedKorgName(raw: string): string {
  return raw
    .replace(/\u0000+/g, '')
    .replace(/[\u0001-\u001F\u007F\uFFFD]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidCleanKorgName(raw: string, allow3Chars: boolean = false): boolean {
  const cleaned = cleanExtractedKorgName(raw);
  const minLen = allow3Chars ? 3 : 4;
  if (cleaned.length < minLen || cleaned.length > 26) return false;
  if (!/^[\p{L}\p{N}]/u.test(cleaned)) return false;

  const letters = cleaned.match(/\p{L}/gu);
  if (!letters || letters.length < 2) return false;

  // Reject random binary punctuation runs
  const illegalChars = cleaned.replace(/[\p{L}\p{N}\s_\-.+&()/#'!]/gu, '');
  if (illegalChars.length > 0) return false;

  const upper = cleaned.toLocaleUpperCase('en');
  if (STRICT_BINARY_NOISE_TOKENS.has(upper)) return false;
  if (/\.(KMP|PCM|KSF|WAV|PCG|PRF|KBD|KST|STY|PAD|KSC|SNG|AIF|AIFF|SET|BIN)$/i.test(upper)) {
    return false;
  }
  if (/^(.)\1{2,}$/.test(upper)) return false;
  if (/^(?:USER|FAV|FAVORITE|DIRECT|DIR|PERF|KBDSET|STYLE|SOUND|BANK)[\s_\-]*\d{0,2}$/i.test(upper)) {
    return false;
  }
  if (/^(?:KORG|KORF|PCG\d|PRF\d|KBD\d|KBS\d|KST\d|STY\d|KMP\d|PCM\d|MSP\d|SMP\d|PRG\d|CMB\d|PBK\d|CBK\d|DKT\d|KSC\d|SNG\d|PA\d+|OC\d+)$/i.test(upper)) {
    return false;
  }
  if (letters.length / cleaned.length < 0.35) return false;

  return true;
}

function readCleanAsciiOrUtf8(
  bytes: Uint8Array,
  offset: number,
  maxLen: number,
  decoder: TextDecoder | null
): { text: string; byteLength: number } {
  let end = offset;
  const maxEnd = Math.min(bytes.length, offset + maxLen);
  while (end < maxEnd) {
    const b = bytes[end];
    if (b === 0x00 || b < 0x20 || b === 0x7f) break;
    end++;
  }
  if (end <= offset) return { text: '', byteLength: 0 };
  const slice = bytes.subarray(offset, end);
  const raw = decoder
    ? decoder.decode(slice)
    : Array.from(slice)
        .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ''))
        .join('');
  return { text: cleanExtractedKorgName(raw), byteLength: end - offset };
}

function readCleanUtf16Le(
  bytes: Uint8Array,
  offset: number,
  maxChars: number
): { text: string; byteLength: number } {
  let k = offset;
  let text = '';
  const limit = Math.min(bytes.length, offset + maxChars * 2);
  while (k + 1 < limit) {
    const lo = bytes[k];
    const hi = bytes[k + 1];
    if (lo === 0x00 && hi === 0x00) break;
    if (hi === 0x00 && lo >= 0x20 && lo <= 0x7e) {
      text += String.fromCharCode(lo);
      k += 2;
      continue;
    }
    // Allow Arabic / Latin-1 / Extended UTF-16LE characters
    const code = lo | (hi << 8);
    if ((code >= 0x00c0 && code <= 0x024f) || (code >= 0x0600 && code <= 0x06ff)) {
      text += String.fromCharCode(code);
      k += 2;
      continue;
    }
    break;
  }
  return { text: cleanExtractedKorgName(text), byteLength: k - offset };
}

/**
 * Model-aware chunk tag sets used to accurately extract real item names
 * from Korg binary headers (PRF1, KBD1, KBS1, KST1, STY1, SBK1, PRG1, PBK1, CMB1, etc.).
 */
function getChunkTagsForModel(
  family: KorgParserModelFamily,
  folder: KorgFolderName | 'OTHER',
  ext: string
): Set<string> {
  if (folder === 'STYLE' || ext === 'STY') {
    return new Set(
      family === 'pa5x'
        ? ['STY1', 'STY2', 'SBK1', 'SBK2', 'NAME', 'KORF']
        : family === 'pa4x_family'
        ? ['STY1', 'STY2', 'SBK1', 'KORF']
        : ['STY1', 'KORF']
    );
  }
  if (folder === 'PERFORM' || ext === 'PRF' || ext === 'KBD' || ext === 'KST' || ext === 'CMB') {
    return new Set(
      family === 'pa5x'
        ? ['KST1', 'KST2', 'KBS1', 'KBD1', 'KBD2', 'KBK1', 'KBK2', 'PRF1', 'CMB1', 'CBK1']
        : family === 'pa4x_family'
        ? ['KBD1', 'KBD2', 'KBS1', 'KST1', 'KBK1', 'PRF1', 'CMB1', 'CBK1']
        : ['PRF1', 'PRF2', 'CMB1', 'CBK1']
    );
  }
  return new Set([
    'PRG1',
    'PRG2',
    'PBK1',
    'PBK2',
    'MBK1',
    'DKT1',
    'DBK1',
    'WSQ1',
    'MSP1',
    'SMP1',
    'CMB1',
    'CBK1',
  ]);
}

function getPreferredNameOffsetsAfterTag(tag: string, family: KorgParserModelFamily): number[] {
  if (tag === 'MSP1' || tag === 'SMP1') return [8];
  if (tag === 'KST1' || tag === 'KST2' || tag === 'KBS1' || tag === 'KBD1' || tag === 'KBD2') {
    return family === 'pa5x' ? [12, 16, 8, 20, 24] : [8, 12, 16, 20, 24];
  }
  if (tag === 'STY1' || tag === 'STY2' || tag === 'SBK1' || tag === 'SBK2') {
    return family === 'pa5x' ? [12, 16, 8, 24, 32] : [8, 12, 16, 24];
  }
  if (tag === 'PRF1' || tag === 'PRF2') {
    return [8, 12, 16, 20];
  }
  if (tag === 'KORF') {
    return [16, 20, 24, 32];
  }
  return [8, 12, 16, 24];
}

/**
 * Strictly extracts clean, deduplicated item names with exact 1..32 slot positions
 * from a Korg binary file according to the target/detected model family.
 */
export function extractStrictSlotsFromKorgBinary(
  entry: KorgSetFileEntry,
  modelFamily: KorgParserModelFamily
): ParsedKorgBinarySlot[] {
  const bytes = entry.bytes;
  if (!bytes || bytes.length < 12) return [];

  const isStyle = entry.folder === 'STYLE' || entry.ext === 'STY';
  const isCombiOrPerf =
    entry.folder === 'PERFORM' ||
    entry.ext === 'PRF' ||
    entry.ext === 'KBD' ||
    entry.ext === 'KST' ||
    entry.ext === 'CMB' ||
    entry.ext === 'KSC' ||
    entry.ext === 'SNG';
  const defaultKind: 'sound' | 'combi' | 'style' = isStyle
    ? 'style'
    : isCombiOrPerf
    ? 'combi'
    : 'sound';

  const targetTags = getChunkTagsForModel(modelFamily, entry.folder, entry.ext);
  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;
  const scanLimit = Math.min(bytes.length, 4 * 1024 * 1024);

  interface Candidate {
    name: string;
    nameByteOffset: number;
    nameByteLength: number;
    slotKind: 'sound' | 'combi' | 'style';
    sourceChunkTag: string;
    priority: number; // lower = higher confidence
  }

  const candidates: Candidate[] = [];

  // Pass 0: Structured Korg chunk header offsets (highest confidence)
  for (let i = 0; i + 12 <= scanLimit; i++) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const b3 = bytes[i + 3];
    // Fast ASCII filter: Korg 4CC tags are uppercase letters + digit/letter
    if (b0 < 0x41 || b0 > 0x5a || b1 < 0x41 || b1 > 0x5a || b2 < 0x41 || b2 > 0x5a) continue;
    if (!((b3 >= 0x31 && b3 <= 0x39) || (b3 >= 0x41 && b3 <= 0x5a))) continue;

    const tag = String.fromCharCode(b0, b1, b2, b3);
    if (!targetTags.has(tag)) continue;

    const offsets = getPreferredNameOffsetsAfterTag(tag, modelFamily);
    const kind: 'sound' | 'combi' | 'style' =
      isStyle || tag.startsWith('STY') || tag.startsWith('SBK')
        ? 'style'
        : tag === 'CMB1' || tag === 'CBK1' || tag.startsWith('PRF') || tag.startsWith('KBD') || tag.startsWith('KBS') || tag.startsWith('KST') || tag.startsWith('KBK')
        ? 'combi'
        : defaultKind;

    for (const rel of offsets) {
      const pos = i + rel;
      if (pos + 4 >= scanLimit) continue;
      // Try UTF-8 / ASCII first
      const asciiHit = readCleanAsciiOrUtf8(bytes, pos, 26, decoder);
      if (asciiHit.byteLength >= 3 && isValidCleanKorgName(asciiHit.text, tag === 'MSP1' || tag === 'SMP1')) {
        candidates.push({
          name: asciiHit.text,
          nameByteOffset: pos,
          nameByteLength: asciiHit.byteLength,
          slotKind: kind,
          sourceChunkTag: tag,
          priority: 1,
        });
        break;
      }
      // Try UTF-16LE for Pa4X/Pa1000/Pa700/Pa5X
      if (modelFamily !== 'pa3x' && pos + 8 < scanLimit && bytes[pos + 1] === 0x00) {
        const u16Hit = readCleanUtf16Le(bytes, pos, 24);
        if (u16Hit.byteLength >= 6 && isValidCleanKorgName(u16Hit.text, false)) {
          candidates.push({
            name: u16Hit.text,
            nameByteOffset: pos,
            nameByteLength: u16Hit.byteLength,
            slotKind: kind,
            sourceChunkTag: `${tag}:U16`,
            priority: 1,
          });
          break;
        }
      }
    }
  }

  // Pass 1: Null-terminated ASCII / UTF-8 slot strings on clean boundaries
  const startOffset = Math.min(bytes.length, 20);
  let i = startOffset;
  while (i < scanLimit) {
    const b = bytes[i];
    const isAsciiStart = b >= 0x20 && b <= 0x7e;
    const isUtf8Lead = b >= 0xc2 && b <= 0xf4;
    if (isAsciiStart || isUtf8Lead) {
      const prevByte = i > 0 ? bytes[i - 1] : 0;
      const cleanStart = prevByte === 0x00 || prevByte < 0x20 || prevByte > 0x7e;
      if (cleanStart) {
        let j = i;
        while (
          j < scanLimit &&
          j - i < 32 &&
          ((bytes[j] >= 0x20 && bytes[j] <= 0x7e) || (bytes[j] >= 0x80 && bytes[j] <= 0xf4))
        ) {
          j++;
        }
        const nextByte = j < scanLimit ? bytes[j] : 0x00;
        const cleanEnd = nextByte === 0x00 || nextByte < 0x20;
        if (cleanEnd && j - i >= 4) {
          const slice = bytes.subarray(i, j);
          const rawStr = decoder
            ? decoder.decode(slice)
            : Array.from(slice)
                .map((c) => (c >= 32 && c <= 126 ? String.fromCharCode(c) : ''))
                .join('');
          if (!rawStr.includes('\uFFFD')) {
            const cleaned = cleanExtractedKorgName(rawStr);
            if (isValidCleanKorgName(cleaned, false)) {
              candidates.push({
                name: cleaned,
                nameByteOffset: i,
                nameByteLength: j - i,
                slotKind: defaultKind,
                sourceChunkTag: 'UTF8',
                priority: 2,
              });
            }
          }
        }
        i = j + 1;
        continue;
      }
    }
    i++;
  }

  // Pass 2: UTF-16LE slot names (common in Pa4X / Pa1000 / Pa700 / Pa5X) when Pass 0+1 yield too few
  if (candidates.length < 2) {
    let u = startOffset;
    while (u + 6 < scanLimit) {
      if (bytes[u] >= 0x20 && bytes[u] <= 0x7e && bytes[u + 1] === 0x00) {
        const prevLo = u >= 2 ? bytes[u - 2] : 0;
        const prevHi = u >= 2 ? bytes[u - 1] : 0;
        if (prevLo === 0x00 && prevHi === 0x00) {
          const hit = readCleanUtf16Le(bytes, u, 24);
          if (hit.byteLength >= 6 && isValidCleanKorgName(hit.text, true)) {
            candidates.push({
              name: hit.text,
              nameByteOffset: u,
              nameByteLength: hit.byteLength,
              slotKind: defaultKind,
              sourceChunkTag: 'UTF16',
              priority: 2,
            });
            u += hit.byteLength + 2;
            continue;
          }
          u += Math.max(2, hit.byteLength + 2);
          continue;
        }
      }
      u++;
    }
  }

  // Prefer higher-confidence chunk matches at overlapping offsets, then deduplicate names
  candidates.sort((a, b) => a.nameByteOffset - b.nameByteOffset || a.priority - b.priority);

  const nonOverlapping: Candidate[] = [];
  for (const cand of candidates) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev && Math.abs(cand.nameByteOffset - prev.nameByteOffset) < 16) {
      if (cand.priority < prev.priority) {
        nonOverlapping[nonOverlapping.length - 1] = cand;
      }
      continue;
    }
    nonOverlapping.push(cand);
  }

  // Deduplicate exact repeated names (case-insensitive) inside the same bank file
  const seenNames = new Set<string>();
  const finalSlots: ParsedKorgBinarySlot[] = [];
  for (const item of nonOverlapping) {
    const key = item.name.toLocaleUpperCase('en');
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const slotIndex = (finalSlots.length % KORG_SLOTS_PER_BANK) + 1;
    const pageNumber = Math.floor((slotIndex - 1) / KORG_SLOTS_PER_PAGE) + 1;
    const posInPage = ((slotIndex - 1) % KORG_SLOTS_PER_PAGE) + 1;

    finalSlots.push({
      name: item.name,
      nameByteOffset: item.nameByteOffset,
      nameByteLength: item.nameByteLength,
      slotIndex,
      pageNumber,
      posInPage,
      slotKind: item.slotKind,
      sourceChunkTag: item.sourceChunkTag,
    });

    if (finalSlots.length >= KORG_SLOTS_PER_BANK) break;
  }

  return finalSlots;
}

/**
 * Helper to detect the active model family of a loaded set using real paths + header hints.
 */
export function resolveSetEffectiveModelFamily(
  loadedSet: LoadedKorgSet | null | undefined,
  overrideModelId?: KorgTargetModelId | null
): { family: KorgParserModelFamily; modelId: KorgTargetModelId; evidence: string } {
  if (overrideModelId) {
    return {
      family: getKorgParserFamily(overrideModelId),
      modelId: overrideModelId,
      evidence: `selected:${overrideModelId}`,
    };
  }
  if (!loadedSet) {
    return { family: 'pa3x', modelId: 'pa3x', evidence: 'default:pa3x' };
  }
  const paths = loadedSet.files.map((f) => f.originalPath || f.relativePath || f.fileName);
  const hints = loadedSet.files.map((f) => f.header?.detectedModelHint);
  const det = detectKorgSetModelFamily(paths, loadedSet.setName, hints);
  return {
    family: det.family,
    modelId: det.detectedModelId,
    evidence: det.evidence,
  };
}
