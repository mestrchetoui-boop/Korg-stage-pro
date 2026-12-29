import { midiEngine, CapturedMidiEvent } from './midiEngine';
import type { KorgTargetModelId } from './korgSetEngine';
import {
  KorgSetBankType,
  KorgSetItemCategory,
  calculateKorgModelMidiAddress,
  cleanExtractedKorgName,
  getKorgModelParserSpec,
  getKorgParserFamily,
  isValidCleanKorgName,
} from './korgModelSetParser';
import { korgTargetModelToSmartModelId, SmartModelId } from './protocolRouter';

export type LiveScanScope = 'all' | 'styles' | 'kbdsets' | 'sounds' | 'user_fav';

export interface KorgLiveSyncedItem {
  id: string;
  modelId: KorgTargetModelId;
  category: KorgSetItemCategory; // 'style' | 'kbdset' | 'performance' | 'sound'
  bankType: KorgSetBankType; // 'factory' | 'user' | 'favorite' | 'direct' | 'dk'
  bankIndex: number; // 1..16
  bankLabel: string; // e.g. 'USER 01', 'FAVORITE 02', 'FACTORY 01'
  slotIndex: number; // 1..32
  name: string; // Clean unpacked real name from Korg SysEx
  msb: number; // 0..127
  lsb: number; // 0..127
  pc: number; // 0..127
  formulaLabel: string;
  source: 'sysex_scan' | 'live_capture';
  updatedAt: number;
  rawHexPreview?: string;
}

export interface LiveScanQueueItem {
  category: KorgSetItemCategory;
  bankType: KorgSetBankType;
  bankIndex: number;
  slotIndex: number;
  msb: number;
  lsb: number;
  pc: number;
  bankLabel: string;
  formulaLabel: string;
}

export interface LiveActiveHighlight {
  category: KorgSetItemCategory;
  itemId: string | null;
  name: string;
  bankLabel: string;
  bankType: KorgSetBankType;
  bankIndex: number;
  slotIndex: number;
  msb: number;
  lsb: number;
  pc: number;
  direction: 'phone_to_korg' | 'korg_to_phone';
  timestamp: number;
  channel: number;
}

export interface LiveSysexSyncSnapshot {
  modelId: KorgTargetModelId;
  isScanning: boolean;
  isPaused: boolean;
  scanScope: LiveScanScope;
  autoSyncOnConnect: boolean;
  currentIndex: number;
  totalQueue: number;
  percent: number;
  receivedSysExCount: number;
  capturedNamesCount: number;
  currentTargetLabel: string;
  lastError: string | null;
  items: KorgLiveSyncedItem[];
  activeStyle: LiveActiveHighlight | null;
  activeSoundOrKbdSet: LiveActiveHighlight | null;
  detectedHardwareModel: string | null;
  lastAutoDetection: KorgAutoDetectionInfo | null;
  sysexEnabled: boolean;
  isConnected: boolean;
  selectedOutputName: string;
  isVirtualPortActive: boolean;
  lastAppliedSummary: {
    soundsApplied: number;
    stylesApplied: number;
    banksTouched: string[];
    appliedAt: number;
  } | null;
}

export type KorgAutoDetectionSource = 'sysex_inquiry' | 'sysex_packet' | 'usb_port_name';

export interface KorgAutoDetectionInfo {
  modelId: KorgTargetModelId;
  smartModelId: SmartModelId;
  label: string;
  source: KorgAutoDetectionSource;
  timestamp: number;
}

export interface StagePadApplyResult {
  soundsApplied: number;
  stylesApplied: number;
  banksTouched: string[];
}

const STORAGE_KEY_ITEMS = 'korg_live_sysex_sync_db_v1';
const STORAGE_KEY_AUTOSYNC = 'korg_live_sysex_autosync_v1';
const STAGE_SOUNDS_STORAGE_KEY = 'korg_arabscale_sounds';
const STAGE_STYLES_STORAGE_KEY = 'korg_arabscale_styles';
const REQUEST_INTERVAL_MS = 30; // Strict 30ms pacing between sequential SysEx requests
const STAGE_SOUND_TOTAL_BANKS = 16; // B1..B13 + U1..U3
const STAGE_SOUNDS_PER_BANK = 40;
const STAGE_STYLE_TOTAL_BANKS = 8; // STY B1..B8
const STAGE_STYLES_PER_BANK = 8;

const VIRTUAL_MIDI_PORT_RE =
  /coremidi|réseau|reseau|network|apple\s*bluetooth|bluetooth|ble\s*midi|session\s*\d*|iac\s*driver|virtual|midi\s*through|loopback/i;

/**
 * Returns true if the MIDI port name belongs to an internal/virtual iPhone, macOS,
 * or network/Bluetooth port rather than a physical USB/OTG keyboard cable.
 */
export function isVirtualAppleMidiPort(portName: string | null | undefined): boolean {
  if (!portName) return true;
  const trimmed = portName.trim();
  if (!trimmed) return true;
  return VIRTUAL_MIDI_PORT_RE.test(trimmed);
}

/**
 * Returns true only when a real physical hardware MIDI output port is selected.
 */
export function hasRealHardwareMidiOutput(): boolean {
  if (!midiEngine.hasConnectedOutput()) return false;
  const selectedName = midiEngine.getSelectedOutputName();
  if (!selectedName || isVirtualAppleMidiPort(selectedName)) return false;
  return true;
}

const KORG_DEVICE_IDS: Record<KorgTargetModelId, number> = {
  pa5x: 0x71,
  pa4x: 0x6e,
  pa1000: 0x6f,
  pa700: 0x6d,
  pa3x: 0x69,
  pa3x_le: 0x6b,
  pa900: 0x6a,
  pa600: 0x68,
  pa800: 0x66,
  pa500: 0x65,
};

const KORG_MODEL_DISPLAY_LABELS: Record<KorgTargetModelId, string> = {
  pa5x: 'Korg Pa5X',
  pa4x: 'Korg Pa4X',
  pa1000: 'Korg Pa1000',
  pa700: 'Korg Pa700',
  pa900: 'Korg Pa900',
  pa600: 'Korg Pa600',
  pa3x: 'Korg Pa3X',
  pa3x_le: 'Korg Pa3X Le',
  pa800: 'Korg Pa800',
  pa500: 'Korg Pa500',
};

/**
 * Matches a real physical USB/OTG MIDI port name to an exact Korg Pa model.
 * Strictly returns null for virtual Apple/iPhone/CoreMIDI/Bluetooth/Network ports.
 */
export function detectKorgModelFromPortName(portName: string | null | undefined): KorgTargetModelId | null {
  if (!portName || isVirtualAppleMidiPort(portName)) return null;
  const s = portName.trim();
  if (/pa[\s\-_]*5\s*x/i.test(s)) return 'pa5x';
  if (/pa[\s\-_]*4\s*x/i.test(s)) return 'pa4x';
  if (/pa[\s\-_]*1000/i.test(s)) return 'pa1000';
  if (/pa[\s\-_]*700/i.test(s)) return 'pa700';
  if (/pa[\s\-_]*900/i.test(s)) return 'pa900';
  if (/pa[\s\-_]*600/i.test(s)) return 'pa600';
  if (/pa[\s\-_]*3\s*x[\s\-_]*le/i.test(s)) return 'pa3x_le';
  if (/pa[\s\-_]*3\s*x/i.test(s)) return 'pa3x';
  if (/pa[\s\-_]*800/i.test(s)) return 'pa800';
  if (/pa[\s\-_]*500/i.test(s)) return 'pa500';
  return null;
}

