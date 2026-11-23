import { describe, expect, it } from 'vitest';

import { isAllowedNavigation, routeNavigation, routeWindowOpen } from '../src/main/navigation.js';

const origin = 'http://127.0.0.1:51234';

describe('navigation', () => {
  it('blocks in-window navigation to other origins', () => {
    // The office itself (any path or query) stays in the window.
    for (const url of [`${origin}/`, `${origin}/?token=${'a'.repeat(64)}`, `${origin}/assets/x.png#y`]) {
      expect(isAllowedNavigation(url, origin), url).toBe(true);
    }
    // Everything else does not: other ports, hosts, schemes and garbage.
    for (const url of [
      'http://127.0.0.1:51235/', 'http://localhost:51234/', 'https://127.0.0.1:51234/', 'http://127.0.0.2:51234/',
      'https://example.com/', 'http://127.0.0.1:51234@evil.example/', 'file:///C:/Windows/win.ini',
      'javascript:alert(1)', 'data:text/html,<b>x</b>', 'about:blank', 'chrome://settings', 'not a url', '',
    ]) {
      expect(isAllowedNavigation(url, origin), url).toBe(false);
    }

    // An external web link opens in the system browser, and the window stays on the office.
    const opened: string[] = [];
    const open = (url: string) => { opened.push(url); };
    expect(routeNavigation('https://docs.example.com/a?b=1', origin, open)).toBe(false);
    expect(routeNavigation('http://example.com/', origin, open)).toBe(false);
    expect(opened).toEqual(['https://docs.example.com/a?b=1', 'http://example.com/']);

    // Other schemes are neither followed nor handed to the system.
    for (const url of ['file:///C:/x', 'javascript:alert(1)', 'ms-settings:privacy', 'smb://share/x', 'not a url']) {
      expect(routeNavigation(url, origin, open), url).toBe(false);
    }
    expect(opened).toHaveLength(2);

    // In-office navigation is allowed and nothing is opened outside.
    expect(routeNavigation(`${origin}/?token=x`, origin, open)).toBe(true);
    expect(opened).toHaveLength(2);

    // New windows are always denied; external web links still go to the browser.
    expect(routeWindowOpen('https://github.com/pixel-agents-hq/pixel-agents', origin, open)).toEqual({ action: 'deny' });
    expect(routeWindowOpen(`${origin}/popup`, origin, open)).toEqual({ action: 'deny' });
    expect(routeWindowOpen('file:///C:/x', origin, open)).toEqual({ action: 'deny' });
    expect(opened).toEqual([
      'https://docs.example.com/a?b=1', 'http://example.com/', 'https://github.com/pixel-agents-hq/pixel-agents',
    ]);
  });
});
