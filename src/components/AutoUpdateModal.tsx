import React from 'react';
import { RefreshCw, Zap, Sparkles } from 'lucide-react';
import { AutoUpdateState } from '../services/pwaUpdater';

interface AutoUpdateModalProps {
  state: AutoUpdateState;
  lang: 'ar' | 'en';
  onUpdateNow: () => void;
  onLater: () => void;
}

export const AutoUpdateModal: React.FC<AutoUpdateModalProps> = ({
  state,
  lang,
  onUpdateNow,
  onLater,
}) => {
  if (!state.updateAvailable || !state.modalVisible || !state.latestInfo) {
    return null;
  }

  const isAr = lang === 'ar';
  const { latestInfo, isUpdating, progress } = state;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-update-title"
      className="fixed inset-0 z-[100] bg-black/88 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="relative w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#121318] via-[#090A0F] to-[#030305] border-2 border-[#FACC15] shadow-[0_0_55px_rgba(250,204,21,0.42)] p-6 sm:p-7 text-center space-y-5 overflow-hidden">
        {/* Subtle Gold Top Ambient Glow */}
        <div className="pointer-events-none absolute -top-24 inset-x-10 h-40 rounded-full bg-[#FACC15]/15 blur-3xl" />

        {/* Large Animated Update Icon */}
        <div className="relative mx-auto w-20 h-20 rounded-full hardware-keycap-gold border-2 border-[#FEF9C3] shadow-[0_0_28px_rgba(250,204,21,0.7)] flex items-center justify-center">
          <RefreshCw
            className={`w-10 h-10 text-[#000000] ${
              isUpdating ? 'animate-spin' : 'animate-[spin_5s_linear_infinite]'
            }`}
          />
          <Sparkles className="w-5 h-5 text-[#000000] absolute -top-1 -end-1 animate-pulse" />
        </div>

        {/* Bold Headline */}
        <div className="space-y-1.5 relative">
          <h2
            id="auto-update-title"
            className="text-xl sm:text-2xl font-black text-[#FFF08A] tracking-tight drop-shadow-[0_2px_10px_rgba(250,204,21,0.35)]"
          >
            {isAr
              ? '🚨 يتوفر تحديث جديد للتطبيق!'
              : '🚨 New App Update Available!'}
          </h2>
          <p className="text-xs sm:text-sm font-bold text-neutral-300">
            {isAr
              ? 'تحديث جاهز لتحسين الأداء والاستقرار — تبقى جميع إعداداتك وأصواتك محفوظة 100%.'
              : 'A fresh update is ready — all your saved sounds, sets, and PRO license remain safe.'}
          </p>
        </div>

        {/* Version Info & Notes Card */}
        <div className="bg-[#040508] border border-[#FACC15]/40 rounded-2xl p-3.5 text-start space-y-1.5 shadow-inner">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-black text-[#FACC15]">
              {isAr ? `الإصدار: v${latestInfo.version}` : `Version: v${latestInfo.version}`}
            </span>
            <span dir="ltr" className="font-mono text-[10px] text-neutral-400">
              {latestInfo.buildTime.slice(0, 19).replace('T', ' ')}
            </span>
          </div>
          {latestInfo.notes && (
            <p className="text-xs sm:text-sm font-bold text-[#F8FAFC] leading-relaxed">
              {latestInfo.notes}
            </p>
          )}
        </div>

        {/* Updating Gold Progress Bar OR Action Buttons */}
        {isUpdating ? (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between text-xs sm:text-sm font-black text-[#FFF08A]">
              <span>
                {isAr
                  ? 'جاري تنزيل التحديث الجديد...'
                  : 'Downloading new update...'}
              </span>
              <span dir="ltr" className="font-mono text-[#FACC15]">
                {progress}%
              </span>
            </div>
            <div className="w-full h-5 rounded-full bg-[#0A0B10] border border-[#FACC15]/70 p-0.5 overflow-hidden shadow-[0_0_16px_rgba(250,204,21,0.28)]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#B45309] via-[#FACC15] to-[#FEF9C3] shadow-[0_0_14px_rgba(250,204,21,0.85)] transition-all duration-150"
                style={{ width: `${Math.max(8, progress)}%` }}
              />
            </div>
            <p className="text-[11px] font-bold text-emerald-300">
              {isAr
                ? 'جاري تحديث الكاش المحلي للعمل أوفلاين وإعادة التشغيل...'
                : 'Refreshing offline cache and restarting automatically...'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={onUpdateNow}
              className="w-full py-4 px-6 rounded-2xl hardware-keycap-gold text-[#000000] font-black text-base sm:text-lg flex items-center justify-center gap-2 shadow-[0_0_26px_rgba(250,204,21,0.55)] hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer"
            >
              <Zap className="w-5 h-5 fill-current" />
              <span>
                {isAr ? '⚡ تحديث التطبيق الآن' : '⚡ Update App Now'}
              </span>
            </button>

            <button
              type="button"
              onClick={onLater}
              className="mx-auto block px-5 py-1.5 rounded-xl text-xs font-bold text-neutral-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              {isAr ? 'لاحقاً' : 'Later'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
