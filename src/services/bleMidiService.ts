// Wireless Bluetooth Low Energy (BLE) MIDI Service
// Standard MIDI over BLE Service & Characteristic UUIDs
const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
const BLE_MIDI_CHAR_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

type BleListener = (connected: boolean, deviceName: string | null) => void;

class BleMidiService {
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private listeners: Set<BleListener> = new Set();

  public isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  public isConnected(): boolean {
    return Boolean(this.device?.gatt?.connected && this.characteristic);
  }

  public getDeviceName(): string | null {
    return this.device?.name || null;
  }

  public subscribe(listener: BleListener): () => void {
    this.listeners.add(listener);
    listener(this.isConnected(), this.getDeviceName());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const connected = this.isConnected();
    const name = this.getDeviceName();
    this.listeners.forEach((fn) => fn(connected, name));
  }

  public async connect(): Promise<{ ok: boolean; message: string }> {
    if (!this.isSupported()) {
      return {
        ok: false,
        message: 'المتصفح أو الجهاز لا يدعم Bluetooth MIDI. فعّل البلوتوث وافتح التطبيق في Chrome.',
      };
    }

    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
        optionalServices: [BLE_MIDI_SERVICE_UUID],
      });

      device.addEventListener('gattserverdisconnected', () => {
        this.characteristic = null;
        this.notify();
      });

      const server = await device.gatt?.connect();
      if (!server) {
        return { ok: false, message: 'تعذّر الاتصال بخادم البلوتوث في الجهاز.' };
      }

      const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
      const char = await service.getCharacteristic(BLE_MIDI_CHAR_UUID);

      this.device = device;
      this.characteristic = char;
      this.notify();

      return {
        ok: true,
        message: `تم الاتصال بنجاح عبر البلوتوث مع: ${device.name || 'BLE MIDI Device'}`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('cancel')) {
        return { ok: false, message: 'تم إلغاء البحث عن أجهزة البلوتوث.' };
      }
      return {
        ok: false,
        message: 'تأكد من تشغيل البلوتوث وإذن الأجهزة القريبة (Nearby Devices) ثم أعد المحاولة.',
      };
    }
  }

  public disconnect(): void {
    try {
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    } catch {}
    this.characteristic = null;
    this.notify();
  }

  // Wrap raw MIDI bytes into a BLE-MIDI packet (Header + Timestamp + MIDI message)
  public async sendRawMidi(bytes: number[]): Promise<void> {
    if (!this.characteristic || !this.device?.gatt?.connected || bytes.length === 0) return;
    try {
      const now = Date.now() & 0x1fff;
      const header = 0x80 | ((now >> 7) & 0x3f);
      const timestamp = 0x80 | (now & 0x7f);
      const packet = new Uint8Array([header, timestamp, ...bytes]);
      await this.characteristic.writeValueWithoutResponse(packet);
    } catch {
      try {
        const packet = new Uint8Array([0x80, 0x80, ...bytes]);
        await this.characteristic.writeValue(packet);
      } catch {}
    }
  }
}

export const bleMidiService = new BleMidiService();
