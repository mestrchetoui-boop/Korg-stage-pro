import { CustomPadButton } from '../types';
import {
  KORG_SOUND_LIBRARY,
  buildAll16x40SoundBankDefaults,
  getSoundBankDisplayName,
} from '../data/korgPresets';
import { midiEngine } from './midiEngine';
import { bleMidiService } from './bleMidiService';

export interface IndexedStageEntry {
  pad: CustomPadButton;
  bankPage: number;        // 1..16 (sounds) or 1..8 (styles)
  bankNumber: number;      // 0..15 (sounds) or LSB (styles)
  bankLabelAr: string;     // Human-readable bank title
  bankLabelShort: string;  // B1..B13, U1..U3
  exactName: string;
  slotNumber: number;      // 1..40 (sounds) or 1..8 (styles)
  msb: number;
  lsb: number;
  pc: number;
  normName: string;
  looseName: string;
  tokens: string[];
  bilingualTokens: string[];
}

export interface SmartVoiceIndexSnapshot {
  sounds: IndexedStageEntry[];
  styles: IndexedStageEntry[];
  libraryCount: number;
  bankCount: number;
  pageCount: number;
  scannedAt: number;
}

export interface AutoScanReport {
  index: SmartVoiceIndexSnapshot;
  usbConnected: boolean;
  bleConnected: boolean;
  outputNames: string[];
  inputNames: string[];
  sysexEnabled: boolean;
  channelsReady: boolean;
  toastMessageAr: string;
  toastMessageEn: string;
}

export function normalizeAr(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .trim();
}

export function normalizeLooseAr(text: string): string {
  return normalizeAr(text).replace(/[^a-z0-9\u0600-\u06FF]/g, '');
}

export function stripArabicDefiniteArticle(word: string): string {
  let clean = normalizeLooseAr(word);
  if (clean.length > 4 && clean.startsWith('لل')) {
    clean = clean.slice(2);
  }
  if (clean.length > 3 && clean.startsWith('ال')) {
    clean = clean.slice(2);
  } else if (clean.length > 3 && clean.startsWith('ل')) {
    clean = clean.slice(1);
  }
  return clean;
}

/**
 * Automatic Speech-to-Text Phonetic Error Correction before command parsing.
 */
