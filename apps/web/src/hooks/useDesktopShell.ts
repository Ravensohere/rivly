import { useMemo } from 'react';

export function useDesktopShell(): boolean {
  return useMemo(() => {
    return typeof window.bridge !== 'undefined';
  }, []);
}
