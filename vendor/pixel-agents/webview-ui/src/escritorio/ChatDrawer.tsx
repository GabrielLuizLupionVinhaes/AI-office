// escritorio-ia: arquivo novo. A gaveta de chat (à direita, redimensionável como o TerminalDrawer) com o chat de um
// agente remoto: cabeçalho (estado, modelo, modo, esforço, contexto, Parar), mensagens e a caixa de envio. O chat
// usa a fonte do sistema (`.chat-ui`, em chat/chatTheme.css), não a pixelada do escritório: é texto para ler.
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Fragment, useCallback, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { SIDE_PANEL_CONTENT_SHIFT_PX, TERMINAL_DRAWER_RESIZE_HANDLE_PX } from '../constants.js';
import { useSlidePanel } from '../hooks/useSlidePanel.js';
import type { AgentKey } from './api.js';
import './chat/chatTheme.css';
import { ChatHeader } from './chat/ChatHeader.js';
import type { ChatItem } from './chat/chatReducer.js';
import { Composer } from './chat/Composer.js';
import { MessageList } from './chat/MessageList.js';
import { useAgentChat } from './chat/useAgentChat.js';

export interface ChatDrawerProps {
  title: string;
  /** `servidor · pasta`. */
  room: string;
  /** O servidor do agente não está conectado. */
  offline: boolean;
  /** O agente aberto (null: nenhum). */
  agentKey: AgentKey | null;
  isOpen: boolean;
  widthPx: number;
  onResizeStart: (e: ReactMouseEvent) => void;
  onClose: () => void;
}

/** O modelo que respondeu por último (decide a janela de contexto); sem resposta, o pedido. */
function answeringModel(items: ChatItem[], requested: string | null): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === 'assistant' && item.model) return item.model;
  }
  return requested ?? '';
}

export function ChatDrawer({
  title,
  room,
  offline,
  agentKey,
  isOpen,
  widthPx,
  onResizeStart,
  onClose,
}: ChatDrawerProps) {
  const { rendered, shown, panelTransition, contentTransition, onPanelTransitionEnd } =
    useSlidePanel(isOpen);
  const chat = useAgentChat(agentKey);
  const { state } = chat;

  // A falha do último comando (envio, Parar, modelo, modo, esforço, nome), só para o agente de que veio.
  const keyId = agentKey ? `${agentKey.hostAlias}/${agentKey.agentId}` : null;
  const [failure, setFailure] = useState<{ id: string | null; message: string } | null>(null);
  const error = failure && failure.id === keyId ? failure.message : null;
  const run = useCallback(
    async (command: () => Promise<void>) => {
      setFailure(null);
      try {
        await command();
      } catch (e) {
        setFailure({ id: keyId, message: e instanceof Error && e.message !== '' ? e.message : 'Falha no comando.' });
        throw e;
      }
    },
    [keyId],
  );

  return (
    <div
      className={`h-full shrink-0 ${rendered || isOpen ? 'flex' : 'hidden'}`}
      data-testid="chat-drawer"
      data-agent-key={keyId ?? ''}
      data-open={isOpen ? 'true' : 'false'}
    >
      <div
        className="h-full flex justify-start overflow-hidden bg-bg border-l-2 border-border"
        style={{ width: shown ? widthPx : 0, transition: panelTransition }}
        onTransitionEnd={onPanelTransitionEnd}
      >
        <div
          className="chat-ui relative h-full shrink-0 flex flex-col"
          style={{
            width: widthPx - 2,
            transform: shown ? 'none' : `translateX(${SIDE_PANEL_CONTENT_SHIFT_PX}px)`,
            opacity: shown ? 1 : 0,
            transition: contentTransition,
          }}
        >
          <div
            className="absolute top-0 left-0 bottom-0 z-40 cursor-col-resize hover:bg-accent"
            style={{ width: TERMINAL_DRAWER_RESIZE_HANDLE_PX }}
            onMouseDown={onResizeStart}
            title="Arraste para redimensionar"
          />
          <ChatHeader
            key={`cabecalho:${keyId ?? ''}`} // um campo de nome aberto não passa para outro agente (chave própria: a do Fragment abaixo é a do agente)
            title={title}
            room={room}
            offline={offline}
            state={state.state}
            model={state.model}
            mode={state.mode}
            effort={state.effort}
            usedTokens={state.usedTokens}
            contextModel={answeringModel(state.items, state.model)}
            hostInfo={chat.hostInfo}
            onSetModel={(model) => run(() => chat.setModel(model))}
            onSetMode={(mode) => run(() => chat.setMode(mode))}
            onSetEffort={(effort) => run(() => chat.setEffort(effort))}
            onRename={(name) => run(() => chat.rename(name))}
            onInterrupt={() => run(() => chat.interrupt())}
            onClose={onClose}
          />
          {error !== null && (
            <div
              role="alert"
              className="flex items-start justify-between gap-8 px-10 py-4 text-xs text-danger border-b border-danger"
              data-testid="chat-error"
            >
              <span className="min-w-0 break-words">{error}</span>
              <Button variant="ghost" size="icon" onClick={() => setFailure(null)} title="Dispensar">
                <PixelIcon name="close" />
              </Button>
            </div>
          )}
          {/* Por agente (key): rascunho, texto devolvido por um envio que falhou e rolagem não passam ao próximo. */}
          <Fragment key={keyId ?? ''}>
            <MessageList
              items={state.items}
              firstSeq={state.firstSeq}
              hasMoreHistory={state.hasMoreHistory}
              loadError={chat.loadError}
              onLoadOlder={chat.loadOlder}
              onRespond={chat.respond}
            />
            <Composer offline={offline || agentKey === null} onSend={(text) => run(() => chat.send(text))} />
          </Fragment>
        </div>
      </div>
    </div>
  );
}