export function phoneticCorrectArabic(rawInput: string): string {
  if (!rawInput || !rawInput.trim()) return rawInput;
  let text = rawInput;

  const replacements: Array<[RegExp, string]> = [
    [/(^|\s)(?:ال)?(?:إقاع|اقاع|ايقاعا)(?=\s|$|[؟?!,.])/gi, '$1إيقاع'],
    [/(^|\s)(?:ال)?(?:مكسوم|مقصوم)(?=\s|$|[؟?!,.])/gi, '$1مقسوم'],
    [/(^|\s)(?:ال)?(?:مزويد|مزوود|مزود)(?=\s|$|[؟?!,.])/gi, '$1مزود'],
    [/(^|\s)(?:ال)?(?:شعبى|شعبي)(?=\s|$|[؟?!,.])/gi, '$1شعبي'],
    [/(^|\s)(?:ال)?(?:بايتي|بياتى|بياتيه)(?=\s|$|[؟?!,.])/gi, '$1بياتي'],
    [/(^|\s)(?:ال)?(?:رست)(?=\s|$|[؟?!,.])/gi, '$1راست'],
    [/(^|\s)(?:ال)?(?:صبى|صبه)(?=\s|$|[؟?!,.])/gi, '$1صبا'],
    [/(^|\s)(?:ال)?(?:حجز|هجاز)(?=\s|$|[؟?!,.])/gi, '$1حجاز'],
    [/(^|\s)(?:ال)?(?:سيكا|سيكه|سيكاة|صيكا|صيكاه|سيكاه)(?=\s|$|[؟?!,.])/gi, '$1سيكاه'],
    [/(^|\s)(?:ال)?(?:نهوند|نهاواند|نهاون)(?=\s|$|[؟?!,.])/gi, '$1نهاوند'],
    [/(^|\s)(?:ال)?(?:قنون)(?=\s|$|[؟?!,.])/gi, '$1قانون'],
    [/(^|\s)(?:ال)?(?:كمنجه|كمنجا|كمنجة|كمنجاة|فيولين)(?=\s|$|[؟?!,.])/gi, '$1كمان'],
    [/(^|\s)(?:ال)?(?:سترنج|سترنغ|سترينق|سترنق)(?=\s|$|[؟?!,.])/gi, '$1سترينغ'],
    [/(^|\s)(?:ال)?(?:بوزق|بوزوك|بوزوق)(?=\s|$|[؟?!,.])/gi, '$1بزق'],
    [/(^|\s)(?:ال)?(?:اكرديون|كورديون)(?=\s|$|[؟?!,.])/gi, '$1أكورديون'],
    [/(^|\s)(?:ال)?(?:زورنه|زورني)(?=\s|$|[؟?!,.])/gi, '$1زورنا'],
    [/(^|\s)(?:ال)?(?:قوالا|كاوالا)(?=\s|$|[؟?!,.])/gi, '$1كوالا'],
    [/(^|\s)(?:ال)?(?:مايكسر|ماكسر|مكسر)(?=\s|$|[؟?!,.])/gi, '$1ميكسر'],
    [/(^|\s)(?:ال)?(?:ريفرب|رفرب|رفيرب)(?=\s|$|[؟?!,.])/gi, '$1ريفيرب'],
    [/(^|\s)(?:ال)?(?:ترنسبوس|ترانسبوس|ترانزبوز)(?=\s|$|[؟?!,.])/gi, '$1ترانسبوز'],
    [/(^|\s)(?:ال)?(?:اوكتف|اكتف|اكتاف)(?=\s|$|[؟?!,.])/gi, '$1أوكتاف'],
    [/(^|\s)(?:ال)?(?:اورغ|ارغ|أورق|اورق)(?=\s|$|[؟?!,.])/gi, '$1أورج'],
    [/\b(?:el\s*oud|l3oud|3oud)\b/gi, 'oud'],
    [/\b(?:enney|ennay|nai)\b/gi, 'nay'],
    [/\b(?:kanoun|qanoun)\b/gi, 'kanun'],
    [/\b(?:kamanja|kaman|violon)\b/gi, 'violin'],
    [/\b(?:mezwed|mzoued)\b/gi, 'mezoued'],
    [/\b(?:maksoom|ma9soum|maksoum)\b/gi, 'maqsoum'],
    [/\b(?:bayat|bayaty)\b/gi, 'bayati'],
  ];

  for (const [pattern, replacement] of replacements) {
    text = text.replace(pattern, replacement);
  }

  return text;
}

