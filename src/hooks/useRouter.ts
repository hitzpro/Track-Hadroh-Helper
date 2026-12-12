import { useCallback, useEffect, useState } from 'react';

export type AppRoute =
  | { name: 'dashboard' }
  | { name: 'track-new' }
  | { name: 'track-edit'; id: string }
  | { name: 'combo-new' }
  | { name: 'combo-edit'; id: string }
  | { name: 'play-track'; id: string }
  | { name: 'play-combo'; id: string }
  | { name: 'settings' };

export function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';

  if (clean === '/') return { name: 'dashboard' };
  if (clean === '/settings') return { name: 'settings' };
  if (clean === '/track/new') return { name: 'track-new' };
  if (clean === '/combo/new') return { name: 'combo-new' };

  const trackEditMatch = clean.match(/^\/track\/([^/]+)$/);
  if (trackEditMatch) {
    return { name: 'track-edit', id: decodeURIComponent(trackEditMatch[1]) };
  }

  const comboEditMatch = clean.match(/^\/combo\/([^/]+)$/);
  if (comboEditMatch) {
    return { name: 'combo-edit', id: decodeURIComponent(comboEditMatch[1]) };
  }

  const playTrackMatch = clean.match(/^\/play\/track\/([^/]+)$/);
  if (playTrackMatch) {
    return { name: 'play-track', id: decodeURIComponent(playTrackMatch[1]) };
  }

  const playComboMatch = clean.match(/^\/play\/combo\/([^/]+)$/);
  if (playComboMatch) {
    return { name: 'play-combo', id: decodeURIComponent(playComboMatch[1]) };
  }

  return { name: 'dashboard' };
}

export function useRouter() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string) => {
    if (window.location.pathname === to) return;
    window.history.pushState(null, '', to);
    setPathname(to);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return {
    pathname,
    route: parseRoute(pathname),
    navigate,
  };
}
