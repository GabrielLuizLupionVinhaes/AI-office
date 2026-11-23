import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ChatDrawer } from '../../src/escritorio/ChatDrawer.js';

describe('ChatDrawer', () => {
  // useSlidePanel lê window.matchMedia; o ambiente de teste é node (sem DOM).
  beforeAll(() => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  });
  const props = {
    title: 'app #1',
    room: 'vps · /srv/app',
    status: 'working',
    offline: false,
    isOpen: true,
    widthPx: 480,
    onResizeStart: () => {},
    onClose: () => {},
  };
  it('mostra cabeçalho, corpo e fechar', () => {
    const html = renderToStaticMarkup(<ChatDrawer {...props} />);
    expect(html).toContain('app #1');
    expect(html).toContain('vps · /srv/app');
    expect(html).toContain('O chat completo chega no Plano 4.');
    expect(html).toContain('Fechar');
  });
  it('mostra servidor offline', () => {
    const html = renderToStaticMarkup(<ChatDrawer {...props} offline status="servidor offline" />);
    expect(html).toContain('servidor offline');
  });
});
