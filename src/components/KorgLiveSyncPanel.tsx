import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshCw,
  Pause,
  Play,
  Square,
  Search,
  Trash2,
  Cable,
  ArrowLeftRight,
  Music2,
  Disc3,
  AlertTriangle,
  LayoutGrid,
  CheckCircle2,
  Cpu,
} from 'lucide-react';
import type { KorgTargetModelId } from '../services/korgSetEngine';
import {
  KorgLiveSyncedItem,
  LiveScanScope,
  LiveSysexSyncSnapshot,
  korgLiveSysexScanner,
} from '../services/korgLiveSysexScanner';

interface KorgLiveSyncPanelProps {
  lang: 'ar' | 'en';
  initialModelId?: KorgTargetModelId;
}

const SCAN_MODELS: Array<{ id: KorgTargetModelId; label: string }> = [
  { id: 'pa5x', label: 'Korg Pa5X (OS الحديث)' },
  { id: 'pa4x', label: 'Korg Pa4X (KBD Sets)' },
  { id: 'pa1000', label: 'Korg Pa1000 (KBD Sets)' },
  { id: 'pa700', label: 'Korg Pa700 (KBD Sets)' },
  { id: 'pa900', label: 'Korg Pa900 (Performances)' },
  { id: 'pa600', label: 'Korg Pa600 (Performances)' },
  { id: 'pa3x', label: 'Korg Pa3X (Performances)' },
  { id: 'pa3x_le', label: 'Korg Pa3X Le (Performances)' },
  { id: 'pa800', label: 'Korg Pa800 (Classic)' },
  { id: 'pa500', label: 'Korg Pa500 (Classic)' },
];

