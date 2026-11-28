export const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

const BLE_STORAGE_KEYS = {
  DEVICE_ID: 'korg_ble_midi_device_id',
  DEVICE_NAME: 'korg_ble_midi_device_name',
};

interface BleGattCharacteristicLike {
  properties?: {
    writeWithoutResponse?: boolean;
    write?: boolean;
    notify?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
  startNotifications?: () => Promise<BleGattCharacteristicLike>;
}

interface BleGattServiceLike {
  getCharacteristic: (uuid: string) => Promise<BleGattCharacteristicLike>;
}

interface BleGattServerLike {
  connected: boolean;
  connect: () => Promise<BleGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BleGattServiceLike>;
}

interface BleDeviceLike {
  id?: string;
  name?: string;
  uuids?: string[];
  gatt?: BleGattServerLike;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    filters?: Array<{ services?: string[] }>;
    optionalServices?: string[];
  }) => Promise<BleDeviceLike>;
  getDevices?: () => Promise<BleDeviceLike[]>;
}

export interface BleConnectResult {
  success: boolean;
  deviceName?: string;
  error?: string;
  code?: 'unsupported' | 'cancelled' | 'error';
}

export type BleAutoEvent =
  | { type: 'connected'; deviceName: string }
  | { type: 'prompt_permission' };

type StateCallback = () => void;
type AutoEventCallback = (event: BleAutoEvent) => void;

class BleMidiService {
  private device: BleDeviceLike | null = null;
  private characteristic: BleGattCharacteristicLike | null = null;
  private connecting: boolean = false;
  private autoReconnectPromise: Promise<BleConnectResult> | null = null;
  private writeQueue: Uint8Array[] = [];
  private isFlushing: boolean = false;
  private stateCallbacks: Set<StateCallback> = new Set();
  private autoEventCallbacks: Set<AutoEventCallback> = new Set();

  // Tracks automatic first-touch / hardware-change Bluetooth pairing trigger
  private hasAutoPromptedThisSession: boolean = false;
  private pendingTouchPrompt: boolean = true;

  private handleDisconnected = () => {
    this.characteristic = null;
    this.writeQueue = [];
    this.isFlushing = false;
    this.notifyState();
  };

  public isSupported(): boolean {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & { bluetooth?: NavigatorBluetoothLike };
    return Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function');
  }

  public isConnected(): boolean {
    return Boolean(this.device?.gatt?.connected && this.characteristic);
  }

  public isConnecting(): boolean {
    return this.connecting;
  }

  public getDeviceName(): string {
    return this.device?.name || (this.isConnected() ? 'Bluetooth MIDI' : '');
  }

  public hasPendingAutoPrompt(): boolean {
    return this.pendingTouchPrompt && !this.isConnected() && !this.hasAutoPromptedThisSession;
  }

  public subscribeState(cb: StateCallback): () => void {
    this.stateCallbacks.add(cb);
    return () => this.stateCallbacks.delete(cb);
  }

  public subscribeAutoEvents(cb: AutoEventCallback): () => void {
    this.autoEventCallbacks.add(cb);
    return () => this.autoEventCallbacks.delete(cb);
  }

