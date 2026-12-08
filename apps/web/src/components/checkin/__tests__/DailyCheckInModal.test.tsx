import { describe, expect, it } from 'vitest';
import { getModeColor } from '../DailyCheckInModal';

describe('DailyCheckInModal — getModeColor', () => {
  it('returns the destructive HSL token for survival mode', () => {
    expect(getModeColor('survival')).toBe('text-[hsl(var(--destructive))]');
  });

  it('returns the warning HSL token for light mode', () => {
    expect(getModeColor('light')).toBe('text-[hsl(var(--warning))]');
  });

  it('returns the success HSL token for balanced mode', () => {
    expect(getModeColor('balanced')).toBe('text-[hsl(var(--success))]');
  });

  it('never returns a raw Tailwind palette class (dark-mode parity requirement)', () => {
    const rawPaletteClass = /-(rose|amber|emerald)-\d/;
    expect(getModeColor('survival')).not.toMatch(rawPaletteClass);
    expect(getModeColor('light')).not.toMatch(rawPaletteClass);
    expect(getModeColor('balanced')).not.toMatch(rawPaletteClass);
  });
});