const BILINGUAL_TOKEN_EXPANSIONS: Array<{ match: RegExp; aliases: string[] }> = [
  { match: /(?:oud|عود)/i, aliases: ['oud', 'عود'] },
  { match: /(?:nay|ناي)/i, aliases: ['nay', 'ناي'] },
  { match: /(?:kawala|kamala|كوالا|كمالا)/i, aliases: ['kawala', 'kamala', 'كوالا'] },
  { match: /(?:kanun|qanun|قانون)/i, aliases: ['kanun', 'qanun', 'قانون'] },
  { match: /(?:string|str\b|violin|سترينغ|سترينج|كمان|وتريات)/i, aliases: ['string', 'violin', 'سترينغ', 'كمان', 'وتريات'] },
  { match: /(?:accord|اكورديون)/i, aliases: ['accord', 'accordion', 'اكورديون'] },
  { match: /(?:bouzouk|buzuk|بزق)/i, aliases: ['bouzouk', 'buzuk', 'بزق'] },
  { match: /(?:zourna|mejwez|mizmar|زورنا|مجوز|مزمار)/i, aliases: ['zourna', 'mejwez', 'mizmar', 'زورنا', 'مجوز', 'مزمار'] },
  { match: /(?:piano|pno|بيانو)/i, aliases: ['piano', 'pno', 'بيانو'] },
  { match: /(?:sax|ساكس)/i, aliases: ['sax', 'ساكس'] },
  { match: /(?:trumpet|brass|ترامبت|نحاس)/i, aliases: ['trumpet', 'brass', 'ترامبت', 'نحاس'] },
  { match: /(?:guitar|gtr|جيتار|غيتار)/i, aliases: ['guitar', 'gtr', 'جيتار'] },
  { match: /(?:lead|triton|ليد|ترايتون|تريتون)/i, aliases: ['lead', 'triton', 'ليد', 'ترايتون'] },
  { match: /(?:organ|org|اورجان)/i, aliases: ['organ', 'org', 'اورجان'] },
  { match: /(?:rabab|رباب|ربابه)/i, aliases: ['rabab', 'rababa', 'رباب', 'ربابه'] },
  { match: /(?:saidi|صعيدي)/i, aliases: ['saidi', 'صعيدي'] },
  { match: /(?:wehda|وحده|وحدة)/i, aliases: ['wehda', 'وحده'] },
  { match: /(?:rumba|رومبا)/i, aliases: ['rumba', 'رومبا'] },
  { match: /(?:baladi|بلدي)/i, aliases: ['baladi', 'بلدي'] },
  { match: /(?:laff|لف)/i, aliases: ['laff', 'لف'] },
  { match: /(?:dabke|دبكه|دبكة)/i, aliases: ['dabke', 'دبكه'] },
  { match: /(?:hajaa|هجع|هجعه)/i, aliases: ['hajaa', 'هجع'] },
  { match: /(?:staifi|سطايفي)/i, aliases: ['staifi', 'سطايفي'] },
  { match: /(?:mezoued|مزود)/i, aliases: ['mezoued', 'مزود'] },
  { match: /(?:fezzani|فزاني)/i, aliases: ['fezzani', 'فزاني'] },
  { match: /(?:allaouy|allawi|علاوي)/i, aliases: ['allaouy', 'allawi', 'علاوي'] },
  { match: /(?:reggada|ركاده|رقاده)/i, aliases: ['reggada', 'ركاده', 'رقاده'] },
  { match: /(?:maqsoum|maqsoom|مقسوم)/i, aliases: ['maqsoum', 'maqsoom', 'مقسوم'] },
  { match: /(?:chaoui|chawii|شاوي)/i, aliases: ['chaoui', 'chawii', 'شاوي'] },
  { match: /(?:maghreb|مغربي)/i, aliases: ['maghreb', 'مغربي'] },
  { match: /(?:samai|سماعي)/i, aliases: ['samai', 'سماعي'] },
  { match: /(?:gnawa|كناوه|قناوه)/i, aliases: ['gnawa', 'كناوه'] },
  { match: /(?:chaabi|شعبي)/i, aliases: ['chaabi', 'شعبي'] },
  { match: /(?:zendali|زندالي)/i, aliases: ['zendali', 'زندالي'] },
  { match: /(?:tarab|طرب)/i, aliases: ['tarab', 'طرب'] },
  { match: /(?:waltz|فالس)/i, aliases: ['waltz', 'فالس'] },
  { match: /(?:sirto|سيرتو)/i, aliases: ['sirto', 'سيرتو'] },
  { match: /(?:khaliji|خليجي)/i, aliases: ['khaliji', 'خليجي'] },
  { match: /(?:malouf|مالوف|ملوف)/i, aliases: ['malouf', 'مالوف'] },
  { match: /(?:ray|rai|راي)/i, aliases: ['ray', 'rai', 'راي'] },
];

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function tokenSimilarity(qTok: string, targetTok: string): number {
  const a = stripArabicDefiniteArticle(qTok);
  const b = stripArabicDefiniteArticle(targetTok);
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.length >= 2 && b.startsWith(a)) return 0.92;
  if (b.length >= 2 && a.startsWith(b)) return 0.88;
  if (a.length >= 3 && b.includes(a)) return 0.84;
  if (b.length >= 3 && a.includes(b)) return 0.8;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < 3) return 0;
  const dist = levenshteinDistance(a, b);
  const ratio = 1 - dist / maxLen;
  return ratio >= 0.62 ? ratio * 0.9 : 0;
}