/**
 * Maps authentic Korg Identity Reply family/member bytes (F0 7E .. 06 02 42 <famL> <famM> <memL> <memM>)
 * and Korg SysEx model ID bytes (F0 42 3x <modelByte>) to exact KorgTargetModelId.
 */
export function detectKorgModelFromSysExCode(
  code: number,
  memCode: number = 0
): KorgTargetModelId | null {
  if (code === 0x71 || code === 0x50) return 'pa5x';
  if (code === 0x6e || code === 0x40) return 'pa4x';
  if (code === 0x6f || code === 0x4a) return 'pa1000';
  if (code === 0x6d || code === 0x47) return 'pa700';
  if (code === 0x6b || code === 0x31) return 'pa3x_le';
  if (code === 0x69 || code === 0x30) {
    if (memCode === 0x04 || memCode === 0x31) return 'pa3x_le';
    return 'pa3x';
  }
  if (code === 0x6a || code === 0x29) return 'pa900';
  if (code === 0x68 || code === 0x26) return 'pa600';
  if (code === 0x66 || code === 0x22) return 'pa800';
  if (code === 0x65 || code === 0x21) return 'pa500';
  return null;
}

const KORG_CATEGORY_REQUEST_CODE: Record<KorgSetItemCategory, number> = {
  style: 0x01,
  performance: 0x02,
  kbdset: 0x03,
  sound: 0x04,
};

/**
 * Authentic Korg 7-bit SysEx Unpacking (8 transmitted bytes -> 7 raw 8-bit bytes).
 * Each group starts with a flags byte whose bits 0..6 hold the MSB (bit 7)
 * of the following 7 data bytes.
 */
export function unpackKorg7BitSysEx(dataBytes: Uint8Array | number[]): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < dataBytes.length; i += 8) {
    const flags = dataBytes[i] & 0x7f;
    const groupLen = Math.min(7, dataBytes.length - i - 1);
    for (let k = 0; k < groupLen; k++) {
      const lo = dataBytes[i + 1 + k] & 0x7f;
      const msb = (flags >> k) & 0x01;
      out.push(lo | (msb << 7));
    }
  }
  return new Uint8Array(out);
}

