// escritorio-ia: arquivo novo. A caixa de mensagem do chat: cresce até 8 linhas; Enter envia e Shift+Enter quebra
// a linha. Com o agente trabalhando a mensagem vai mesmo assim (fila do SDK). Desabilitada com o servidor offline.
import type { KeyboardEvent } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';

const MAX_LINES = 8;
const FALLBACK_LINE_PX = 18;
const OFFLINE_TEXT = 'Servidor offline — reconectando…';
const PLACEHOLDER = 'Escreva a mensagem…';

const px = (value: string) => parseFloat(value) || 0;

/** Altura do conteúdo, até `MAX_LINES` linhas; além disso, a caixa rola. */
function autoGrow(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  el.style.height = 'auto';
  if (el.scrollHeight === 0) return; // sem layout (gaveta fechada ou fora da tela)
  const style = window.getComputedStyle(el);
  const line = px(style.lineHeight) || FALLBACK_LINE_PX;
  const border = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const max = line * MAX_LINES + px(style.paddingTop) + px(style.paddingBottom) + border;
  const content = el.scrollHeight + border; // box-sizing: border-box
  el.style.height = `${Math.min(content, max)}px`;
  el.style.overflowY = content > max ? 'auto' : 'hidden';
}

export function Composer({
  offline,
  onSend,
}: {
  offline: boolean;
  /** Rejeita se o envio falhar: o texto volta para a caixa. */
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => autoGrow(ref.current), [text]);

  const empty = text.trim() === '';

  const submit = () => {
    if (offline || empty) return;
    const sent = text;
    setText('');
    // Falhou: o texto volta, a menos que o usuário já tenha começado outro.
    onSend(sent).catch(() => setText((current) => (current === '' ? sent : current)));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return; // Shift+Enter: nova linha
    e.preventDefault();
    submit();
  };

  return (
    <div className="flex items-end gap-6 p-8 border-t border-border">
      <textarea
        ref={ref}
        aria-label="Mensagem"
        data-testid="chat-input"
        rows={1}
        className="flex-1 min-w-0 resize-none px-6 py-4 text-sm leading-[18px] bg-bg-dark text-text border border-border disabled:opacity-60"
        placeholder={offline ? OFFLINE_TEXT : PLACEHOLDER}
        value={text}
        disabled={offline}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        className="shrink-0 px-10 py-4 text-sm border border-accent bg-accent text-text-on-accent cursor-pointer disabled:opacity-50 disabled:cursor-default"
        disabled={offline || empty}
        data-testid="chat-send"
        onClick={submit}
      >
        Enviar
      </button>
    </div>
  );
}