function loadRawPads(key: string): CustomPadButton[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is CustomPadButton => Boolean(p && typeof p === 'object' && p.name));
      }
    }
  } catch {}
  return [];
}

export function getAllSoundsWith16x40Fallback(): CustomPadButton[] {
  const defaults = buildAll16x40SoundBankDefaults();
  const saved = loadRawPads('korg_arabscale_sounds');
  if (saved.length === 0) return defaults;

  const savedByKey = new Map<string, CustomPadButton>();
  saved.forEach((p, idx) => {
    const page = typeof p.page === 'number' && p.page >= 1 && p.page <= 16 ? p.page : 1;
    const slot = typeof p.slotIndex === 'number' && p.slotIndex >= 0 && p.slotIndex < 40 ? p.slotIndex : idx % 40;
    savedByKey.set(`${page}:${slot}`, p);
  });

  return defaults.map((def) => {
    const custom = savedByKey.get(`${def.page}:${def.slotIndex}`);
    return custom ? { ...def, ...custom } : def;
  });
}

function indexPadList(pads: CustomPadButton[], kind: 'sound' | 'style'): IndexedStageEntry[] {
  const nonEmpty = pads.filter((p) => !p.isEmpty && p.name && !/^empty$/i.test(p.name.trim()));
  const source = nonEmpty.length > 0 ? nonEmpty : pads;

  return source.map((pad) => {
    const bankPage = Math.max(1, Math.min(kind === 'sound' ? 16 : 8, Number(pad.page) || 1));
    const bankNumber = pad.bankNumber ?? Math.max(0, bankPage - 1);
    const slotNumber =
      pad.performanceNumber ?? ((typeof pad.slotIndex === 'number' ? pad.slotIndex : 0) + 1);
    const bankLabelAr =
      kind === 'sound'
        ? pad.bankName || getSoundBankDisplayName(bankPage, true)
        : `بنك الإيقاعات ${bankPage}`;
    const bankLabelShort =
      kind === 'sound'
        ? bankPage >= 14
          ? `U${bankPage - 13}`
          : `B${bankPage}`
        : `ST${bankPage}`;

    const normName = normalizeAr(pad.name);
    const looseName = normalizeLooseAr(pad.name);
    const rawTokens = normName
      .split(/[\s\-_./]+/)
      .map((t) => stripArabicDefiniteArticle(t))
      .filter((t) => t.length >= 1);

    const bilingual = new Set<string>(rawTokens);
    for (const rule of BILINGUAL_TOKEN_EXPANSIONS) {
      if (rule.match.test(normName) || rule.match.test(pad.name)) {
        rule.aliases.forEach((al) => bilingual.add(stripArabicDefiniteArticle(al)));
      }
    }

    return {
      pad,
      bankPage,
      bankNumber,
      bankLabelAr,
      bankLabelShort,
      exactName: pad.name,
      slotNumber,
      msb: pad.msb ?? (kind === 'sound' ? 1 : 0),
      lsb: pad.lsb ?? bankNumber,
      pc: pad.pc ?? Math.max(0, slotNumber - 1),
      normName,
      looseName,
      tokens: rawTokens,
      bilingualTokens: Array.from(bilingual),
    };
  });
}

let cachedSnapshot: SmartVoiceIndexSnapshot | null = null;
let lastAutoScanReport: AutoScanReport | null = null;

