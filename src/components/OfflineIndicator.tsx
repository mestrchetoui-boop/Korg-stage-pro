import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineIndicatorProps {
  lang: 'ar' | 'en';
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({ lang }) => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 start-4 z-50 flex items-center gap-2 rounded-xl bg-[#14161D]/95 border border-[#38BDF8]/40 px-3.5 py-2 text-xs font-bold text-[#BAE6FD] shadow-xl backdrop-blur-md"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
      <span>
        {lang === 'ar'
          ? 'وضع عدم الاتصال — يعمل التطبيق محلياً'
          : 'Offline Mode — Running locally'}
      </span>
    </div>
  );
};