function decodeBestTextFromBytes(raw: Uint8Array): string {
  const decoder =
    typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;
  let best = '';
  let bestScore = -1;

  // Scan clean null/control delimited printable runs inside the decoded payload
  let i = 0;
  while (i < raw.length) {
    const b = raw[i];
    if ((b >= 0x20 && b <= 0x7e) || (b >= 0xc2 && b <= 0xf4)) {
      let j = i;
      while (
        j < raw.length &&
        j - i < 32 &&
        ((raw[j] >= 0x20 && raw[j] <= 0x7e) || (raw[j] >= 0x80 && raw[j] <= 0xf4))
      ) {
        j++;
      }
      const slice = raw.subarray(i, j);
      const rawText = decoder
        ? decoder.decode(slice)
        : Array.from(slice)
            .map((c) => (c >= 32 && c <= 126 ? String.fromCharCode(c) : ''))
            .join('');
      const cleaned = cleanExtractedKorgName(rawText);
      if (!rawText.includes('\uFFFD') && isValidCleanKorgName(cleaned, true)) {
        const letters = (cleaned.match(/\p{L}/gu) || []).length;
        const spaces = (cleaned.match(/\s/g) || []).length;
        const score = letters * 3 + spaces * 2 + Math.min(cleaned.length, 20);
        if (score > bestScore) {
          bestScore = score;
          best = cleaned;
        }
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  return best;
}

/**
 * Parses an incoming Korg SysEx packet (F0 42 ... F7) and unpacks the real item name
 * using Korg 7-bit SysEx unpacking (with fallback to direct 7-bit ASCII/UTF-8 payloads).
 */
export function parseIncomingKorgSysExResponse(bytes: number[]): {
  isKorg: boolean;
  isDeviceInquiryReply: boolean;
  detectedModelHint: string | null;
  detectedModelId: KorgTargetModelId | null;
  unpackedName: string;
  embeddedMsb: number | null;
  embeddedLsb: number | null;
  embeddedPc: number | null;
  embeddedCategory: KorgSetItemCategory | null;
} {
  if (bytes.length < 6 || bytes[0] !== 0xf0) {
    return {
      isKorg: false,
      isDeviceInquiryReply: false,
      detectedModelHint: null,
      detectedModelId: null,
      unpackedName: '',
      embeddedMsb: null,
      embeddedLsb: null,
      embeddedPc: null,
      embeddedCategory: null,
    };
  }

  // Universal Device Inquiry Reply: F0 7E <ch> 06 02 42 <famL> <famM> <memL> <memM> ... F7
  if (bytes[1] === 0x7e && bytes[3] === 0x06 && bytes[4] === 0x02 && bytes[5] === 0x42) {
    const famCode = bytes[6] ?? 0;
    const memCode = bytes[8] ?? 0;
    const detectedModelId = detectKorgModelFromSysExCode(famCode, memCode);
    const hint = detectedModelId ? KORG_MODEL_DISPLAY_LABELS[detectedModelId] : 'Korg PA Keyboard';
    return {
      isKorg: true,
      isDeviceInquiryReply: true,
      detectedModelHint: hint,
      detectedModelId,
      unpackedName: '',
      embeddedMsb: null,
      embeddedLsb: null,
      embeddedPc: null,
      embeddedCategory: null,
    };
  }

  if (bytes[1] !== 0x42) {
    return {
      isKorg: false,
      isDeviceInquiryReply: false,
      detectedModelHint: null,
      detectedModelId: null,
      unpackedName: '',
      embeddedMsb: null,
      embeddedLsb: null,
      embeddedPc: null,
      embeddedCategory: null,
    };
  }

  const modelByte = bytes[3] ?? 0;
  const detectedModelId = detectKorgModelFromSysExCode(modelByte);
  const detectedModelHint = detectedModelId ? KORG_MODEL_DISPLAY_LABELS[detectedModelId] : null;

  const funcByte = bytes[4] ?? 0;
  const endIdx = bytes[bytes.length - 1] === 0xf7 ? bytes.length - 1 : bytes.length;

  // Check if the frame carries explicit category / MSB / LSB / PC coordinates (func 0x4C / 0x1C / 0x4E)
  let embeddedCategory: KorgSetItemCategory | null = null;
  let embeddedMsb: number | null = null;
  let embeddedLsb: number | null = null;
  let embeddedPc: number | null = null;
  let payloadStart = 5;

  if ((funcByte === 0x4c || funcByte === 0x4e || funcByte === 0x1d || funcByte === 0x5c) && endIdx >= 10) {
    const catCode = bytes[5] & 0x7f;
    if (catCode === 0x01) embeddedCategory = 'style';
    else if (catCode === 0x02) embeddedCategory = 'performance';
    else if (catCode === 0x03) embeddedCategory = 'kbdset';
    else if (catCode === 0x04) embeddedCategory = 'sound';
    if (embeddedCategory) {
      embeddedMsb = bytes[6] & 0x7f;
      embeddedLsb = bytes[7] & 0x7f;
      embeddedPc = bytes[8] & 0x7f;
      payloadStart = 9;
    }
  }

  const rawPayload = bytes.slice(payloadStart, endIdx);
  // Decode both Korg 7-bit packed AND direct 7-bit ASCII/UTF-8, pick the cleanest valid name
  const unpackedBytes = unpackKorg7BitSysEx(rawPayload);
  const nameFromUnpacked = decodeBestTextFromBytes(unpackedBytes);
  const nameFromDirect = decodeBestTextFromBytes(new Uint8Array(rawPayload));

  // Prefer 7-bit unpacked when valid; fall back to direct ASCII if longer/cleaner
  const unpackedName =
    nameFromUnpacked && nameFromUnpacked.length >= (nameFromDirect?.length || 0)
      ? nameFromUnpacked
      : nameFromDirect || nameFromUnpacked;

  return {
    isKorg: true,
    isDeviceInquiryReply: false,
    detectedModelHint,
    detectedModelId,
    unpackedName,
    embeddedMsb,
    embeddedLsb,
    embeddedPc,
    embeddedCategory,
  };
}

export function formatBankTypeLabel(bankType: KorgSetBankType, bankIndex: number): string {
  const padded = String(bankIndex).padStart(2, '0');
  if (bankType === 'favorite') return `FAVORITE ${padded}`;
  if (bankType === 'factory') return `FACTORY ${padded}`;
  if (bankType === 'direct') return `DIRECT ${padded}`;
  if (bankType === 'dk') return `USER DK ${padded}`;
  return `USER ${padded}`;
}

/**
 * Reverses a live incoming (MSB, LSB, PC) event into exact (category, bankType, bankIndex, slotIndex 1..32)
 * using the selected model's isolated bank table (Pa5X vs Pa4X/Pa1000/Pa700 vs Pa3X).
 */
export function reverseLookupKorgMidiAddress(
  modelId: KorgTargetModelId,
  msb: number,
  lsb: number,
  pc: number
): {
  category: KorgSetItemCategory;
  bankType: KorgSetBankType;
  bankIndex: number;
  bankLabel: string;
  slotIndex: number; // 1..32
  formulaLabel: string;
} {
  const family = getKorgParserFamily(modelId);
  const slotIndex = (Math.max(0, Math.min(31, pc % 32)) + 1);
  const modelTag =
    modelId === 'pa5x'
      ? 'Pa5X'
      : modelId === 'pa1000'
      ? 'Pa1000'
      : modelId === 'pa700'
      ? 'Pa700'
      : modelId === 'pa4x'
      ? 'Pa4X'
      : modelId === 'pa3x_le'
      ? 'Pa3X Le'
      : modelId === 'pa900'
      ? 'Pa900'
      : modelId === 'pa600'
      ? 'Pa600'
      : modelId === 'pa800'
      ? 'Pa800'
      : modelId === 'pa500'
      ? 'Pa500'
      : 'Pa3X';

  // STYLE (MSB = 0)
  if (msb === 0) {
    let bankType: KorgSetBankType = 'user';
    let bankIndex = 1;
    if (family === 'pa5x') {
      if (lsb >= 112) {
        bankType = 'direct';
        bankIndex = lsb - 111;
      } else if (lsb >= 96) {
        bankType = 'user';
        bankIndex = lsb - 95;
      } else if (lsb >= 20 && lsb <= 35) {
        bankType = 'favorite';
        bankIndex = lsb - 19;
      } else {
        bankType = 'factory';
        bankIndex = lsb + 1;
      }
    } else if (family === 'pa4x_family') {
      if (lsb >= 48 && lsb <= 63) {
        bankType = 'direct';
        bankIndex = lsb - 47;
      } else if (lsb >= 32 && lsb <= 47) {
        bankType = 'user';
        bankIndex = lsb - 31;
      } else if (lsb >= 16 && lsb <= 31) {
        bankType = 'favorite';
        bankIndex = lsb - 15;
      } else {
        bankType = 'factory';
        bankIndex = lsb + 1;
      }
    } else {
      if (lsb >= 64) {
        bankType = 'user';
        bankIndex = lsb - 63;
      } else if (lsb >= 32 && lsb <= 47) {
        bankType = 'favorite';
        bankIndex = lsb - 31;
      } else {
        bankType = 'factory';
        bankIndex = lsb + 1;
      }
    }
    bankIndex = Math.max(1, Math.min(16, bankIndex));
    return {
      category: 'style',
      bankType,
      bankIndex,
      bankLabel: formatBankTypeLabel(bankType, bankIndex),
      slotIndex,
      formulaLabel: `${modelTag} STY · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  // KEYBOARD SET / PERFORMANCE (MSB = 1)
  if (msb === 1) {
    const category: KorgSetItemCategory =
      family === 'pa3x' || family === 'pa_classic' ? 'performance' : 'kbdset';
    let bankType: KorgSetBankType = 'user';
    let bankIndex = 1;
    if (family === 'pa5x') {
      if (lsb >= 112) {
        bankType = 'direct';
        bankIndex = lsb - 111;
      } else if (lsb >= 96) {
        bankType = 'user';
        bankIndex = lsb - 95;
      } else if (lsb >= 64 && lsb <= 79) {
        bankType = 'favorite';
        bankIndex = lsb - 63;
      } else {
        bankType = 'factory';
        bankIndex = lsb + 1;
      }
    } else if (family === 'pa4x_family') {
      if (lsb >= 48 && lsb <= 63) {
        bankType = 'direct';
        bankIndex = lsb - 47;
      } else if (lsb >= 32 && lsb <= 47) {
        bankType = 'favorite';
        bankIndex = lsb - 31;
      } else if (lsb >= 64) {
        bankType = 'factory';
        bankIndex = lsb - 63;
      } else {
        bankType = 'user';
        bankIndex = lsb + 1;
      }
    } else {
      if (lsb >= 32) {
        bankType = 'factory';
        bankIndex = lsb - 31;
      } else if (lsb >= 16) {
        bankType = 'favorite';
        bankIndex = lsb - 15;
      } else {
        bankType = 'user';
        bankIndex = lsb + 1;
      }
    }
    bankIndex = Math.max(1, Math.min(16, bankIndex));
    const catTag = category === 'kbdset' ? 'KBDSET' : 'PRF';
    return {
      category,
      bankType,
      bankIndex,
      bankLabel: formatBankTypeLabel(bankType, bankIndex),
      slotIndex,
      formulaLabel: `${modelTag} ${catTag} · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
    };
  }

  // DRUM KIT (MSB = 120)
  if (msb === 120) {
    const bankIndex =
      family === 'pa5x'
        ? Math.max(1, Math.min(8, lsb - 95))
        : Math.max(1, Math.min(8, lsb - 63));
    return {
      category: 'sound',
      bankType: 'dk',
      bankIndex,
      bankLabel: formatBankTypeLabel('dk', bankIndex),
      slotIndex,
      formulaLabel: `${modelTag} DK · MSB 120 / LSB ${lsb} / PC ${pc}`,
    };
  }

  // SOUND (MSB = 121 or fallback)
  let bankType: KorgSetBankType = 'factory';
  let bankIndex = 1;
  if (family === 'pa5x') {
    if (lsb >= 96) {
      bankType = 'user';
      bankIndex = lsb - 95;
    } else if (lsb >= 80) {
      bankType = 'favorite';
      bankIndex = lsb - 79;
    } else {
      bankType = 'factory';
      bankIndex = Math.max(1, lsb);
    }
  } else if (family === 'pa4x_family') {
    if (lsb >= 80) {
      bankType = 'favorite';
      bankIndex = lsb - 79;
    } else if (lsb >= 64) {
      bankType = 'user';
      bankIndex = lsb - 63;
    } else {
      bankType = 'factory';
      bankIndex = Math.max(1, lsb + (modelId === 'pa1000' || modelId === 'pa700' ? 0 : 1));
    }
  } else if (family === 'pa_classic') {
    if (lsb >= 80) {
      bankType = 'favorite';
      bankIndex = lsb - 79;
    } else if (lsb >= 64) {
      bankType = 'user';
      bankIndex = lsb - 63;
    } else {
      bankType = 'factory';
      bankIndex = lsb + 1;
    }
  } else {
    if (lsb >= 96) {
      bankType = 'favorite';
      bankIndex = lsb - 95;
    } else if (lsb >= 64) {
      bankType = 'user';
      bankIndex = lsb - 63;
    } else {
      bankType = 'factory';
      bankIndex = lsb + 1;
    }
  }
  bankIndex = Math.max(1, Math.min(16, bankIndex));
  return {
    category: 'sound',
    bankType,
    bankIndex,
    bankLabel: formatBankTypeLabel(bankType, bankIndex),
    slotIndex,
    formulaLabel: `${modelTag} SND · MSB ${msb} / LSB ${lsb} / PC ${pc}`,
  };
}

/**
 * Builds the complete sequential SysEx scan queue for the chosen model:
 * - Styles: Factory + User 01..16 + Favorite 01..16 (Slots 1..32 each)
 * - KbdSets / Performances: Factory + User 01..16 + Favorite 01..16 (Slots 1..32 each)
 * - Sounds: Factory + User 01..16 + Favorite 01..12 (Slots 1..32 each)
 */
export function buildFullKorgScanQueue(
  modelId: KorgTargetModelId,
  scope: LiveScanScope = 'all'
): LiveScanQueueItem[] {
  const spec = getKorgModelParserSpec(modelId);
  const perfCategory: KorgSetItemCategory = spec.supportsKbdSet ? 'kbdset' : 'performance';
  const maxUser = Math.max(1, spec.maxUserBanks || 16);
  const maxFav = Math.max(1, spec.maxFavoriteBanks || 12);
  const queue: LiveScanQueueItem[] = [];

  const pushBank = (
    category: KorgSetItemCategory,
    bankType: KorgSetBankType,
    bankCount: number
  ) => {
    for (let b = 1; b <= bankCount; b++) {
      for (let slot = 1; slot <= 32; slot++) {
        const addr = calculateKorgModelMidiAddress(modelId, category, bankType, b, slot);
        queue.push({
          category,
          bankType,
          bankIndex: b,
          slotIndex: slot,
          msb: addr.msb,
          lsb: addr.lsb,
          pc: addr.pc,
          bankLabel: formatBankTypeLabel(bankType, b),
          formulaLabel: addr.formulaLabel,
        });
      }
    }
  };

  if (scope === 'all' || scope === 'styles' || scope === 'user_fav') {
    if (scope !== 'user_fav') pushBank('style', 'factory', 8);
    pushBank('style', 'user', maxUser);
    pushBank('style', 'favorite', maxFav);
  }

  if (scope === 'all' || scope === 'kbdsets' || scope === 'user_fav') {
    if (scope !== 'user_fav') pushBank(perfCategory, 'factory', 8);
    pushBank(perfCategory, 'user', maxUser);
    pushBank(perfCategory, 'favorite', maxFav);
  }

  if (scope === 'all' || scope === 'sounds' || scope === 'user_fav') {
    if (scope !== 'user_fav') pushBank('sound', 'factory', 8);
    pushBank('sound', 'user', maxUser);
    pushBank('sound', 'favorite', maxFav);
  }

  return queue;
}

class KorgLiveSysexScannerService {
  private modelId: KorgTargetModelId = 'pa4x';
  private scanScope: LiveScanScope = 'all';
  private autoSyncOnConnect: boolean = false;
  private isScanning: boolean = false;
  private isPaused: boolean = false;
  private queue: LiveScanQueueItem[] = [];
  private currentIndex: number = 0;
  private scanTimer: number | null = null;
  private receivedSysExCount: number = 0;
  private lastDispatched: LiveScanQueueItem | null = null;
  private lastError: string | null = null;
  private detectedHardwareModel: string | null = null;
  private lastAutoDetection: KorgAutoDetectionInfo | null = null;
  private lastAppliedSummary: LiveSysexSyncSnapshot['lastAppliedSummary'] = null;
  private itemsByModel = new Map<KorgTargetModelId, Map<string, KorgLiveSyncedItem>>();
  private activeStyle: LiveActiveHighlight | null = null;
  private activeSoundOrKbdSet: LiveActiveHighlight | null = null;
  private subscribers = new Set<(snap: LiveSysexSyncSnapshot) => void>();
  private initialized: boolean = false;
  private wasConnected: boolean = false;
  private unsubRaw: (() => void) | null = null;
  private unsubCaptured: (() => void) | null = null;
  private unsubState: (() => void) | null = null;

  constructor() {
    this.loadFromStorage();
  }

  private applyAutoDetectedModel(
    modelId: KorgTargetModelId,
    source: KorgAutoDetectionSource
  ) {
    const label = KORG_MODEL_DISPLAY_LABELS[modelId] || modelId.toUpperCase();
    const smartModelId = korgTargetModelToSmartModelId(modelId);
    const alreadySame =
      this.lastAutoDetection?.modelId === modelId &&
      this.lastAutoDetection?.source === source &&
      this.modelId === modelId;

    this.modelId = modelId;
    this.detectedHardwareModel = label;
    this.lastAutoDetection = {
      modelId,
      smartModelId,
      label,
      source,
      timestamp: Date.now(),
    };

    if (!alreadySame) {
      try {
        window.dispatchEvent(
          new CustomEvent('korg-auto-detected-model', {
            detail: this.lastAutoDetection,
          })
        );
      } catch {}
    }
    this.notify();
  }

  private probeConnectedHardwarePort() {
    if (!hasRealHardwareMidiOutput()) return;
    const selectedName = midiEngine.getSelectedOutputName();
    const fromSelected = detectKorgModelFromPortName(selectedName);
    if (fromSelected) {
      this.applyAutoDetectedModel(fromSelected, 'usb_port_name');
    } else {
      const outputs = midiEngine.getOutputs();
      for (const out of outputs) {
        const hit = detectKorgModelFromPortName(out.name);
        if (hit) {
          this.applyAutoDetectedModel(hit, 'usb_port_name');
          break;
        }
      }
    }
    if (midiEngine.isSysExEnabled()) {
      midiEngine.sendRaw(
        [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7],
        'Universal Device Inquiry (Auto-Detect)',
        'sysex'
      );
    }
  }

  /**
   * Starts global plug-and-play Korg model auto-detection across the whole app.
   * Ignores virtual iPhone/CoreMIDI/Bluetooth ports and NEVER alters MIDI channels.
   */
  public startGlobalAutoDetector() {
    this.ensureListeners();
    if (hasRealHardwareMidiOutput()) {
      this.probeConnectedHardwarePort();
    }
  }

  /**
   * Manually sends F0 7E 7F 06 01 F7 (Universal Device Inquiry) to re-detect the keyboard.
   */
  public sendDeviceInquiryNow(): { sent: boolean; detectedFromPort: KorgTargetModelId | null } {
    this.ensureListeners();
    if (!hasRealHardwareMidiOutput()) {
      return { sent: false, detectedFromPort: null };
    }
    const fromPort = detectKorgModelFromPortName(midiEngine.getSelectedOutputName());
    if (fromPort) {
      this.applyAutoDetectedModel(fromPort, 'usb_port_name');
    }
    const sent = midiEngine.isSysExEnabled();
    if (sent) {
      midiEngine.sendRaw(
        [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7],
        'Universal Device Inquiry (Identity Request)',
        'sysex'
      );
    }
    return { sent, detectedFromPort: fromPort };
  }

  private ensureListeners() {
    if (this.initialized) return;
    this.initialized = true;
    this.wasConnected = hasRealHardwareMidiOutput();

    this.unsubRaw = midiEngine.subscribeRawMidiIn((bytes) => {
      if (bytes.length >= 6 && bytes[0] === 0xf0) {
        this.handleIncomingSysEx(bytes);
      }
    });

    this.unsubCaptured = midiEngine.subscribeCapturedMidi((event) => {
      if (event.kind === 'program_change') {
        this.handleIncomingProgramChange(event);
      }
    });

    this.unsubState = midiEngine.subscribeState(() => {
      const nowRealHardware = hasRealHardwareMidiOutput();
      const justConnected = !this.wasConnected && nowRealHardware;
      this.wasConnected = nowRealHardware;
      if (justConnected) {
        // Auto-detect model from USB port name + Universal Device Inquiry F0 7E 7F 06 01 F7
        this.probeConnectedHardwarePort();
        if (this.autoSyncOnConnect && !this.isScanning) {
          void this.startFullSync(this.modelId, this.scanScope);
        }
      }
      this.notify();
    });
  }

  private getModelMap(modelId: KorgTargetModelId): Map<string, KorgLiveSyncedItem> {
    let m = this.itemsByModel.get(modelId);
    if (!m) {
      m = new Map<string, KorgLiveSyncedItem>();
      this.itemsByModel.set(modelId, m);
    }
    return m;
  }

  private loadFromStorage() {
    try {
      const autoRaw = localStorage.getItem(STORAGE_KEY_AUTOSYNC);
      this.autoSyncOnConnect = autoRaw === '1';
      const raw = localStorage.getItem(STORAGE_KEY_ITEMS);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, KorgLiveSyncedItem[]>;
      if (parsed && typeof parsed === 'object') {
        Object.entries(parsed).forEach(([mId, arr]) => {
          if (!Array.isArray(arr)) return;
          const map = this.getModelMap(mId as KorgTargetModelId);
          arr.forEach((item) => {
            if (item && item.id) map.set(item.id, item);
          });
        });
      }
    } catch {}
  }

  private saveTimer: number | null = null;
  private scheduleSaveToStorage() {
    if (this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      try {
        const obj: Record<string, KorgLiveSyncedItem[]> = {};
        this.itemsByModel.forEach((map, mId) => {
          obj[mId] = Array.from(map.values());
        });
        localStorage.setItem(STORAGE_KEY_ITEMS, JSON.stringify(obj));
      } catch {}
    }, 350);
  }

  public setModelId(modelId: KorgTargetModelId) {
    this.modelId = modelId;
    this.notify();
  }

  public setScanScope(scope: LiveScanScope) {
    this.scanScope = scope;
    this.notify();
  }

  public setAutoSyncOnConnect(enabled: boolean) {
    this.autoSyncOnConnect = enabled;
    try {
      localStorage.setItem(STORAGE_KEY_AUTOSYNC, enabled ? '1' : '0');
    } catch {}
    this.notify();
  }

  public subscribe(cb: (snap: LiveSysexSyncSnapshot) => void): () => void {
    this.ensureListeners();
    this.subscribers.add(cb);
    cb(this.getSnapshot());
    return () => {
      this.subscribers.delete(cb);
    };
  }

  public dispose() {
    this.stopScan();
    this.unsubRaw?.();
    this.unsubCaptured?.();
    this.unsubState?.();
    this.unsubRaw = null;
    this.unsubCaptured = null;
    this.unsubState = null;
    this.initialized = false;
  }

  public getSnapshot(): LiveSysexSyncSnapshot {
    const map = this.getModelMap(this.modelId);
    const items = Array.from(map.values()).sort((a, b) => {
      const catOrder = (c: KorgSetItemCategory) =>
        c === 'style' ? 0 : c === 'kbdset' || c === 'performance' ? 1 : 2;
      const bankOrder = (t: KorgSetBankType) =>
        t === 'user' ? 0 : t === 'favorite' ? 1 : t === 'direct' ? 2 : t === 'factory' ? 3 : 4;
      return (
        catOrder(a.category) - catOrder(b.category) ||
        bankOrder(a.bankType) - bankOrder(b.bankType) ||
        a.bankIndex - b.bankIndex ||
        a.slotIndex - b.slotIndex
      );
    });
    const totalQueue = this.queue.length;
    const percent =
      totalQueue > 0 ? Math.min(100, Math.round((this.currentIndex / totalQueue) * 100)) : 0;
    const cur = this.queue[Math.min(this.currentIndex, Math.max(0, totalQueue - 1))];
    const currentTargetLabel = cur
      ? `${cur.category.toUpperCase()} · ${cur.bankLabel} · Slot ${String(cur.slotIndex).padStart(2, '0')}/32`
      : '';

    const isConnected = midiEngine.hasConnectedOutput();
    const selectedOutputName = midiEngine.getSelectedOutputName() || '';
    const isVirtualPortActive = isConnected && isVirtualAppleMidiPort(selectedOutputName);

    return {
      modelId: this.modelId,
      isScanning: this.isScanning,
      isPaused: this.isPaused,
      scanScope: this.scanScope,
      autoSyncOnConnect: this.autoSyncOnConnect,
      currentIndex: this.currentIndex,
      totalQueue,
      percent,
      receivedSysExCount: this.receivedSysExCount,
      capturedNamesCount: items.length,
      currentTargetLabel,
      lastError: this.lastError,
      items,
      activeStyle: this.activeStyle,
      activeSoundOrKbdSet: this.activeSoundOrKbdSet,
      detectedHardwareModel: this.detectedHardwareModel,
      lastAutoDetection: this.lastAutoDetection,
      sysexEnabled: midiEngine.isSysExEnabled(),
      isConnected,
      selectedOutputName,
      isVirtualPortActive,
      lastAppliedSummary: this.lastAppliedSummary,
    };
  }

  private notify() {
    const snap = this.getSnapshot();
    this.subscribers.forEach((cb) => {
      try {
        cb(snap);
      } catch {}
    });
  }

  public clearModelInventory(modelId: KorgTargetModelId = this.modelId) {
    this.getModelMap(modelId).clear();
    this.activeStyle = null;
    this.activeSoundOrKbdSet = null;
    this.receivedSysExCount = 0;
    this.scheduleSaveToStorage();
    this.notify();
  }

  public async startFullSync(
    modelId: KorgTargetModelId = this.modelId,
    scope: LiveScanScope = this.scanScope
  ): Promise<void> {
    this.ensureListeners();
    this.modelId = modelId;
    this.scanScope = scope;
    this.lastError = null;

    // Ensure Web MIDI is initialized with { sysex: true }
    if (!midiEngine.hasConnectedOutput() || !midiEngine.isSysExEnabled()) {
      const initRes = await midiEngine.initialize();
      if (!initRes.success) {
        this.lastError = initRes.error || 'تعذر تفعيل اتصال MIDI SysEx.';
        this.notify();
        return;
      }
      if (!initRes.sysex) {
        this.lastError =
          'متصفحك رفض إذن SysEx. اسمح بصلاحية SysEx لإجراء المسح الشامل للأورغ.';
        this.notify();
        return;
      }
    }

    if (!midiEngine.hasConnectedOutput()) {
      this.lastError = 'لا يوجد أورغ متصل بكابل MIDI حالياً. قم بتوصيل الكابل ثم اضغط Full Sync.';
      this.notify();
      return;
    }

    this.stopScanTimer();
    this.queue = buildFullKorgScanQueue(modelId, scope);
    this.currentIndex = 0;
    this.isScanning = true;
    this.isPaused = false;

    // Kick off with Universal Device Inquiry
    midiEngine.sendRaw([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7], 'Korg Device Inquiry', 'sysex');
    this.notify();

    this.scheduleNextRequest(REQUEST_INTERVAL_MS);
  }

  public togglePause() {
    if (!this.isScanning) return;
    this.isPaused = !this.isPaused;
    if (this.isPaused) {
      this.stopScanTimer();
    } else {
      this.scheduleNextRequest(REQUEST_INTERVAL_MS);
    }
    this.notify();
  }

  public stopScan() {
    this.stopScanTimer();
    this.isScanning = false;
    this.isPaused = false;
    this.lastDispatched = null;
    this.notify();
  }

  private stopScanTimer() {
    if (this.scanTimer !== null) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
  }

  private scheduleNextRequest(delayMs: number) {
    this.stopScanTimer();
    if (!this.isScanning || this.isPaused) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.dispatchNextQueueItem();
    }, delayMs);
  }

  private dispatchNextQueueItem() {
    if (!this.isScanning || this.isPaused) return;
    if (this.currentIndex >= this.queue.length) {
      this.isScanning = false;
      this.isPaused = false;
      this.lastDispatched = null;
      if (this.getModelMap(this.modelId).size > 0) {
        this.applyScannedItemsToStagePads(this.modelId);
      } else {
        this.notify();
      }
      return;
    }

    const req = this.queue[this.currentIndex];
    this.lastDispatched = req;
    const deviceId = KORG_DEVICE_IDS[this.modelId] ?? 0x6e;
    const catCode = KORG_CATEGORY_REQUEST_CODE[req.category] ?? 0x01;

    // Sequential Korg SysEx Parameter/Name Inquiry Request (strictly paced at 30ms)
    // Format: F0 42 30 <modelId> 1C <catCode> <msb> <lsb> <pc> F7
    const frame = [
      0xf0,
      0x42,
      0x30,
      deviceId,
      0x1c,
      catCode,
      req.msb & 0x7f,
      req.lsb & 0x7f,
      req.pc & 0x7f,
      0xf7,
    ];
    midiEngine.sendRaw(
      frame,
      `[Full Sync] ${req.category.toUpperCase()} ${req.bankLabel} Slot ${String(req.slotIndex).padStart(2, '0')}/32`,
      'sysex'
    );

    this.currentIndex++;
    if (this.currentIndex % 4 === 0 || this.currentIndex >= this.queue.length) {
      this.notify();
    }
    this.scheduleNextRequest(REQUEST_INTERVAL_MS);
  }

  private handleIncomingSysEx(bytes: number[]) {
    const parsed = parseIncomingKorgSysExResponse(bytes);
    if (!parsed.isKorg) return;

    this.receivedSysExCount++;
    if (parsed.detectedModelId) {
      this.applyAutoDetectedModel(
        parsed.detectedModelId,
        parsed.isDeviceInquiryReply ? 'sysex_inquiry' : 'sysex_packet'
      );
    } else if (parsed.detectedModelHint) {
      this.detectedHardwareModel = parsed.detectedModelHint;
    }
    if (parsed.isDeviceInquiryReply) {
      this.notify();
      return;
    }

    if (!parsed.unpackedName) {
      if (this.receivedSysExCount % 8 === 0) this.notify();
      return;
    }

    // Correlate incoming SysEx name with embedded coordinates OR last dispatched queue request
    let targetCategory: KorgSetItemCategory;
    let targetBankType: KorgSetBankType;
    let targetBankIndex: number;
    let targetSlotIndex: number;
    let targetMsb: number;
    let targetLsb: number;
    let targetPc: number;
    let formulaLabel: string;

    if (
      parsed.embeddedMsb !== null &&
      parsed.embeddedLsb !== null &&
      parsed.embeddedPc !== null
    ) {
      const rev = reverseLookupKorgMidiAddress(
        this.modelId,
        parsed.embeddedMsb,
        parsed.embeddedLsb,
        parsed.embeddedPc
      );
      targetCategory = parsed.embeddedCategory || rev.category;
      targetBankType = rev.bankType;
      targetBankIndex = rev.bankIndex;
      targetSlotIndex = rev.slotIndex;
      targetMsb = parsed.embeddedMsb;
      targetLsb = parsed.embeddedLsb;
      targetPc = parsed.embeddedPc;
      formulaLabel = rev.formulaLabel;
    } else if (this.lastDispatched) {
      targetCategory = this.lastDispatched.category;
      targetBankType = this.lastDispatched.bankType;
      targetBankIndex = this.lastDispatched.bankIndex;
      targetSlotIndex = this.lastDispatched.slotIndex;
      targetMsb = this.lastDispatched.msb;
      targetLsb = this.lastDispatched.lsb;
      targetPc = this.lastDispatched.pc;
      formulaLabel = this.lastDispatched.formulaLabel;
    } else {
      return;
    }

    const bankLabel = formatBankTypeLabel(targetBankType, targetBankIndex);
    const id = `${this.modelId}:${targetCategory}:${targetBankType}:${targetBankIndex}:${targetSlotIndex}`;
    const rawHexPreview = bytes
      .slice(0, 18)
      .map((b) => (b & 0xff).toString(16).padStart(2, '0').toUpperCase())
      .join(' ');

    const item: KorgLiveSyncedItem = {
      id,
      modelId: this.modelId,
      category: targetCategory,
      bankType: targetBankType,
      bankIndex: targetBankIndex,
      bankLabel,
      slotIndex: targetSlotIndex,
      name: parsed.unpackedName,
      msb: targetMsb,
      lsb: targetLsb,
      pc: targetPc,
      formulaLabel,
      source: 'sysex_scan',
      updatedAt: Date.now(),
      rawHexPreview,
    };

    this.getModelMap(this.modelId).set(id, item);
    this.scheduleSaveToStorage();

    // Two-Way Live Sync: if not actively bulk-scanning, highlight immediately as hardware change
    if (!this.isScanning) {
      const highlight: LiveActiveHighlight = {
        category: targetCategory,
        itemId: id,
        name: item.name,
        bankLabel,
        bankType: targetBankType,
        bankIndex: targetBankIndex,
        slotIndex: targetSlotIndex,
        msb: targetMsb,
        lsb: targetLsb,
        pc: targetPc,
        direction: 'korg_to_phone',
        timestamp: Date.now(),
        channel: targetCategory === 'sound' ? (midiEngine.getChannels().upper1 || 1) : 16,
      };
      if (targetCategory === 'style') {
        this.activeStyle = highlight;
      } else {
        this.activeSoundOrKbdSet = highlight;
      }
    }

    this.notify();
  }

  /**
   * Two-Way Live Sync (Keyboard -> Phone):
   * When the player selects any Style, Keyboard Set, Performance, or Sound on the keyboard,
   * immediately find/highlight it in the phone UI with full name, bank, slot (1..32), and MSB/LSB/PC.
   */
  private handleIncomingProgramChange(event: CapturedMidiEvent) {
    const rev = reverseLookupKorgMidiAddress(
      this.modelId,
      event.msb,
      event.lsb,
      event.pc
    );
    const map = this.getModelMap(this.modelId);
    const exactMatch = Array.from(map.values()).find(
      (it) => it.msb === event.msb && it.lsb === event.lsb && it.pc === event.pc
    );

    const displayName =
      exactMatch?.name ||
      event.resolvedName ||
      `${rev.category.toUpperCase()} #${rev.slotIndex}`;

    // Also auto-save hardware capture if the player switched to an unscanned slot
    if (!exactMatch && event.resolvedName) {
      const id = `${this.modelId}:${rev.category}:${rev.bankType}:${rev.bankIndex}:${rev.slotIndex}`;
      map.set(id, {
        id,
        modelId: this.modelId,
        category: rev.category,
        bankType: rev.bankType,
        bankIndex: rev.bankIndex,
        bankLabel: rev.bankLabel,
        slotIndex: rev.slotIndex,
        name: displayName,
        msb: event.msb,
        lsb: event.lsb,
        pc: event.pc,
        formulaLabel: rev.formulaLabel,
        source: 'live_capture',
        updatedAt: Date.now(),
      });
      this.scheduleSaveToStorage();
    }

    const highlight: LiveActiveHighlight = {
      category: exactMatch?.category || rev.category,
      itemId:
        exactMatch?.id ||
        `${this.modelId}:${rev.category}:${rev.bankType}:${rev.bankIndex}:${rev.slotIndex}`,
      name: displayName,
      bankLabel: exactMatch?.bankLabel || rev.bankLabel,
      bankType: exactMatch?.bankType || rev.bankType,
      bankIndex: exactMatch?.bankIndex || rev.bankIndex,
      slotIndex: exactMatch?.slotIndex || rev.slotIndex,
      msb: event.msb,
      lsb: event.lsb,
      pc: event.pc,
      direction: 'korg_to_phone',
      timestamp: Date.now(),
      channel: event.channel,
    };

    if (highlight.category === 'style') {
      this.activeStyle = highlight;
    } else {
      this.activeSoundOrKbdSet = highlight;
    }
    this.notify();
  }

  /**
   * Two-Way Live Sync (Phone -> Keyboard):
   * Sends the exact MSB/LSB/PC coordinates immediately without touching any MIDI channel settings.
   */
  public triggerItemToKeyboard(item: KorgLiveSyncedItem) {
    const existingChannels = midiEngine.getChannels();
    let usedChannel = 16;

    if (item.category === 'style') {
      usedChannel = 16;
      midiEngine.sendStyleSelect(item.msb, item.lsb, item.pc, item.name, {
        singleNumberOnly: false,
        forceCh16: true,
      });
    } else if (item.category === 'kbdset' || item.category === 'performance') {
      usedChannel = existingChannels.arranger || 16;
      midiEngine.sendCapturedVoiceOrdered(
        usedChannel,
        item.msb,
        item.lsb,
        item.pc,
        item.name
      );
    } else {
      usedChannel = existingChannels.upper1 || 1;
      midiEngine.sendCapturedVoiceOrdered(
        usedChannel,
        item.msb,
        item.lsb,
        item.pc,
        item.name
      );
    }

    const highlight: LiveActiveHighlight = {
      category: item.category,
      itemId: item.id,
      name: item.name,
      bankLabel: item.bankLabel,
      bankType: item.bankType,
      bankIndex: item.bankIndex,
      slotIndex: item.slotIndex,
      msb: item.msb,
      lsb: item.lsb,
      pc: item.pc,
      direction: 'phone_to_korg',
      timestamp: Date.now(),
      channel: usedChannel,
    };

    if (item.category === 'style') {
      this.activeStyle = highlight;
    } else {
      this.activeSoundOrKbdSet = highlight;
    }
    this.notify();
  }

  /**
   * Populates the Stage Screen colored pad grid directly from scanned SysEx items:
   * - Sounds / KbdSets / Performances -> B1..B13 (pages 1..13, overflowing into U1..U3)
   *   with each distinct bank preserving its exact USER / FAVORITE / FACTORY order and 1..32 slots.
   * - Styles -> STY B1..B8 (pages 1..8, 8 pads per bank) in strict bank order.
   * Stores true MSB / LSB / PC coordinates on every pad without touching any MIDI channel settings.
   */
  public applyScannedItemsToStagePads(
    modelId: KorgTargetModelId = this.modelId
  ): StagePadApplyResult {
    const map = this.getModelMap(modelId);
    const allItems = Array.from(map.values());
    if (allItems.length === 0) {
      return { soundsApplied: 0, stylesApplied: 0, banksTouched: [] };
    }

    const bankOrder = (t: KorgSetBankType) =>
      t === 'user' ? 0 : t === 'favorite' ? 1 : t === 'direct' ? 2 : t === 'factory' ? 3 : 4;
    const catPriority = (c: KorgSetItemCategory) =>
      c === 'kbdset' || c === 'performance' ? 0 : 1;

    const existingChannels = midiEngine.getChannels();
    const soundChannel = existingChannels.upper1 || 1;
    const kbdSetChannel = existingChannels.arranger || 16;

    const scannedSoundItems = allItems
      .filter((it) => it.category !== 'style')
      .sort(
        (a, b) =>
          catPriority(a.category) - catPriority(b.category) ||
          bankOrder(a.bankType) - bankOrder(b.bankType) ||
          a.bankIndex - b.bankIndex ||
          a.slotIndex - b.slotIndex
      );

    const scannedStyleItems = allItems
      .filter((it) => it.category === 'style')
      .sort(
        (a, b) =>
          bankOrder(a.bankType) - bankOrder(b.bankType) ||
          a.bankIndex - b.bankIndex ||
          a.slotIndex - b.slotIndex
      );

    const banksTouched = new Set<string>();
    let soundsApplied = 0;
    let stylesApplied = 0;

    // 1. Update Stage Screen Sound Banks (B1..B13, overflow to U1..U3)
    const defaultColors = ['purple', 'cyan', 'emerald', 'orange', 'blue', 'red', 'pink', 'gold'];
    let soundPads: any[] = [];
    try {
      const savedSounds = localStorage.getItem(STAGE_SOUNDS_STORAGE_KEY);
      if (savedSounds) {
        const parsed = JSON.parse(savedSounds);
        if (Array.isArray(parsed)) soundPads = parsed.map((p) => ({ ...p }));
      }
    } catch {}

    const soundPadIndexByKey = new Map<string, number>();
    soundPads.forEach((p, idx) => {
      if (typeof p?.page === 'number' && typeof p?.slotIndex === 'number') {
        soundPadIndexByKey.set(`${p.page}:${p.slotIndex}`, idx);
      }
    });

    if (scannedSoundItems.length > 0) {
      // Group sound items by distinct (category, bankType, bankIndex) preserving USER -> FAVORITE -> FACTORY order
      const groupedSoundBanks: Array<{ bankLabel: string; items: KorgLiveSyncedItem[] }> = [];
      const bankGroupLookup = new Map<string, number>();

      for (const item of scannedSoundItems) {
        const groupKey = `${item.category === 'sound' ? 'snd' : 'kbd'}:${item.bankType}:${item.bankIndex}`;
        let groupIdx = bankGroupLookup.get(groupKey);
        if (groupIdx === undefined) {
          groupIdx = groupedSoundBanks.length;
          bankGroupLookup.set(groupKey, groupIdx);
          groupedSoundBanks.push({ bankLabel: item.bankLabel, items: [] });
        }
        groupedSoundBanks[groupIdx].items.push(item);
      }

      groupedSoundBanks.slice(0, STAGE_SOUND_TOTAL_BANKS).forEach((group, bankPos) => {
        const stagePage = bankPos + 1; // B1..B13 (1..13), U1..U3 (14..16)
        const stageBankCode = stagePage <= 13 ? `B${stagePage}` : `U${stagePage - 13}`;
        banksTouched.add(`${stageBankCode} ← ${group.bankLabel}`);

        for (const item of group.items) {
          const slotIdx = Math.max(0, Math.min(STAGE_SOUNDS_PER_BANK - 1, item.slotIndex - 1));
          const key = `${stagePage}:${slotIdx}`;
          const targetChannel = item.category === 'sound' ? soundChannel : kbdSetChannel;
          const existingIdx = soundPadIndexByKey.get(key);
          const safeBankNumber = Math.max(0, Math.min(15, item.bankIndex - 1));
          const safePerfNumber = Math.max(1, Math.min(40, item.slotIndex));

          const patchFields = {
            name: item.name,
            bankName: item.bankLabel,
            msb: 1,
            lsb: safeBankNumber,
            pc: Math.max(0, Math.min(127, item.pc)),
            bankNumber: safeBankNumber,
            performanceNumber: safePerfNumber,
            channel: 16,
            isEmpty: false,
            // Exact real scanned MSB/LSB/PC coordinates used directly by KorgStageView sendSoundPadToKorg
            capturedRaw: {
              channel: targetChannel,
              msb: item.msb,
              lsb: item.lsb,
              pc: item.pc,
            },
          };

          if (existingIdx !== undefined) {
            soundPads[existingIdx] = {
              ...soundPads[existingIdx],
              ...patchFields,
            };
          } else {
            const newPad = {
              id: `snd_b${stagePage}_${slotIdx}`,
              slotIndex: slotIdx,
              page: stagePage,
              subPage: Math.floor(slotIdx / 8) + 1,
              type: 'sound',
              octave: 0,
              color: defaultColors[slotIdx % defaultColors.length],
              ...patchFields,
            };
            soundPadIndexByKey.set(key, soundPads.length);
            soundPads.push(newPad);
          }
          soundsApplied++;
        }
      });

      try {
        localStorage.setItem(STAGE_SOUNDS_STORAGE_KEY, JSON.stringify(soundPads));
      } catch {}
    }

    // 2. Update Stage Screen Style Banks (STY B1..B8, 8 pads per bank = 64 pads)
    let stylePads: any[] = [];
    try {
      const savedStyles = localStorage.getItem(STAGE_STYLES_STORAGE_KEY);
      if (savedStyles) {
        const parsed = JSON.parse(savedStyles);
        if (Array.isArray(parsed)) stylePads = parsed.map((p) => ({ ...p }));
      }
    } catch {}

    const stylePadIndexByKey = new Map<string, number>();
    stylePads.forEach((p, idx) => {
      if (typeof p?.page === 'number' && typeof p?.slotIndex === 'number') {
        stylePadIndexByKey.set(`${p.page}:${p.slotIndex}`, idx);
      }
    });

    if (scannedStyleItems.length > 0) {
      const maxStyleSlots = STAGE_STYLE_TOTAL_BANKS * STAGE_STYLES_PER_BANK;
      const toApply = scannedStyleItems.slice(0, maxStyleSlots);

      toApply.forEach((item, linearIdx) => {
        const stagePage = Math.floor(linearIdx / STAGE_STYLES_PER_BANK) + 1;
        const slotIdx = linearIdx % STAGE_STYLES_PER_BANK;
        const key = `${stagePage}:${slotIdx}`;
        banksTouched.add(`STY B${stagePage}`);

        const patchFields = {
          name: item.name,
          bankName: item.bankLabel,
          messageType: 'bank_pc' as const,
          msb: Math.max(0, Math.min(127, item.msb)),
          lsb: Math.max(0, Math.min(127, item.lsb)),
          pc: Math.max(0, Math.min(127, item.pc)),
          isEmpty: false,
        };

        const existingIdx = stylePadIndexByKey.get(key);
        if (existingIdx !== undefined) {
          stylePads[existingIdx] = {
            ...stylePads[existingIdx],
            ...patchFields,
          };
        } else {
          const newPad = {
            id: `sty_b${stagePage}_${slotIdx}`,
            slotIndex: slotIdx,
            page: stagePage,
            type: 'style',
            color: defaultColors[slotIdx % defaultColors.length],
            ...patchFields,
          };
          stylePadIndexByKey.set(key, stylePads.length);
          stylePads.push(newPad);
        }
        stylesApplied++;
      });

      try {
        localStorage.setItem(STAGE_STYLES_STORAGE_KEY, JSON.stringify(stylePads));
      } catch {}
    }

    const banksList = Array.from(banksTouched);
    this.lastAppliedSummary = {
      soundsApplied,
      stylesApplied,
      banksTouched: banksList,
      appliedAt: Date.now(),
    };

    try {
      window.dispatchEvent(
        new CustomEvent('korg-live-sysex-pads-applied', {
          detail: {
            modelId,
            sounds: soundsApplied > 0 ? soundPads : null,
            styles: stylesApplied > 0 ? stylePads : null,
            soundsApplied,
            stylesApplied,
            banksTouched: banksList,
          },
        })
      );
    } catch {}

    this.notify();
    return { soundsApplied, stylesApplied, banksTouched: banksList };
  }
}

export const korgLiveSysexScanner = new KorgLiveSysexScannerService();
