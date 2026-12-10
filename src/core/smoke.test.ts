import { describe, expect, it } from 'vitest';
import {
  ensureReadableColor,
  getCardContrastPalette,
  getContrastFontColor,
  getContrastRatio
} from './layers';

describe('Lineage Studio v2 Phase A smoke check', () => {
  it('runs Vitest test runner cleanly', () => {
    expect(1 + 1).toBe(2);
  });

  it('computes WCAG-accessible contrast font colors for dark and light card backgrounds', () => {
    expect(getContrastFontColor('#09090b')).toBe('#f4f4f5');
    expect(getContrastFontColor('#ffffff')).toBe('#09090b');
    expect(getContrastFontColor('#facc15')).toBe('#09090b');

    const adjusted = ensureReadableColor('#2563eb', '#111114', 4.5);
    expect(getContrastRatio(adjusted, '#111114')).toBeGreaterThanOrEqual(4.5);

    const lightPalette = getCardContrastPalette('#fef08a', '#34d399');
    expect(lightPalette.isLightBg).toBe(true);
    expect(lightPalette.primary).toBe('#09090b');
    expect(getContrastRatio(lightPalette.accent, '#fef08a')).toBeGreaterThanOrEqual(4.5);
  });
});
