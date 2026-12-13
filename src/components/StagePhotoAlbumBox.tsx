import React, { useRef, useState } from 'react';
import { StageAlbumImage } from '../utils/stageAlbumStorage';
import { Image as ImageIcon, Plus, Trash2 } from 'lucide-react';

interface StagePhotoAlbumBoxProps {
  images: StageAlbumImage[];
  currentIndex: number;
  onChangeIndex: (nextIndex: number) => void;
  onAddImagesClick: () => void;
  onDeleteCurrentImage: () => void;
  heightClass: string;
  compact?: boolean;
  isAr: boolean;
  transparentScaleOverlay?: React.ReactNode;
}

export const StagePhotoAlbumBox: React.FC<StagePhotoAlbumBoxProps> = ({
  images,
  currentIndex,
  onChangeIndex,
  onAddImagesClick,
  onDeleteCurrentImage,
  heightClass,
  compact = false,
  isAr,
  transparentScaleOverlay,
}) => {
  const safeIndex =
    images.length > 0 ? Math.max(0, Math.min(images.length - 1, currentIndex)) : 0;
  const hasOverlay = Boolean(transparentScaleOverlay) && images.length > 0;

  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [isActivelySwiping, setIsActivelySwiping] = useState(false);

  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lockedHorizontal: boolean;
    canceledByVertical: boolean;
  }>({
    pointerId: -1,
    startX: 0,
    startY: 0,
    lockedHorizontal: false,
    canceledByVertical: false,
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (images.length === 0 || hasOverlay) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button')) return;

    const s = swipeStateRef.current;
    s.pointerId = e.pointerId;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.lockedHorizontal = false;
    s.canceledByVertical = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (hasOverlay) return;
    const s = swipeStateRef.current;
    if (s.pointerId !== e.pointerId || s.canceledByVertical) return;

    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;

    if (!s.lockedHorizontal) {
      if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy) * 0.9) {
        s.lockedHorizontal = true;
        setIsActivelySwiping(true);
      } else if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        s.canceledByVertical = true;
        return;
      } else {
        return;
      }
    }

    if (s.lockedHorizontal) {
      const resistance = images.length <= 1 ? 0.25 : 0.85;
      const clamped = Math.max(-140, Math.min(140, dx * resistance));
      setSwipeOffsetX(clamped);
    }
  };

  const finishSwipe = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (hasOverlay) return;
    const s = swipeStateRef.current;
    if (s.pointerId !== e.pointerId) return;

    const wasHorizontal = s.lockedHorizontal;
    const dx = e.clientX - s.startX;

    s.pointerId = -1;
    s.lockedHorizontal = false;
    s.canceledByVertical = false;

    setIsActivelySwiping(false);
    setSwipeOffsetX(0);

    if (!cancelled && wasHorizontal && images.length > 1) {
      if (dx <= -28) {
        onChangeIndex((safeIndex + 1) % images.length);
      } else if (dx >= 28) {
        onChangeIndex((safeIndex - 1 + images.length) % images.length);
      }
    }
  };

  if (images.length === 0) {
    return (
      <div
        dir="ltr"
        data-no-taptic="true"
        className={`relative ${heightClass} w-full ${
          heightClass.includes('flex-1') ? '' : 'shrink-0'
        } select-none bg-gradient-to-b from-[#09090D] to-[#050507] border border-[#F5D061]/25 shadow-[inset_0_2px_10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] rounded-[14px] overflow-hidden flex items-center justify-center p-2`}
      >
        <button
          type="button"
          dir={isAr ? 'rtl' : 'ltr'}
          onClick={onAddImagesClick}
          className="w-full h-full rounded-[10px] border border-dashed border-[#F5D061]/35 hover:border-[#F5D061]/70 bg-[#0C0D12]/80 hover:bg-[#141620] transition-all flex flex-col items-center justify-center gap-1.5 px-3 text-center active-press"
        >
          <div
            className={`${
              compact ? 'w-7 h-7' : 'w-9 h-9'
            } rounded-full bg-[#F5D061]/15 border border-[#F5D061]/40 flex items-center justify-center text-[#F5D061]`}
          >
            <ImageIcon className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          </div>
          <span
            className={`${
              compact ? 'text-[9.5px]' : 'text-[11px] sm:text-xs'
            } font-bold text-[#F5D061] leading-tight`}
          >
            {isAr ? '🖼️ اختر عدة صور من المعرض' : '🖼️ Select Multiple Photos'}
          </span>
          {!compact && (
            <span className="text-[9.5px] text-neutral-400">
              {isAr
                ? 'اسحب يميناً ويساراً للتنقل بين الصور المحفوظة'
                : 'Swipe left & right to browse saved photos'}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div
      dir="ltr"
      data-no-taptic="true"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishSwipe(e, false)}
      onPointerCancel={(e) => finishSwipe(e, true)}
      className={`relative ${heightClass} w-full ${
        heightClass.includes('flex-1') ? '' : 'shrink-0'
      } select-none touch-pan-y bg-[#050507] border border-[#F5D061]/30 shadow-[inset_0_2px_10px_rgba(0,0,0,0.88),0_4px_14px_rgba(0,0,0,0.7)] rounded-[14px] overflow-hidden`}
    >
      {/* Full-Bleed Rectangular Horizontal Smooth Slide + Fade Track */}
      <div
        className={`flex h-full w-full ${
          isActivelySwiping ? 'transition-none' : 'transition-transform duration-300 ease-out'
        }`}
        style={{
          transform: `translate3d(calc(-${safeIndex * 100}% + ${swipeOffsetX}px), 0, 0)`,
        }}
      >
        {images.map((imgItem, idx) => {
          const isActive = idx === safeIndex;
          return (
            <div
              key={imgItem.id}
              className={`relative w-full h-full shrink-0 overflow-hidden bg-[#050507] transition-opacity duration-300 ${
                isActive ? 'opacity-100' : 'opacity-45'
              }`}
            >
              <img
                src={imgItem.dataUrl}
                alt={`Stage Photo ${idx + 1}`}
                draggable={false}
                className="w-full h-full object-cover pointer-events-none select-none"
              />
            </div>
          );
        })}
      </div>

      {/* Optional Transparent Scale Keys Layer Directly Over Full-Bleed Photo */}
      {hasOverlay && (
        <div className="absolute inset-0 z-20">
          {transparentScaleOverlay}
        </div>
      )}

      {/* Top Overlay Controls (Hidden when Transparent Scale keys are overlaid so keys stay unobstructed) */}
      {!hasOverlay && (
        <>
          <div dir={isAr ? 'rtl' : 'ltr'} className="absolute top-1.5 end-1.5 z-20 flex items-center gap-1">
            <button
              type="button"
              onClick={onAddImagesClick}
              title={isAr ? 'إضافة صور جديدة' : 'Add Photos'}
              className={`${
                compact ? 'px-1.5 py-0.5 text-[8.5px]' : 'px-2 py-1 text-[10px]'
              } rounded-lg bg-[#050507]/85 hover:bg-[#0B0D14] text-[#F5D061] border border-[#F5D061]/35 backdrop-blur-sm font-bold flex items-center gap-0.5 shadow-md active-press`}
            >
              <Plus className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
              <span>{isAr ? 'صور' : 'Add'}</span>
            </button>

            <button
              type="button"
              onClick={onDeleteCurrentImage}
              title={isAr ? 'حذف الصورة الحالية' : 'Delete Current Photo'}
              className={`${
                compact ? 'p-1' : 'p-1.5'
              } rounded-lg bg-[#050507]/85 hover:bg-rose-950/90 text-rose-300 hover:text-rose-100 border border-rose-500/35 backdrop-blur-sm shadow-md active-press`}
            >
              <Trash2 className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
            </button>
          </div>

          {/* Photo Counter Badge (Top-Start) */}
          <div className="absolute top-1.5 start-1.5 z-20 px-1.5 py-0.5 rounded-md bg-[#050507]/80 border border-white/10 backdrop-blur-sm text-[9px] font-mono font-black text-[#BAE6FD] pointer-events-none">
            {safeIndex + 1}/{images.length}
          </div>

          {/* Bottom Pagination Dots */}
          {images.length > 1 && (
            <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-[#050507]/75 border border-white/10 backdrop-blur-sm max-w-[88%] overflow-x-auto">
              {images.map((imgItem, idx) => {
                const active = idx === safeIndex;
                return (
                  <button
                    key={imgItem.id}
                    type="button"
                    onClick={() => onChangeIndex(idx)}
                    aria-label={`Photo ${idx + 1}`}
                    className={`rounded-full transition-all duration-200 shrink-0 ${
                      active
                        ? compact
                          ? 'w-3 h-1.5 bg-[#F5D061] shadow-[0_0_6px_rgba(245,208,97,0.85)]'
                          : 'w-3.5 h-1.5 bg-[#F5D061] shadow-[0_0_8px_rgba(245,208,97,0.9)]'
                        : compact
                        ? 'w-1.5 h-1.5 bg-white/35 hover:bg-white/60'
                        : 'w-1.5 h-1.5 bg-white/35 hover:bg-white/65'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
