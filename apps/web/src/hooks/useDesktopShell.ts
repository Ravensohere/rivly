import { useMemo } from 'react';

// Extend window type for Electron bridge
declare global {
  interface Window {
    bridge?: unknown;
  }
}

export function useDesktopShell(): boolean {
  return useMemo(() => {
    if (typeof window === 'undefined') return false;
    return typeof window.bridge !== 'undefined';
  }, []);
}