export const KorgLiveSyncPanel: React.FC<KorgLiveSyncPanelProps> = ({
  lang,
  initialModelId = 'pa4x',
}) => {
  const isAr = lang === 'ar';
  const [snap, setSnap] = useState<LiveSysexSyncSnapshot>(() =>
    korgLiveSysexScanner.getSnapshot()
  );
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'style' | 'kbdset' | 'sound'>('all');
  const [bankFilter, setBankFilter] = useState<'all' | 'user' | 'favorite' | 'factory'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [applyNotice, setApplyNotice] = useState<string | null>(null);
  const activeCardRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const safeModel: KorgTargetModelId = SCAN_MODELS.some((m) => m.id === initialModelId)
      ? initialModelId
      : 'pa4x';
    korgLiveSysexScanner.setModelId(safeModel);
  }, [initialModelId]);

  useEffect(() => {
    return korgLiveSysexScanner.subscribe((next) => setSnap(next));
  }, []);

  // Scroll newly highlighted hardware item into view cleanly
  useEffect(() => {
    if (activeCardRef.current) {
      try {
        activeCardRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch {}
    }
  }, [snap.activeStyle?.timestamp, snap.activeSoundOrKbdSet?.timestamp]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snap.items.filter((item) => {
      if (categoryFilter === 'style' && item.category !== 'style') return false;
      if (
        categoryFilter === 'kbdset' &&
        item.category !== 'kbdset' &&
        item.category !== 'performance'
      ) {
        return false;
      }
      if (categoryFilter === 'sound' && item.category !== 'sound') return false;
      if (bankFilter !== 'all' && item.bankType !== bankFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.bankLabel.toLowerCase().includes(q) ||
        `slot ${item.slotIndex}`.includes(q) ||
        `msb ${item.msb}`.includes(q)
      );
    });
  }, [snap.items, categoryFilter, bankFilter, searchQuery]);

  const counts = useMemo(() => {
    let style = 0;
    let kbdset = 0;
    let sound = 0;
    for (const it of snap.items) {
      if (it.category === 'style') style++;
      else if (it.category === 'kbdset' || it.category === 'performance') kbdset++;
      else sound++;
    }
    return { all: snap.items.length, style, kbdset, sound };
  }, [snap.items]);

  const handleStartFullSync = () => {
    void korgLiveSysexScanner.startFullSync(snap.modelId, snap.scanScope);
  };

  const handleApplyToStage = () => {
    const res = korgLiveSysexScanner.applyScannedItemsToStagePads(snap.modelId);
    if (res.soundsApplied === 0 && res.stylesApplied === 0) {
      setApplyNotice(
        isAr
          ? 'لا توجد أصوات أو إيقاعات مسحوبة بعد لتطبيقها على شاشة المسرح.'
          : 'No scanned sounds or styles yet to apply to the Stage Screen.'
      );
    } else {
      setApplyNotice(
        isAr
          ? `تم تطبيق ${res.soundsApplied} صوت/كيبورد سيت (B1..B13) و ${res.stylesApplied} إيقاع (STY B1..B8) على شاشة المسرح بإحداثيات MSB/LSB/PC الحقيقية.`
          : `Applied ${res.soundsApplied} sounds/KbdSets (B1..B13) and ${res.stylesApplied} styles (STY B1..B8) to the Stage Screen with real MSB/LSB/PC coordinates.`
      );
    }
    window.setTimeout(() => setApplyNotice(null), 5000);
  };

  const handleDetectIdentity = () => {
    const res = korgLiveSysexScanner.sendDeviceInquiryNow();
    if (!res.sent && !res.detectedFromPort) {
      setApplyNotice(
        isAr
          ? 'قم بتوصيل كابل USB/OTG بأورغ Korg حقيقي (يتم تجاهل منافذ الهاتف الافتراضية CoreMIDI Réseau).'
          : 'Connect a real Korg USB/OTG MIDI cable (virtual phone ports like CoreMIDI Network are ignored).'
      );
    } else {
      setApplyNotice(
        isAr
          ? 'تم إرسال طلب التعرف القياسي (F0 7E 7F 06 01 F7) لقراءة نوع الأورغ تلقائياً.'
          : 'Sent Universal Device Inquiry (F0 7E 7F 06 01 F7) to auto-detect keyboard model.'
      );
    }
    window.setTimeout(() => setApplyNotice(null), 4000);
  };

  const renderCategoryBadge = (item: KorgLiveSyncedItem) => {
    if (item.category === 'style') {
      return isAr ? 'إيقاع' : 'STYLE';
    }
    if (item.category === 'kbdset') {
      return 'KBDSET';
    }
    if (item.category === 'performance') {
      return 'PERF';
    }
    return isAr ? 'صوت' : 'SOUND';
  };

  return (
    <div className="space-y-4">
      {/* Control Toolbar (Solid surfaces, simple 1px borders — safe for older tablets) */}
      <section className="rounded-2xl bg-[#0B0B0F] border border-[#D4AF37]/30 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-black text-[#F5D76E] flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>
                {isAr
                  ? 'المزامنة الحية SysEx (قراءة كل محتوى الأورغ)'
                  : 'Full Korg Live MIDI SysEx Scanner'}
              </span>
            </h2>
            <div className="text-[11px] text-slate-400 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1">
                <Cable className="w-3 h-3 text-[#38BDF8]" />
                {snap.isConnected
                  ? isAr
                    ? 'متصل بكابل MIDI'
                    : 'MIDI Connected'
                  : isAr
                  ? 'غير متصل'
                  : 'Disconnected'}
              </span>
              <span>·</span>
              <span className={snap.sysexEnabled ? 'text-emerald-300' : 'text-amber-300'}>
                {snap.sysexEnabled ? 'SysEx: ON' : 'SysEx: OFF'}
              </span>
              {snap.lastAutoDetection && (
                <>
                  <span>·</span>
                  <span className="text-emerald-300 font-bold">
                    {isAr ? 'مكتشف تلقائياً:' : 'Auto-Detected:'} {snap.lastAutoDetection.label} (
                    {snap.lastAutoDetection.source === 'sysex_inquiry'
                      ? 'Identity Reply'
                      : snap.lastAutoDetection.source === 'sysex_packet'
                      ? 'SysEx'
                      : 'USB Name'}
                    )
                  </span>
                </>
              )}
              {!snap.lastAutoDetection && snap.detectedHardwareModel && (
                <>
                  <span>·</span>
                  <span className="text-[#BAE6FD]">{snap.detectedHardwareModel}</span>
                </>
              )}
              <span>·</span>
              <span>30ms Queue</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDetectIdentity}
              className="px-3 py-2.5 rounded-xl bg-[#0D1A2B] hover:bg-[#13263E] text-[#BAE6FD] border border-[#38BDF8]/50 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
              title="F0 7E 7F 06 01 F7"
            >
              <Cpu className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'تعرف تلقائي' : 'Auto-Detect'}</span>
            </button>

            <button
              type="button"
              onClick={handleStartFullSync}
              disabled={snap.isScanning && !snap.isPaused}
              className="px-4 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#0B0D12] border border-[#F5D76E] font-black text-xs inline-flex items-center gap-2 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>
                {isAr
                  ? '🔄 قراءة كل محتوى الأورغ (Full Sync)'
                  : '🔄 Full Sync (Read Keyboard)'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleApplyToStage}
              disabled={snap.items.length === 0}
              className="px-3.5 py-2.5 rounded-xl bg-[#10251C] hover:bg-[#163326] text-emerald-200 border border-emerald-500/60 font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              title={
                isAr
                  ? 'تعبئة مربعات شاشة المسرح B1..B13 و STY B1..B8 بالأسماء والإحداثيات المسحوبة'
                  : 'Populate Stage Screen pads B1..B13 and STY B1..B8 with scanned items'
              }
            >
              <LayoutGrid className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'تطبيق على شاشة المسرح' : 'Apply to Stage Screen'}</span>
            </button>

            {snap.isScanning && (
              <>
                <button
                  type="button"
                  onClick={() => korgLiveSysexScanner.togglePause()}
                  className="px-3 py-2.5 rounded-xl bg-[#11131A] hover:bg-[#191C26] text-[#BAE6FD] border border-[#38BDF8]/40 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {snap.isPaused ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {snap.isPaused ? (isAr ? 'متابعة' : 'Resume') : isAr ? 'إيقاف مؤقت' : 'Pause'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => korgLiveSysexScanner.stopScan()}
                  className="px-3 py-2.5 rounded-xl bg-[#240B0E] hover:bg-[#331015] text-rose-200 border border-rose-500/50 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{isAr ? 'إنهاء' : 'Stop'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => korgLiveSysexScanner.clearModelInventory(snap.modelId)}
              disabled={snap.items.length === 0 || snap.isScanning}
              className="px-3 py-2.5 rounded-xl bg-[#050507] hover:bg-[#141418] text-slate-300 border border-white/15 font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              title={isAr ? 'مسح القائمة المحفوظة لهذا الموديل' : 'Clear saved scan list'}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'مسح' : 'Clear'}</span>
            </button>
          </div>
        </div>

        {/* Model + Scope + Auto-Sync Controls */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center pt-1">
          <div className="md:col-span-4">
            <select
              value={snap.modelId}
              onChange={(e) => korgLiveSysexScanner.setModelId(e.target.value as KorgTargetModelId)}
              className="w-full px-3 py-2 rounded-xl bg-[#050507] border border-white/15 text-[#BAE6FD] font-bold text-xs focus:outline-none focus:border-[#D4AF37]"
            >
              {SCAN_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4">
            <select
              value={snap.scanScope}
              onChange={(e) => korgLiveSysexScanner.setScanScope(e.target.value as LiveScanScope)}
              className="w-full px-3 py-2 rounded-xl bg-[#050507] border border-white/15 text-[#F5D76E] font-bold text-xs focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="all">
                {isAr
                  ? 'مسح شامل: Factory + User 01..16 + Fav 01..16 (1..32)'
                  : 'Full Scan: Factory + User 01..16 + Fav 01..16 (1..32)'}
              </option>
              <option value="user_fav">
                {isAr
                  ? 'User 01..16 + Favorite فقط (أسرع)'
                  : 'User 01..16 + Favorite Only (Faster)'}
              </option>
              <option value="styles">
                {isAr ? 'الإيقاعات فقط (STYLES)' : 'Styles Only (STYLES)'}
              </option>
              <option value="kbdsets">
                {isAr
                  ? 'الكيبورد سيت / البرفورمانس فقط (KBDSET / PERF)'
                  : 'Keyboard Sets / Performances Only'}
              </option>
              <option value="sounds">
                {isAr ? 'الأصوات فقط (SOUNDS)' : 'Sounds Only (SOUNDS)'}
              </option>
            </select>
          </div>

          <div className="md:col-span-4 flex flex-col items-start md:items-end justify-center gap-0.5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={snap.autoSyncOnConnect}
                onChange={(e) => korgLiveSysexScanner.setAutoSyncOnConnect(e.target.checked)}
                className="accent-[#D4AF37] w-4 h-4"
              />
              <span>
                {isAr
                  ? 'مسح تلقائي عند توصيل كابل MIDI'
                  : 'Auto-sync when MIDI cable connects'}
              </span>
            </label>
            <span className="text-[10px] text-slate-400">
              {snap.isVirtualPortActive
                ? isAr
                  ? `تم تجاهل المنفذ الافتراضي: ${snap.selectedOutputName}`
                  : `Ignoring virtual port: ${snap.selectedOutputName}`
                : isAr
                ? 'معطّل افتراضياً · يتجاهل منافذ الآيفون الافتراضية (CoreMIDI / Réseau / Bluetooth)'
                : 'Off by default · ignores virtual iPhone ports (CoreMIDI / Network / Bluetooth)'}
            </span>
          </div>
        </div>

        {/* Sequential Queue Progress Bar */}
        {(snap.isScanning || snap.totalQueue > 0) && (
          <div className="space-y-1.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#BAE6FD]">
              <span className="truncate">
                {snap.isScanning
                  ? snap.currentTargetLabel || (isAr ? 'جاري المسح...' : 'Scanning...')
                  : isAr
                  ? 'اكتمل المسح التسلسلي'
                  : 'Sequential scan complete'}
              </span>
              <span className="tabular-nums shrink-0">
                {snap.currentIndex}/{snap.totalQueue} ({snap.percent}%) · SysEx:{' '}
                {snap.receivedSysExCount} · {isAr ? 'المسحوب' : 'Saved'}: {snap.capturedNamesCount}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#050507] border border-white/10 overflow-hidden">
              <div
                className="h-full bg-[#D4AF37]"
                style={{ width: `${Math.min(100, Math.max(0, snap.percent))}%` }}
              />
            </div>
          </div>
        )}

        {applyNotice && (
          <div className="p-2.5 rounded-xl bg-[#0B2318] border border-emerald-500/50 text-emerald-200 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{applyNotice}</span>
          </div>
        )}

        {snap.lastError && (
          <div className="p-2.5 rounded-xl bg-[#2A0E12] border border-rose-500/50 text-rose-200 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{snap.lastError}</span>
          </div>
        )}
      </section>

      {/* Two-Way Live Sync Active Display Banner */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-2xl bg-[#070B12] border border-[#38BDF8]/40 p-3 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-[#7DD3FC]">
            <span className="inline-flex items-center gap-1.5">
              <Disc3 className="w-3.5 h-3.5" />
              {isAr ? 'الإيقاع النشط الآن (STYLE)' : 'ACTIVE STYLE'}
            </span>
            {snap.activeStyle && (
              <span className="px-2 py-0.5 rounded bg-[#0E1E2E] border border-[#38BDF8]/35 text-[#BAE6FD] font-mono">
                {snap.activeStyle.direction === 'korg_to_phone'
                  ? isAr
                    ? 'الأورغ → الهاتف'
                    : 'KORG → PHONE'
                  : isAr
                  ? 'الهاتف → الأورغ'
                  : 'PHONE → KORG'}
              </span>
            )}
          </div>
          {snap.activeStyle ? (
            <>
              <div className="text-sm sm:text-base font-black text-white truncate" dir="ltr">
                {snap.activeStyle.name}
              </div>
              <div className="text-[11px] font-mono text-[#BAE6FD] tabular-nums">
                {snap.activeStyle.bankLabel} · Slot{' '}
                {String(snap.activeStyle.slotIndex).padStart(2, '0')}/32 · MSB{' '}
                {snap.activeStyle.msb} / LSB {snap.activeStyle.lsb} / PC {snap.activeStyle.pc}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">
              {isAr ? 'في انتظار اختيار إيقاع من الهاتف أو الأورغ...' : 'Waiting for Style selection...'}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#100D05] border border-[#D4AF37]/45 p-3 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-[#F5D76E]">
            <span className="inline-flex items-center gap-1.5">
              <Music2 className="w-3.5 h-3.5" />
              {isAr ? 'الصوت / الكيبورد سيت النشط الآن' : 'ACTIVE SOUND / KBDSET'}
            </span>
            {snap.activeSoundOrKbdSet && (
              <span className="px-2 py-0.5 rounded bg-[#231B08] border border-[#D4AF37]/40 text-[#F5D76E] font-mono">
                {snap.activeSoundOrKbdSet.direction === 'korg_to_phone'
                  ? isAr
                    ? 'الأورغ → الهاتف'
                    : 'KORG → PHONE'
                  : isAr
                  ? 'الهاتف → الأورغ'
                  : 'PHONE → KORG'}
              </span>
            )}
          </div>
          {snap.activeSoundOrKbdSet ? (
            <>
              <div className="text-sm sm:text-base font-black text-white truncate" dir="ltr">
                {snap.activeSoundOrKbdSet.name}
              </div>
              <div className="text-[11px] font-mono text-[#F5D76E] tabular-nums">
                {snap.activeSoundOrKbdSet.bankLabel} · Slot{' '}
                {String(snap.activeSoundOrKbdSet.slotIndex).padStart(2, '0')}/32 · MSB{' '}
                {snap.activeSoundOrKbdSet.msb} / LSB {snap.activeSoundOrKbdSet.lsb} / PC{' '}
                {snap.activeSoundOrKbdSet.pc}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">
              {isAr
                ? 'في انتظار اختيار صوت أو Keyboard Set من الهاتف أو الأورغ...'
                : 'Waiting for Sound / Keyboard Set selection...'}
            </div>
          )}
        </div>
      </div>

      {/* Filters & Search */}
      <section className="rounded-2xl bg-[#08080B] border border-white/15 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: isAr ? `الكل (${counts.all})` : `All (${counts.all})` },
                { id: 'style', label: isAr ? `إيقاعات (${counts.style})` : `Styles (${counts.style})` },
                {
                  id: 'kbdset',
                  label: isAr
                    ? `KBDSET / PERF (${counts.kbdset})`
                    : `KBDSET / PERF (${counts.kbdset})`,
                },
                { id: 'sound', label: isAr ? `أصوات (${counts.sound})` : `Sounds (${counts.sound})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap tabular-nums ${
                  categoryFilter === tab.id
                    ? 'bg-[#D4AF37] text-[#0B0D12] border border-[#F5D76E]'
                    : 'bg-[#050507] text-slate-300 border border-white/15 hover:bg-[#141418]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: isAr ? 'كل البنوك' : 'All Banks' },
                { id: 'user', label: 'USER' },
                { id: 'favorite', label: 'FAVORITE' },
                { id: 'factory', label: 'FACTORY' },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBankFilter(b.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold whitespace-nowrap ${
                  bankFilter === b.id
                    ? 'bg-[#38BDF8] text-[#0B0D12] border border-[#BAE6FD]'
                    : 'bg-[#050507] text-slate-400 border border-white/10 hover:text-white'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAr
                ? 'ابحث بالاسم أو البنك (USER 03 / FAVORITE 02) أو رقم الخانة (Slot)...'
                : 'Search by name, bank (USER 03 / FAVORITE 02), or slot...'
            }
            className="w-full ps-8 pe-3 py-2 rounded-xl bg-[#050507] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]"
          />
        </div>

        {/* Scanned Item Cards Grid (4 required identity fields on every button) */}
        {filteredItems.length === 0 ? (
          <div className="py-10 px-4 text-center rounded-xl bg-[#050507] border border-white/10 text-xs text-slate-400 space-y-1">
            <div className="font-bold text-slate-200">
              {snap.items.length === 0
                ? isAr
                  ? 'لا توجد أصوات أو إيقاعات مسحوبة بعد لهذا الموديل.'
                  : 'No live SysEx items scanned yet for this model.'
                : isAr
                ? 'لا توجد عناصر تطابق البحث الحالي.'
                : 'No items match your current filter.'}
            </div>
            <div>
              {isAr
                ? 'قم بتوصيل كابل MIDI بالأورغ واضغط «🔄 قراءة كل محتوى الأورغ (Full Sync)» لسحب كل البنوك والخانات، أو غيّر أي صوت/إيقاع من الأورغ ليُلتقط فوراً.'
                : 'Connect your MIDI cable and tap Full Sync to scan all banks and slots, or switch any Sound/Style on your keyboard to capture it live.'}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 max-h-[55dvh] overflow-y-auto pe-1">
            {filteredItems.map((item) => {
              const isStyleActive = snap.activeStyle?.itemId === item.id;
              const isSoundActive = snap.activeSoundOrKbdSet?.itemId === item.id;
              const isActive = isStyleActive || isSoundActive;

              return (
                <button
                  key={item.id}
                  ref={isActive ? activeCardRef : undefined}
                  type="button"
                  onClick={() => korgLiveSysexScanner.triggerItemToKeyboard(item)}
                  className={`text-start p-2.5 rounded-xl border space-y-1.5 ${
                    isStyleActive
                      ? 'bg-[#0C2133] border-[#38BDF8] text-white'
                      : isSoundActive
                      ? 'bg-[#261D07] border-[#F5D76E] text-white'
                      : 'bg-[#050507] hover:bg-[#111218] border-white/15 text-slate-100'
                  }`}
                >
                  {/* Row 1: Category + Exact Bank + Exact Slot */}
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold ${
                        item.category === 'style'
                          ? 'bg-[#0E2438] text-[#7DD3FC] border border-[#38BDF8]/30'
                          : 'bg-[#241B08] text-[#F5D76E] border border-[#D4AF37]/35'
                      }`}
                    >
                      {renderCategoryBadge(item)} · {item.bankLabel}
                    </span>
                    <span className="text-slate-300 font-bold">
                      Slot {String(item.slotIndex).padStart(2, '0')}
                    </span>
                  </div>

                  {/* Row 2: Full Unpacked Name */}
                  <div className="text-sm font-black truncate" dir="ltr">
                    {item.name}
                  </div>

                  {/* Row 3: Exact MSB / LSB / PC coordinates */}
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums flex items-center justify-between gap-1">
                    <span>
                      MSB {item.msb} · LSB {item.lsb} · PC {item.pc}
                    </span>
                    {isActive && (
                      <span
                        className={`font-bold ${
                          isStyleActive ? 'text-[#7DD3FC]' : 'text-[#F5D76E]'
                        }`}
                      >
                        {isAr ? 'نشط ●' : 'LIVE ●'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