export function rebuildSmartVoiceIndex(): SmartVoiceIndexSnapshot {
  const sounds = indexPadList(getAllSoundsWith16x40Fallback(), 'sound');
  const styles = indexPadList(loadRawPads('korg_arabscale_styles'), 'style');

  const snapshot: SmartVoiceIndexSnapshot = {
    sounds,
    styles,
    libraryCount: KORG_SOUND_LIBRARY.length,
    bankCount: 16,
    pageCount: 16,
    scannedAt: Date.now(),
  };

  cachedSnapshot = snapshot;
  return snapshot;
}

export function getSmartVoiceIndex(): SmartVoiceIndexSnapshot {
  if (!cachedSnapshot) {
    return rebuildSmartVoiceIndex();
  }
  return cachedSnapshot;
}

export function getLastAutoScanReport(): AutoScanReport | null {
  return lastAutoScanReport;
}

export function runAutoScanAndPreIndexOnConnect(): AutoScanReport {
  const index = rebuildSmartVoiceIndex();
  const usbConnected = midiEngine.hasConnectedOutput();
  const bleConnected = bleMidiService.isConnected();
  const outputNames = midiEngine.getOutputs().map((o) => o.name);
  const inputNames = midiEngine.getInputs().map((i) => i.name);
  const sysexEnabled = midiEngine.isSysExEnabled();
  const channels = midiEngine.getChannels();
  const channelsReady =
    channels.upper1 >= 1 &&
    channels.upper1 <= 16 &&
    channels.arranger >= 1 &&
    channels.arranger <= 16;

  const report: AutoScanReport = {
    index,
    usbConnected,
    bleConnected,
    outputNames,
    inputNames,
    sysexEnabled,
    channelsReady,
    toastMessageAr: '✓ تم توصيل الأورج وفحص جميع البنوك الـ 16 والأصوات والإيقاعات — المساعد الذكي جاهز',
    toastMessageEn: `✓ Keyboard connected & ${index.sounds.length} sounds (16×40) + ${index.styles.length} styles indexed — AI ready`,
  };

  lastAutoScanReport = report;
  return report;
}

export function getActiveOpenBankPage(kind: 'sound' | 'style'): number {
  try {
    const key = kind === 'sound' ? 'korg_stage_active_sound_bank' : 'korg_stage_active_style_bank';
    const raw = Number(localStorage.getItem(key));
    const maxBank = kind === 'sound' ? 16 : 8;
    if (Number.isFinite(raw) && raw >= 1 && raw <= maxBank) {
      return Math.round(raw);
    }
  } catch {}
  return 1;
}

