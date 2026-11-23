// escritorio-ia: arquivo novo. Os itens do chat, na ordem: mensagens, respostas (Markdown, raciocínio e o modelo
// real), ferramentas, pedidos, fins de turno e avisos. Segue o fim enquanto o usuário está nele e pede a página
// anterior do histórico ao chegar ao topo.
import type { Decision } from '@escritorio-ia/protocol';
import { useLayoutEffect, useRef } from 'react';

import type { ChatItem } from './chatReducer.js';
import { MarkdownView } from './MarkdownView.js';
import { RequestCard } from './RequestCard.js';
import { ThinkingBlock } from './ThinkingBlock.js';
import { ToolCard } from './ToolCard.js';

/** A esta distância do fim (px), o usuário "está no fim": itens novos rolam a lista. */
const STICK_PX = 32;
/** A esta distância do topo (px), a página anterior é pedida. */
const TOP_PX = 48;

const NOTICE_COLOR = {
  info: 'border-status-active text-text-muted',
  warn: 'border-warning text-warning',
  error: 'border-danger text-danger',
} as const;

/** Segundos em pt-BR, com uma casa (`4,2`). */
export function formatSeconds(ms: number): string {
  return (Math.max(0, ms) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

function itemKey(item: ChatItem): string {
  // Estável enquanto o item vive: uma bolha em andamento mantém o seq do primeiro trecho ao ganhar o id final.
  switch (item.kind) {
    case 'tool':
      return `tool:${item.toolUseId}`;
    case 'request':
      return `request:${item.request.requestId}`;
    default:
      return `${item.kind}:${item.seq}`;
  }
}

function Item({
  item,
  onRespond,
}: {
  item: ChatItem;
  onRespond: (requestId: string, decision: Decision) => Promise<void>;
}) {
  switch (item.kind) {
    case 'user':
      return (
        <div
          className="self-end max-w-[85%] flex flex-col items-end gap-2"
          data-testid="chat-user"
          data-queued={item.queued ? 'true' : 'false'}
        >
          <div className="px-8 py-4 bg-active-bg border border-border text-sm whitespace-pre-wrap break-words">
            {item.text}
          </div>
          {item.queued && <span className="text-xs text-text-muted">na fila</span>}
        </div>
      );
    case 'assistant':
      // Uma mensagem só com ferramentas não tem texto: os cartões dela vêm logo depois.
      if (item.text === '' && item.thinking.trim() === '') return null;
      return (
        <div
          className="flex flex-col gap-4 text-sm"
          data-testid="chat-assistant"
          data-streaming={item.streaming ? 'true' : 'false'}
        >
          <ThinkingBlock text={item.thinking} />
          {item.text !== '' && <MarkdownView text={item.text} testId="assistant-text" />}
          {item.streaming && <span className="text-xs text-text-muted">escrevendo…</span>}
          {item.model && (
            <span className="text-xs text-text-muted opacity-70" data-testid="assistant-model">
              {item.model}
            </span>
          )}
        </div>
      );
    case 'tool':
      return <ToolCard item={item} />;
    case 'request':
      return <RequestCard item={item} onRespond={onRespond} />;
    case 'turn':
      return (
        <div
          className={`text-xs text-center ${item.isError ? 'text-danger' : 'text-text-muted'}`}
          data-testid="chat-turn"
          data-error={item.isError ? 'true' : 'false'}
        >
          {item.isError ? 'concluído com erro em ' : 'concluído em '}
          {formatSeconds(item.durationMs)}s
        </div>
      );
    case 'notice':
      return (
        <div
          className={`px-6 py-2 text-xs border-l-2 bg-bg-dark ${NOTICE_COLOR[item.level]}`}
          data-testid="chat-notice"
          data-level={item.level}
        >
          {item.message}
        </div>
      );
  }
}

export interface MessageListProps {
  items: ChatItem[];
  firstSeq: number | null;
  hasMoreHistory: boolean;
  loadError: string | null;
  onLoadOlder: () => Promise<void>;
  onRespond: (requestId: string, decision: Decision) => Promise<void>;
}

export function MessageList({ items, firstSeq, hasMoreHistory, loadError, onLoadOlder, onRespond }: MessageListProps) {
  const ref = useRef<HTMLDivElement>(null);
  /** O usuário está no fim da lista (começa lá). */
  const stick = useRef(true);
  const last = useRef<{ firstKey: string | null; height: number }>({ firstKey: null, height: 0 });
  // Só depois da primeira página: antes dela, o histórico ainda está chegando.
  const canLoadOlder = hasMoreHistory && firstSeq !== null;

  const loadOlder = () => void onLoadOlder().catch(() => {}); // a falha aparece em loadError

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_PX;
    if (el.scrollTop <= TOP_PX && canLoadOlder) loadOlder();
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const firstKey = items.length > 0 ? itemKey(items[0]!) : null;
    if (stick.current) {
      el.scrollTop = el.scrollHeight;
    } else if (last.current.firstKey !== null && firstKey !== last.current.firstKey) {
      // Uma página antiga entrou em cima: as mesmas mensagens continuam à vista.
      el.scrollTop += el.scrollHeight - last.current.height;
    }
    last.current = { firstKey, height: el.scrollHeight };
  }, [items]);

  return (
    <div
      ref={ref}
      role="log"
      aria-label="Mensagens"
      data-testid="chat-messages"
      className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-8 p-10"
      onScroll={onScroll}
    >
      {loadError !== null ? (
        <div role="alert" className="flex items-center justify-between gap-8 px-6 py-4 text-xs text-danger border border-danger">
          <span className="min-w-0 break-words">{loadError}</span>
          <button type="button" className="shrink-0 underline text-danger bg-transparent border-0 cursor-pointer" onClick={loadOlder}>
            Tentar de novo
          </button>
        </div>
      ) : (
        canLoadOlder && (
          <button
            type="button"
            className="self-center text-xs text-text-muted hover:text-text bg-transparent border-0 cursor-pointer"
            onClick={loadOlder}
          >
            Carregar mensagens anteriores
          </button>
        )
      )}
      {items.length === 0 && !hasMoreHistory && loadError === null && (
        <div className="m-auto text-sm text-text-muted">Nenhuma mensagem ainda.</div>
      )}
      {items.map((item) => (
        <Item key={itemKey(item)} item={item} onRespond={onRespond} />
      ))}
    </div>
  );
}
