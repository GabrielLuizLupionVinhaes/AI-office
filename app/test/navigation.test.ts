import { describe, expect, it } from 'vitest';

import {
  allowFrameNavigation, allowWebPermission, isAllowedNavigation, OFFICE_CSP, officeResponseHeaders, routeNavigation,
  routeWindowOpen,
} from '../src/main/navigation.js';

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
  it('the office gets a strict CSP and other responses are left alone', () => {
    const directives = new Map(OFFICE_CSP.split(';').map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name!, values] as const;
    }));
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual(["'self'"]); // no inline scripts, no eval
    expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(directives.get('font-src')).toEqual(["'self'", 'data:']);
    expect(directives.get('connect-src')).toEqual(["'self'", 'ws://127.0.0.1:*']);
    expect(directives.get('worker-src')).toEqual(["'self'", 'blob:']); // the vendor music clock
    // "Minhas músicas": audio only from the office and the app's own track scheme (one listed file per number).
    expect(directives.get('media-src')).toEqual(["'self'", 'escritorio-music:']);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(OFFICE_CSP).not.toMatch(/unsafe-eval|https?:|\*\s|;\s*\*/);

    // Office responses (page, assets, API) get it, replacing any CSP the server sent; other headers stay.
    const headers = { 'content-type': ['text/html'], 'Content-Security-Policy': ["default-src *"], 'X-A': ['1'] };
    for (const url of [`${origin}/?token=${'a'.repeat(64)}`, `${origin}/assets/index.js`, `${origin}/ws?token=x`]) {
      expect(officeResponseHeaders(url, headers, origin), url).toEqual({
        'content-type': ['text/html'], 'X-A': ['1'], 'Content-Security-Policy': [OFFICE_CSP],
      });
    }
    expect(officeResponseHeaders(`${origin}/`, undefined, origin)).toEqual({ 'Content-Security-Policy': [OFFICE_CSP] });
    // Anything else is not touched.
    for (const url of ['https://example.com/', 'http://127.0.0.1:51235/', 'devtools://devtools/x', 'not a url']) {
      expect(officeResponseHeaders(url, headers, origin), url).toBeNull();
    }
  });

  it('frames only navigate inside the office', () => {
    // The main frame is decided by will-navigate (which sends web links to the system browser).
    expect(allowFrameNavigation('https://example.com/', true, origin)).toBe(true);
    // A subframe stays in the office or does not navigate at all.
    expect(allowFrameNavigation(`${origin}/assets/x.html`, false, origin)).toBe(true);
    for (const url of ['https://example.com/', 'http://127.0.0.1:51235/', 'javascript:alert(1)', 'data:text/html,x',
      'file:///C:/x', 'about:blank', 'not a url']) {
      expect(allowFrameNavigation(url, false, origin), url).toBe(false);
    }
  });

  it('web permissions are denied except clipboard writes from the office', () => {
    expect(allowWebPermission('clipboard-sanitized-write', `${origin}/?token=x`, origin)).toBe(true);
    expect(allowWebPermission('clipboard-sanitized-write', origin, origin)).toBe(true); // check handler: an origin
    expect(allowWebPermission('clipboard-sanitized-write', 'https://example.com/', origin)).toBe(false);
    expect(allowWebPermission('clipboard-sanitized-write', undefined, origin)).toBe(false);
    for (const permission of ['notifications', 'media', 'geolocation', 'clipboard-read', 'fullscreen', 'openExternal',
      'pointerLock', 'midi', 'hid', 'serial', 'usb', 'unknown']) {
      expect(allowWebPermission(permission, `${origin}/`, origin), permission).toBe(false);
    }
  });
});