export function parseExplicitTargetBankFromText(normText: string): {
  bankPage?: number;
  isUserGroup?: boolean;
} {
  const userNumMatch = normText.match(/(?:يوزر|user|u)\s*([1-3])\b/i);
  if (userNumMatch) {
    const uIdx = Number(userNumMatch[1]);
    return { bankPage: 13 + uIdx }; // U1->14, U2->15, U3->16
  }

  const explicitBankMatch = normText.match(/(?:بنك|بانك|bank|b)\s*(\d{1,2})\b/i);
  if (explicitBankMatch) {
    const rawNum = Number(explicitBankMatch[1]);
    if (Number.isFinite(rawNum)) {
      if (rawNum === 0) return { bankPage: 1 };
      if (rawNum >= 1 && rawNum <= 16) return { bankPage: rawNum };
    }
  }

  if (/(?:يوزر|user)/i.test(normText) && !/(?:رقم|slot|perf|#)/i.test(normText)) {
    return { isUserGroup: true };
  }

  return {};
}

export interface ScoredBankEntry {
  entry: IndexedStageEntry;
  score: number;
  isExactLoose: boolean;
}

export interface BankLockedSearchResult {
  status: 'matched' | 'not_in_active_bank' | 'ambiguous' | 'not_found';
  winner?: IndexedStageEntry;
  activeBankPage: number;
  explicitBankRequested?: number;
  choices: IndexedStageEntry[];
}

function scoreEntry(
  entry: IndexedStageEntry,
  cleanQueryTokens: string[],
  fullQueryLoose: string
): { score: number; isExactLoose: boolean } {
  let score = 0;
  let isExactLoose = false;

  if (entry.looseName && fullQueryLoose === entry.looseName) {
    score += 2.5;
    isExactLoose = true;
  }

  let matchedTokenSum = 0;
  for (const qTok of cleanQueryTokens) {
    let bestTokSim = 0;
    for (const candTok of entry.bilingualTokens) {
      const sim = tokenSimilarity(qTok, candTok);
      if (sim > bestTokSim) bestTokSim = sim;
    }
    matchedTokenSum += bestTokSim;
  }

  const avgTokScore = matchedTokenSum / cleanQueryTokens.length;
  score += avgTokScore;

  return { score, isExactLoose };
}

/**
 * Strict Bank-Lock search:
 * - Never auto-switches to another bank unless `explicitBankPage` is specified.
 * - If not found in active bank OR duplicated ambiguously across multiple banks, returns `choices` cleanly with zero mutation.
 */
export function searchPadsWithBankLock(
  rawQueryTokens: string[],
  kind: 'sound' | 'style',
  options?: {
    explicitBankPage?: number;
    isUserGroup?: boolean;
    activeBankPage?: number;
    minThreshold?: number;
  }
): BankLockedSearchResult {
  const activeBankPage = options?.activeBankPage ?? getActiveOpenBankPage(kind);
  const explicitBankPage = options?.explicitBankPage;
  const minThreshold = options?.minThreshold ?? 0.65;

  const cleanQueryTokens = rawQueryTokens
    .map((t) => stripArabicDefiniteArticle(t))
    .filter((t) => t.length >= 2);

  if (cleanQueryTokens.length === 0) {
    return { status: 'not_found', activeBankPage, explicitBankRequested: explicitBankPage, choices: [] };
  }

  const index = getSmartVoiceIndex();
  const allEntries = kind === 'sound' ? index.sounds : index.styles;
  if (allEntries.length === 0) {
    return { status: 'not_found', activeBankPage, explicitBankRequested: explicitBankPage, choices: [] };
  }

  const fullQueryLoose = cleanQueryTokens.join('');

  const scoredAll: ScoredBankEntry[] = [];
  for (const entry of allEntries) {
    const { score, isExactLoose } = scoreEntry(entry, cleanQueryTokens, fullQueryLoose);
    if (score >= minThreshold) {
      scoredAll.push({ entry, score, isExactLoose });
    }
  }

  scoredAll.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.entry.slotNumber - b.entry.slotNumber;
  });

  if (scoredAll.length === 0) {
    return { status: 'not_found', activeBankPage, explicitBankRequested: explicitBankPage, choices: [] };
  }

  // Case A: User explicitly asked for a specific bank (e.g. "عود من بنك 11")
  if (typeof explicitBankPage === 'number') {
    const inTargetBank = scoredAll.filter((s) => s.entry.bankPage === explicitBankPage);
    if (inTargetBank.length > 0) {
      const top = inTargetBank[0];
      // Pick exact or single strong match, or first numbered match inside the explicitly chosen bank
      if (top.isExactLoose || inTargetBank.length === 1 || cleanQueryTokens.some((t) => /^\d+$/.test(t))) {
        return {
          status: 'matched',
          winner: top.entry,
          activeBankPage,
          explicitBankRequested: explicitBankPage,
          choices: [],
        };
      }
      // If multiple distinct items in that bank share the top generic keyword (e.g., "عود من بنك 11" -> OUD SOLTAN 1, OUD BAGHDAD...), pick top or check ties:
      const tied = inTargetBank.filter((s) => Math.abs(s.score - top.score) < 0.05);
      if (tied.length === 1) {
        return {
          status: 'matched',
          winner: top.entry,
          activeBankPage,
          explicitBankRequested: explicitBankPage,
          choices: [],
        };
      }
      return {
        status: 'matched',
        winner: top.entry,
        activeBankPage,
        explicitBankRequested: explicitBankPage,
        choices: tied.slice(0, 6).map((t) => t.entry),
      };
    }

    return {
      status: 'not_in_active_bank',
      activeBankPage,
      explicitBankRequested: explicitBankPage,
      choices: scoredAll.slice(0, 6).map((s) => s.entry),
    };
  }

  // Case B: User said "من اليوزر" without specifying U1/U2/U3
  if (options?.isUserGroup) {
    const userMatches = scoredAll.filter((s) => s.entry.bankPage >= 14);
    if (userMatches.length === 1) {
      return { status: 'matched', winner: userMatches[0].entry, activeBankPage, choices: [] };
    }
    if (userMatches.length > 1) {
      return { status: 'ambiguous', activeBankPage, choices: userMatches.slice(0, 6).map((s) => s.entry) };
    }
  }

  // Case C: Strict Bank-Lock (no explicit bank named -> stay locked to activeBankPage)
  const inActive = scoredAll.filter((s) => s.entry.bankPage === activeBankPage);
  const topGlobal = scoredAll[0];

  // If NOT found in the currently open bank -> DO NOT switch bank! Return choices across banks
  if (inActive.length === 0) {
    // Deduplicate to best 1-2 per bank so the list shows rich options across banks
    const seenIds = new Set<string>();
    const perBankChoices: IndexedStageEntry[] = [];
    for (const s of scoredAll) {
      if (!seenIds.has(s.entry.pad.id)) {
        seenIds.add(s.entry.pad.id);
        perBankChoices.push(s.entry);
      }
      if (perBankChoices.length >= 6) break;
    }
    return {
      status: 'not_in_active_bank',
      activeBankPage,
      choices: perBankChoices,
    };
  }

  // Found in active bank!
  const bestInActive = inActive[0];

  // Check if exact name exists identically across multiple banks AND wasn't an exact unique match
  const distinctBanksWithStrongMatch = new Set(
    scoredAll.filter((s) => s.score >= Math.max(0.85, bestInActive.score - 0.08)).map((s) => s.entry.bankPage)
  );

  // If user typed exact full pad name in active bank (like "STRING 1", "TRITON LEAD", "OUD SOLTAN 1") AND it isn't duplicated identically in other banks:
  const exactInOtherBanks = scoredAll.filter(
    (s) => s.isExactLoose && s.entry.bankPage !== activeBankPage
  );
  if (bestInActive.isExactLoose && exactInOtherBanks.length === 0) {
    return {
      status: 'matched',
      winner: bestInActive.entry,
      activeBankPage,
      choices: [],
    };
  }

  // If user specified a number/slot token (e.g. "عود 1" or "string 2") and active bank has top unique score:
  const hasNumericSpecifier = cleanQueryTokens.some((t) => /^\d+$/.test(t));
  if (hasNumericSpecifier && bestInActive.score >= topGlobal.score - 0.05) {
    return {
      status: 'matched',
      winner: bestInActive.entry,
      activeBankPage,
      choices: [],
    };
  }

  // If generic query matches clearly across multiple banks (e.g. "عود", "ناي", "كمان") OR exact name exists in multiple banks:
  if (distinctBanksWithStrongMatch.size > 1 || exactInOtherBanks.length > 0) {
    const prioritized = [
      ...inActive.slice(0, 2),
      ...scoredAll.filter((s) => s.entry.bankPage !== activeBankPage),
    ];
    const uniqueChoices: IndexedStageEntry[] = [];
    const seenIds = new Set<string>();
    for (const s of prioritized) {
      if (!seenIds.has(s.entry.pad.id)) {
        seenIds.add(s.entry.pad.id);
        uniqueChoices.push(s.entry);
      }
      if (uniqueChoices.length >= 6) break;
    }
    return {
      status: 'ambiguous',
      activeBankPage,
      choices: uniqueChoices,
    };
  }

  // Single match in active bank only
  return {
    status: 'matched',
    winner: bestInActive.entry,
    activeBankPage,
    choices: [],
  };
}

