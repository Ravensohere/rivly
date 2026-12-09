import { describe, expect, it } from 'vitest';
import { getModeColor } from '../DailyCheckInModal';

describe('DailyCheckInModal — getModeColor', () => {
  it('returns the destructive token for survival mode', () => {
    expect(getModeColor('survival')).toBe('text-destructive');
  });

  it('returns the warning token for light mode', () => {
    expect(getModeColor('light')).toBe('text-warning');
  });

  it('returns the success token for balanced mode', () => {
    expect(getModeColor('balanced')).toBe('text-success');
  });

  it('never returns a raw Tailwind palette class (dark-mode parity requirement)', () => {
    const rawPaletteClass = /-(rose|amber|emerald)-\d/;
    expect(getModeColor('survival')).not.toMatch(rawPaletteClass);
    expect(getModeColor('light')).not.toMatch(rawPaletteClass);
    expect(getModeColor('balanced')).not.toMatch(rawPaletteClass);
  });
});