  private notifyState() {
    this.stateCallbacks.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error(err);
      }
    });
  }

  private emitAutoEvent(event: BleAutoEvent) {
    this.autoEventCallbacks.forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        console.error(err);
      }
    });
  }

  private async attachAndConnectDevice(selectedDevice: BleDeviceLike): Promise<BleConnectResult> {
    if (this.device && this.device !== selectedDevice) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.handleDisconnected);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch {
        // ignore cleanup error
      }
    }

    this.device = selectedDevice;
    selectedDevice.removeEventListener('gattserverdisconnected', this.handleDisconnected);
    selectedDevice.addEventListener('gattserverdisconnected', this.handleDisconnected);

    if (!selectedDevice.gatt) {
      throw new Error('Selected Bluetooth device does not expose GATT server');
    }

    const server = selectedDevice.gatt.connected
      ? selectedDevice.gatt
      : await selectedDevice.gatt.connect();
    const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
    const char = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC_UUID);
    this.characteristic = char;

    if (char.properties?.notify && typeof char.startNotifications === 'function') {
      try {
        await char.startNotifications();
      } catch {
        // Non-fatal: TX works even if notifications are unavailable
      }
    }

    const resolvedName = selectedDevice.name || 'Bluetooth MIDI';
    try {
      if (selectedDevice.id) {
        localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_ID, selectedDevice.id);
      }
      localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_NAME, resolvedName);
    } catch {
      // ignore storage errors
    }

    this.pendingTouchPrompt = false;
    this.notifyState();
    this.emitAutoEvent({ type: 'connected', deviceName: resolvedName });

    return {
      success: true,
      deviceName: resolvedName,
    };
  }

  /**
   * Automatically checks navigator.bluetooth.getDevices() for previously paired BLE MIDI hardware
   * and reconnects without needing to visit the Settings screen.
   */
  public async tryAutoReconnectPaired(): Promise<BleConnectResult> {
    if (this.isConnected()) {
      return { success: true, deviceName: this.getDeviceName() };
    }
    if (!this.isSupported()) {
      return { success: false, code: 'unsupported', error: 'Web Bluetooth not supported' };
    }
    if (this.autoReconnectPromise) {
      return this.autoReconnectPromise;
    }

    const nav = navigator as Navigator & { bluetooth: NavigatorBluetoothLike };
    if (typeof nav.bluetooth.getDevices !== 'function') {
      return { success: false, code: 'error', error: 'getDevices() unavailable' };
    }

    this.autoReconnectPromise = (async (): Promise<BleConnectResult> => {
      try {
        const pairedDevices = await nav.bluetooth.getDevices!();
        if (!pairedDevices || pairedDevices.length === 0) {
          return { success: false, code: 'error', error: 'No previously paired BLE devices' };
        }

        let savedId: string | null = null;
        try {
          savedId = localStorage.getItem(BLE_STORAGE_KEYS.DEVICE_ID);
        } catch {
          savedId = null;
        }

        // Prioritize saved last device ID, then devices advertising BLE MIDI UUID
        const sorted = [...pairedDevices].sort((a, b) => {
          const aSaved = savedId && a.id === savedId ? 2 : 0;
          const bSaved = savedId && b.id === savedId ? 2 : 0;
          const aMidi = a.uuids?.some((u) => u.toLowerCase() === BLE_MIDI_SERVICE_UUID) ? 1 : 0;
          const bMidi = b.uuids?.some((u) => u.toLowerCase() === BLE_MIDI_SERVICE_UUID) ? 1 : 0;
          return (bSaved + bMidi) - (aSaved + aMidi);
        });

        this.connecting = true;
        this.notifyState();

        for (const candidate of sorted) {
          try {
            const res = await this.attachAndConnectDevice(candidate);
            if (res.success) {
              this.connecting = false;
              this.notifyState();
              return res;
            }
          } catch {
            // Device out of range or not a BLE MIDI device; try next candidate
            try {
              if (candidate.gatt?.connected) {
                candidate.gatt.disconnect();
              }
            } catch {
              // ignore
            }
          }
        }

        this.connecting = false;
        this.characteristic = null;
        this.notifyState();
        return { success: false, code: 'error', error: 'Paired BLE MIDI device not reachable' };
      } catch (err: unknown) {
        this.connecting = false;
        this.notifyState();
        return {
          success: false,
          code: 'error',
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        this.autoReconnectPromise = null;
      }
    })();

    return this.autoReconnectPromise;
  }

  /**
   * Called automatically when Web MIDI detects cable/hardware state change (onstatechange).
   * Attempts silent paired reconnect via getDevices() and arms Bluetooth/Nearby-Devices prompt.
   */
  public async onMidiHardwareStateChange(): Promise<void> {
    if (this.isConnected()) return;
    this.pendingTouchPrompt = true;
    this.hasAutoPromptedThisSession = false;

    const reconnectRes = await this.tryAutoReconnectPaired();
    if (reconnectRes.success) return;

    if (!this.isSupported()) return;

    // Trigger prompt immediately only if browser currently holds active user activation;
    // otherwise notify UI & trigger on next screen touch.
    const navWithActivation = navigator as Navigator & {
      userActivation?: { isActive?: boolean };
    };
    this.emitAutoEvent({ type: 'prompt_permission' });

    if (navWithActivation.userActivation?.isActive) {
      this.hasAutoPromptedThisSession = true;
      this.pendingTouchPrompt = false;
      await this.connect();
    }
  }

  /**
   * Called automatically on the user's first screen touch (or next touch after cable onstatechange)
   * so Web Bluetooth requestDevice / Nearby Devices permission works seamlessly inside a valid gesture.
   */
  public async handleFirstScreenTouch(): Promise<void> {
    if (this.isConnected() || this.connecting) {
      this.pendingTouchPrompt = false;
      return;
    }
    if (!this.pendingTouchPrompt || this.hasAutoPromptedThisSession) {
      return;
    }

    this.pendingTouchPrompt = false;
    this.hasAutoPromptedThisSession = true;

    const reconnectRes = await this.tryAutoReconnectPaired();
    if (reconnectRes.success) return;

    if (!this.isSupported()) return;

    this.emitAutoEvent({ type: 'prompt_permission' });
    await this.connect();
  }

  public async connect(): Promise<BleConnectResult> {
    if (!this.isSupported()) {
      return {
        success: false,
        code: 'unsupported',
        error: 'Web Bluetooth API is not supported in this browser',
      };
    }
    if (this.connecting) {
      return {
        success: false,
        code: 'cancelled',
        error: 'Bluetooth scan already in progress',
      };
    }

    const nav = navigator as Navigator & { bluetooth: NavigatorBluetoothLike };
    this.connecting = true;
    this.hasAutoPromptedThisSession = true;
    this.pendingTouchPrompt = false;
    this.notifyState();

    try {
      const selectedDevice = await nav.bluetooth.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
        optionalServices: [BLE_MIDI_SERVICE_UUID],
      });

      const res = await this.attachAndConnectDevice(selectedDevice);
      this.connecting = false;
      this.notifyState();
      return res;
    } catch (err: unknown) {
      this.connecting = false;
      this.characteristic = null;
      this.notifyState();

      const msg = err instanceof Error ? err.message : String(err);
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotFoundError' || /cancel/i.test(msg)) {
        return {
          success: false,
          code: 'cancelled',
          error: msg,
        };
      }
      return {
        success: false,
        code: 'error',
        error: msg,
      };
    }
  }

  public disconnect() {
    this.writeQueue = [];
    this.isFlushing = false;
    this.pendingTouchPrompt = false;
    this.hasAutoPromptedThisSession = true;
    if (this.device) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.handleDisconnected);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch {
        // ignore disconnect errors
      }
    }
    this.device = null;
    this.characteristic = null;
    this.connecting = false;
    this.notifyState();
  }

  /**
   * Encodes standard MIDI 1.0 channel/realtime/SysEx bytes into BLE-MIDI 1.0 packet(s).
   */
  public encodeBleMidiPackets(midiBytes: number[]): Uint8Array[] {
    if (!midiBytes || midiBytes.length === 0) return [];
    const ts = Date.now() & 0x1fff;
    const header = 0x80 | ((ts >> 7) & 0x3f);
    const tsLow = 0x80 | (ts & 0x7f);

    const isSysEx = midiBytes[0] === 0xf0 && midiBytes[midiBytes.length - 1] === 0xf7;
    if (!isSysEx) {
      return [new Uint8Array([header, tsLow, ...midiBytes])];
    }

    // Per BLE-MIDI 1.0: [header, tsLow, 0xF0, ...data, tsLow, 0xF7]
    const payload = midiBytes.slice(1, midiBytes.length - 1);
    const maxChunkBytes = 20;
    const fullStream = [0xf0, ...payload];

    if (fullStream.length + 4 <= maxChunkBytes) {
      return [new Uint8Array([header, tsLow, ...fullStream, tsLow, 0xf7])];
    }

    const packets: Uint8Array[] = [];
    let offset = 0;

    // First packet includes header + tsLow + initial SysEx bytes
    const firstSliceLen = Math.min(fullStream.length, maxChunkBytes - 2);
    packets.push(new Uint8Array([header, tsLow, ...fullStream.slice(0, firstSliceLen)]));
    offset += firstSliceLen;

    // Continuation packets: [header, ...data]
    while (offset < fullStream.length) {
      const remaining = fullStream.length - offset;
      // Leave room for [tsLow, 0xF7] if this is the final chunk
      if (remaining + 3 <= maxChunkBytes) {
        packets.push(new Uint8Array([header, ...fullStream.slice(offset), tsLow, 0xf7]));
        return packets;
      }
      const chunkLen = Math.min(remaining, maxChunkBytes - 1);
      packets.push(new Uint8Array([header, ...fullStream.slice(offset, offset + chunkLen)]));
      offset += chunkLen;
    }

    // If payload ended right on boundary, emit final closing packet
    packets.push(new Uint8Array([header, tsLow, 0xf7]));
    return packets;
  }

  public sendMidi(midiBytes: number[]): boolean {
    if (!this.isConnected()) return false;
    const packets = this.encodeBleMidiPackets(midiBytes);
    if (packets.length === 0) return false;

    for (const pkt of packets) {
      if (this.writeQueue.length >= 48) {
        // Drop oldest transient packet to keep latency low under rapid pitch/mod sweeps
        this.writeQueue.shift();
      }
      this.writeQueue.push(pkt);
    }

    if (!this.isFlushing) {
      void this.flushQueue();
    }
    return true;
  }

  private async flushQueue() {
    if (this.isFlushing) return;
    this.isFlushing = true;
    try {
      while (this.writeQueue.length > 0 && this.isConnected() && this.characteristic) {
        const nextPacket = this.writeQueue.shift();
        if (!nextPacket) continue;
        const bufferCopy = new Uint8Array(nextPacket);
        if (typeof this.characteristic.writeValueWithoutResponse === 'function') {
          await this.characteristic.writeValueWithoutResponse(bufferCopy);
        } else if (typeof this.characteristic.writeValue === 'function') {
          await this.characteristic.writeValue(bufferCopy);
        } else {
          break;
        }
      }
    } catch {
      // Stop flushing cleanly if device disconnected mid-write
      if (!this.device?.gatt?.connected) {
        this.handleDisconnected();
      }
    } finally {
      this.isFlushing = false;
      if (this.writeQueue.length > 0 && this.isConnected()) {
        void this.flushQueue();
      }
    }
  }
}

export const bleMidiService = new BleMidiService();
