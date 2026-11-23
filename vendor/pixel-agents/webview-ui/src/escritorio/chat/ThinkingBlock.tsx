// escritorio-ia: arquivo novo. O raciocínio de uma resposta: recolhido por padrão, rótulo `Raciocínio`; nada
// quando vazio. O corpo só é montado quando aberto (pode ser longo).
import { useState } from 'react';

import { PixelIcon } from '../../components/ui/PixelIcon.js';
import { MarkdownView } from './MarkdownView.js';

export function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.trim() === '') return null;
  return (
    <div className="chat-thinking">
      <button
        type="button"
        className="flex items-center gap-6 text-xs text-text-muted hover:text-text cursor-pointer bg-transparent border-0 p-0"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <PixelIcon name={open ? 'down' : 'next'} />
        Raciocínio
      </button>
      {open && <MarkdownView text={text} className="chat-thinking-body" />}
    </div>
  );
}
