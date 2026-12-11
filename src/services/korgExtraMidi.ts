import { midiEngine } from './midiEngine';

export type KeyboardEngineMode = 'pa_series' | 'kronos';
export const KEYBOARD_MODE_STORAGE_KEY = 'korg_stage_keyboard_mode_v1';

export type PitchBendRangeSemitones = 2 | 5 | 12;
export const PITCH_BEND_RANGE_STORAGE_KEY = 'korg_pitch_bend_range_v1';

/**
 * Sends KORG Kronos / M3 / Triton Program / Combi selection directly on MIDI Channel 1 (Global):
 *   CC#0 (MSB) = 0, CC#32 (LSB) = bankIndex (0..15), Program Change = pad - 1
 */
export function sendKronosProgramSelect(
  bankIndex: number,
  padNumber1Based: number,
  label?: string
): void {
  midiEngine.clearPendingSoundQueues();
  const safeBank = Math.max(0, Math.min(127, Math.round(bankIndex)));
  const safePad = Math.max(1, Math.min(128, Math.round(padNumber1Based)));
  const pc = (safePad - 1) & 0x7f;
  const tag = label || `Bank ${safeBank} · #${safePad}`;

  midiEngine.sendRaw([0xb0, 0x00, 0x00], `[Ch 1 Global] Synth Bank MSB=0 (${tag})`, 'cc', 1);
  midiEngine.sendRaw([0xb0, 0x20, safeBank & 0x7f], `[Ch 1 Global] Synth Bank LSB=${safeBank} (${tag})`, 'cc', 1);
  midiEngine.sendRaw([0xc0, pc], `[Ch 1 Global] Synth Prog/Combi PC=${pc} (${tag})`, 'pc', 1);
}

/**
 * Sends standard MIDI RPN Pitch Bend Sensitivity on Channel 1:
 *   CC 101 = 0 (RPN MSB), CC 100 = 0 (RPN LSB), CC 6 = range semitones, CC 38 = 0 cents
 */
export function sendPitchBendSensitivityRpn(rangeSemitones: PitchBendRangeSemitones): void {
  const rangeByte = Math.max(0, Math.min(127, Math.round(rangeSemitones)));
  midiEngine.sendRaw([0xb0, 101, 0], `Pitch Bend RPN MSB=0 (±${rangeByte} ST)`, 'cc');
  midiEngine.sendRaw([0xb0, 100, 0], `Pitch Bend RPN LSB=0 (±${rangeByte} ST)`, 'cc');
  midiEngine.sendRaw([0xb0, 6, rangeByte], `Pitch Bend Sensitivity = ±${rangeByte} semitones`, 'cc');
  midiEngine.sendRaw([0xb0, 38, 0], `Pitch Bend Fine = 0 cents`, 'cc');
}

/**
 * Sends Breath Controller (CC #2) and Expression (CC #11) on MIDI Channel 1
 * to smoothly swell and sustain wind/string notes.
 */
export function sendBreathControllerCh1(value0To127: number, label?: string): void {
  const safeVal = Math.max(0, Math.min(127, Math.round(value0To127)));
  const tag = label || `CC2/CC11=${safeVal}`;
  midiEngine.sendRaw([0xb0, 2, safeVal], `Breath CC2=${safeVal} (${tag})`, 'cc');
  midiEngine.sendRaw([0xb0, 11, safeVal], `Expression CC11=${safeVal} (${tag})`, 'cc');
}

/**
 * Calculates standard KORG 7-bit checksum:
 * Sum of data bytes inverted by 0x7F: ((-sum) & 0x7F)
 */
export function calculateKorgChecksum(bytes: number[]): number {
  const sum = bytes.reduce((acc, b) => acc + (b & 0x7f), 0);
  return (-sum) & 0x7f;
}

/**
 * Builds KORG Pa Remote Control SysEx with verified 7-bit checksum:
 * Format 1: [F0, 42, 30, 00, 01, 4C, 00, buttonCode, 7F, checksum, F7]
 */
export function buildKorgPaRemoteButtonSysEx(buttonCode: number): number[] {
  const payload = [0x00, 0x01, 0x4c, 0x00, buttonCode & 0x7f, 0x7f];
  const chk = calculateKorgChecksum(payload);
  return [0xf0, 0x42, 0x30, ...payload, chk, 0xf7];
}

/**
 * Builds standard KORG Pa Remote Control SysEx (Command 0x4C):
 * Format 2: [F0, 42, 30, 4C, 00, buttonCode, 7F, checksum, F7]
 */
export function buildKorgPaDirectRemoteSysEx(buttonCode: number): number[] {
  const payload = [0x4c, 0x00, buttonCode & 0x7f, 0x7f];
  const chk = calculateKorgChecksum(payload);
  return [0xf0, 0x42, 0x30, ...payload, chk, 0xf7];
}

/**
 * Sends official Korg Pa Panel Switch SysEx messages ([0xF0, 0x42, 0x30, ... 0xF7])
 * for PAD 1, PAD 2, PAD 3, PAD 4, and PAD STOP directly without Program Change or Note On:
 * - PAD 1..4: Panel Switch SysEx (0x60 0x01 0x08 [0..3], 0x7E 0x00 [0x20..0x23], & 0x4C Remote Control w/ checksum)
 * - STOP:     Panel Switch Pad Stop SysEx (0x60 0x01 0x08 0x7F, 0x7E 0x00 0x24, & 0x4C Remote Control 0x05 w/ checksum)
 */
export function sendKorgHardwarePadTrigger(pad: 1 | 2 | 3 | 4 | 'stop'): void {
  if (pad === 'stop') {
    midiEngine.sendRaw(
      [0xf0, 0x42, 0x30, 0x60, 0x01, 0x08, 0x7f, 0x7f, 0xf7],
      'KORG Pa Panel Switch: Pad Stop (SysEx 60 01 08 7F)',
      'sysex'
    );
    midiEngine.sendRaw(
      [0xf0, 0x42, 0x30, 0x7e, 0x00, 0x24, 0x7f, 0xf7],
      'KORG Pa Arranger Switch: Pad Stop (SysEx 7E 00 24)',
      'sysex'
    );
    midiEngine.sendRaw(
      buildKorgPaRemoteButtonSysEx(0x05),
      'KORG Pa Remote Switch: Pad Stop (SysEx 00 01 4C)',
      'sysex'
    );
    midiEngine.sendRaw(
      buildKorgPaDirectRemoteSysEx(0x05),
      'KORG Pa Direct Remote Switch: Pad Stop (SysEx 4C 00)',
      'sysex'
    );
    return;
  }

  const padIdx = pad - 1; // 0, 1, 2, 3
  midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x60, 0x01, 0x08, padIdx, 0x7f, 0xf7],
    `KORG Pa Panel Switch: Pad ${pad} (SysEx 60 01 08 0${padIdx})`,
    'sysex'
  );
  midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x7e, 0x00, 0x20 + padIdx, 0x7f, 0xf7],
    `KORG Pa Arranger Switch: Pad ${pad} (SysEx 7E 00 2${padIdx})`,
    'sysex'
  );
  midiEngine.sendRaw(
    buildKorgPaRemoteButtonSysEx(pad),
    `KORG Pa Remote Switch: Pad ${pad} (SysEx 00 01 4C)`,
    'sysex'
  );
  midiEngine.sendRaw(
    buildKorgPaDirectRemoteSysEx(pad),
    `KORG Pa Direct Remote Switch: Pad ${pad} (SysEx 4C 00)`,
    'sysex'
  );
}
