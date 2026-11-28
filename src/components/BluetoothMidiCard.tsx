import React, { useState, useEffect } from 'react';
import { Bluetooth, BluetoothConnected, BluetoothOff, AlertCircle } from 'lucide-react';
import { bleMidiService } from '../services/bleMidiService';

interface BluetoothMidiCardProps {
  isAr: boolean;
}

export const BluetoothMidiCard: React.FC<BluetoothMidiCardProps> = ({ isAr }) => {
  const [connected, setConnected] = useState<boolean>(() => bleMidiService.isConnected());
  const [deviceName, setDeviceName] = useState<string | null>(() => bleMidiService.getDeviceName());
  const [loading, setLoading] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    return bleMidiService.subscribe((isConn, name) => {
      setConnected(isConn);
      setDeviceName(name);
    });
  }, []);

  const handleConnect = async () => {
    setLoading(true);
    setFeedback(null);
    const res = await bleMidiService.connect();
    setLoading(false);
    setFeedback({ text: res.message, isError: !res.ok });
  };

  const handleDisconnect = () => {
    bleMidiService.disconnect();
    setFeedback({
      text: isAr ? 'تم قطع اتصال البلوتوث MIDI.' : 'Bluetooth MIDI disconnected.',
      isError: false,
    });
  };

  return (
    <div className="bg-neutral-950 border border-sky-500/30 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
              connected
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-sky-500/15 border-sky-500/40 text-sky-400'
            }`}
          >
            {connected ? <BluetoothConnected className="w-5 h-5" /> : <Bluetooth className="w-5 h-5" />}
          </div>
          <div>
            <div className="text-sm font-black text-white flex items-center gap-2">
              <span>{isAr ? 'اتصال لاسلكي Bluetooth MIDI' : 'Wireless Bluetooth MIDI'}</span>
              {connected && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  {isAr ? 'متصل ✓' : 'Connected ✓'}
                </span>
              )}
            </div>
            <div className="text-xs text-neutral-400 mt-0.5">
              {connected
                ? `${isAr ? 'متصل بالجهاز:' : 'Connected to:'} ${deviceName || 'BLE MIDI'}`
                : isAr
                ? 'يربط الأورج لاسلكياً أو يفعّل إذن البلوتوث للأجهزة القريبة'
                : 'Connect wireless BLE MIDI adapter or enable Bluetooth permission'}
            </div>
          </div>
        </div>

        {connected ? (
          <button
            type="button"
            onClick={handleDisconnect}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-xs font-bold transition"
          >
            <BluetoothOff className="w-4 h-4" />
            <span>{isAr ? 'قطع البلوتوث' : 'Disconnect'}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={handleConnect}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-black shadow transition active:scale-95"
          >
            <Bluetooth className="w-4 h-4" />
            <span>
              {loading
                ? isAr
                  ? 'جاري البحث...'
                  : 'Scanning...'
                : isAr
                ? '🔵 بحث واتصال بلوتوث'
                : '🔵 Connect Bluetooth'}
            </span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
            feedback.isError
              ? 'bg-amber-950/40 border-amber-500/40 text-amber-300'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
};
