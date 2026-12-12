import React from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-3 right-4 z-40 rounded-full border border-amber-500/40 bg-white/95 dark:bg-[#131720]/95 backdrop-blur-md px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 shadow-sm"
    >
      Mode Offline
    </div>
  );
};