/**
 * Legacy helper kept compatible: respects Bank-Lock first.
 */
export function fuzzyFindBestPad(
  rawQueryTokens: string[],
  kind: 'sound' | 'style',
  minThreshold = 0.62
): { pad: CustomPadButton; score: number } | null {
  const res = searchPadsWithBankLock(rawQueryTokens, kind, { minThreshold });
  if (res.status === 'matched' && res.winner) {
    return { pad: res.winner.pad, score: 1 };
  }
  return null;
}

/**
 * Searches across all 16 Sound Banks + User Banks to find the best matching sound pad.
 * Prioritizes active bank if it has a match, otherwise selects the top global match across all banks.
 */
export function findBestSoundPadGlobally(
  rawQueryTokens: string[],
  activeBankPage?: number,
  minThreshold = 0.55
): CustomPadButton | null {
  const cleanQueryTokens = rawQueryTokens
    .map((t) => stripArabicDefiniteArticle(t))
    .filter((t) => t.length >= 2);

  if (cleanQueryTokens.length === 0) return null;

  const index = getSmartVoiceIndex();
  const allEntries = index.sounds;
  if (allEntries.length === 0) return null;

  const fullQueryLoose = cleanQueryTokens.join('');
  const scoredAll: ScoredBankEntry[] = [];

  for (const entry of allEntries) {
    const { score, isExactLoose } = scoreEntry(entry, cleanQueryTokens, fullQueryLoose);
    if (score >= minThreshold) {
      scoredAll.push({ entry, score, isExactLoose });
    }
  }

  if (scoredAll.length === 0) {
    for (const entry of allEntries) {
      const { score, isExactLoose } = scoreEntry(entry, cleanQueryTokens, fullQueryLoose);
      if (score >= 0.35) {
        scoredAll.push({ entry, score, isExactLoose });
      }
    }
  }

  if (scoredAll.length === 0) return null;

  scoredAll.sort((a, b) => {
    const aActive = typeof activeBankPage === 'number' && a.entry.bankPage === activeBankPage ? 0.35 : 0;
    const bActive = typeof activeBankPage === 'number' && b.entry.bankPage === activeBankPage ? 0.35 : 0;
    return (b.score + bActive) - (a.score + aActive);
  });

  return scoredAll[0].entry.pad;
}

/**
 * Switch directly to Next or Previous non-empty Sound pad (never repeats current active sound).
 */
export function getNextOrPrevSoundPad(direction: 'next' | 'prev'): CustomPadButton | null {
  const allPads = getAllSoundsWith16x40Fallback();
  const usable = allPads.filter((p) => !p.isEmpty && p.name && !/^empty$/i.test(p.name.trim()));
  const list = usable.length > 0 ? usable : allPads;
  if (list.length === 0) return null;

  let currentId = '';
  try {
    currentId = localStorage.getItem('korg_stage_active_sound_id') || '';
  } catch {}

  const currentIdx = list.findIndex((p) => p.id === currentId);
  if (list.length === 1) return list[0];

  if (currentIdx === -1) {
    return direction === 'prev' ? list[list.length - 1] : list[0];
  }

  const offset = direction === 'prev' ? -1 : 1;
  const nextIdx = (currentIdx + offset + list.length) % list.length;
  const target = list[nextIdx];

  if (target.id === currentId) {
    const fallbackIdx = (nextIdx + offset + list.length) % list.length;
    return list[fallbackIdx];
  }
  return target;
}
