// escritorio-ia: arquivo novo. O resumo do que aconteceu com o app fechado (Ruling P4-R4): uma faixa no topo do
// escritório, que o usuário dispensa; o app manda uma por abertura, depois que os servidores conectam. Só no app.
import { useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';

export function AwayBanner() {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    const away = typeof window === 'undefined' ? undefined : window.escritorio?.away;
    if (!away) return;
    let alive = true;
    const off = away.onChange((next) => setText(next));
    // Calculado antes de a página carregar (ou antes de uma recarga): o app ainda o guarda.
    void away.get().then(
      (current) => {
        if (alive && current !== null) setText((shown) => shown ?? current);
      },
      () => {},
    );
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (text === null) return null;
  const dismiss = () => {
    setText(null);
    window.escritorio?.away.dismiss();
  };
  return (
    <div
      role="status"
      data-testid="away-banner"
      className="absolute top-72 left-1/2 -translate-x-1/2 z-30 max-w-[min(560px,calc(100%-16px))] flex items-start gap-8 py-4 px-8 bg-bg border-2 border-accent text-xs text-text"
    >
      <span className="min-w-0 break-words" data-testid="away-text">
        {text}
      </span>
      <Button variant="ghost" size="icon" onClick={dismiss} title="Dispensar" data-testid="away-dismiss">
        <PixelIcon name="close" />
      </Button>
    </div>
  );
}
