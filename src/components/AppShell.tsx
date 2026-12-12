import { ChevronDown } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { AppRoute } from '../hooks/useRouter';
import { OfflineIndicator } from './OfflineIndicator';

interface AppShellProps {
  route: AppRoute;
  navigate: (to: string) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  route,
  navigate,
  children,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isDashboard = route.name === 'dashboard';
  const isTrackRoute =
    route.name === 'track-new' || route.name === 'track-edit';
  const isComboRoute =
    route.name === 'combo-new' || route.name === 'combo-edit';
  const isSettings = route.name === 'settings';

  const navItems = [
    { label: 'Dashboard', to: '/', active: isDashboard },
    { label: 'Track Baru', to: '/track/new', active: isTrackRoute },
    { label: 'Gabungan', to: '/combo/new', active: isComboRoute },
    { label: 'Pengaturan', to: '/settings', active: isSettings },
  ];

  const activeItem = navItems.find((i) => i.active) ?? navItems[0];

  useEffect(() => {
    setMenuOpen(false);
  }, [route.name]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100 transition-colors duration-150">
      <header className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#0B0D12]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Beat Karaoke
          </button>

          {/* Desktop Capsule Switcher */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-[#131720] p-1"
          >
            {navItems.map((item) => (
              <button
                key={item.to}
                type="button"
                onClick={() => navigate(item.to)}
                className={`min-h-[36px] rounded-full px-4 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  item.active
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Mobile Compact Switch Button */}
          <div ref={menuRef} className="relative md:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#131720] px-3.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              <span>{activeItem.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${
                  menuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-44 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-1.5 shadow-xl"
              >
                {navItems.map((item) => (
                  <button
                    key={item.to}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      navigate(item.to);
                    }}
                    className={`flex w-full min-h-[44px] items-center rounded-xl px-3.5 text-left text-sm font-medium transition-colors cursor-pointer ${
                      item.active
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-5 pb-10">
        {children}
      </main>

      <OfflineIndicator />
    </div>
  );
};
