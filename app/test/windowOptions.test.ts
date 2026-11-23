import { describe, expect, it } from 'vitest';

import { MOBILE_MEDIA_QUERY } from '../../vendor/pixel-agents/webview-ui/src/constants.js';
import { mobileBreakpointPx, windowSizeOptions } from '../src/main/windowOptions.js';

/** The `max-width` clauses of a media query, evaluated for a viewport this wide (any pointer). */
function anyMaxWidthMatches(query: string, widthPx: number): boolean {
  return [...query.matchAll(/max-width:\s*(\d+)px/g)].some((m) => widthPx <= Number(m[1]));
}

describe('window size', () => {
  it('reads the widest max-width of the vendor mobile query', () => {
    expect(mobileBreakpointPx('(max-width: 768px), ((pointer: coarse) and (max-width: 1024px))')).toBe(1024);
    expect(mobileBreakpointPx('(max-width: 600px)')).toBe(600);
    expect(() => mobileBreakpointPx('(pointer: coarse)')).toThrow(/max-width/);
  });

  it('never lets the page narrow into the mobile shell (which has no chat drawer)', () => {
    const options = windowSizeOptions();
    // The minimum is the page size (not the frame), wider than every mobile clause, touch screens included.
    expect(options.useContentSize).toBe(true);
    expect(options.minWidth).toBeGreaterThan(mobileBreakpointPx(MOBILE_MEDIA_QUERY));
    expect(anyMaxWidthMatches(MOBILE_MEDIA_QUERY, options.minWidth)).toBe(false);
    expect(anyMaxWidthMatches(MOBILE_MEDIA_QUERY, options.minWidth - 1)).toBe(true);
    expect(options.minHeight).toBeGreaterThan(0);
    // The default size respects the minimum.
    expect(options.width).toBeGreaterThanOrEqual(options.minWidth);
    expect(options.height).toBeGreaterThanOrEqual(options.minHeight);
  });
});
