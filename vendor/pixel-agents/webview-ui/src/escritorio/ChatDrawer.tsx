// escritorio-ia: arquivo novo. Casca da gaveta de chat (à direita, redimensionável como o TerminalDrawer).
// O Plano 4 troca o corpo (ChatDrawerBody) pelo chat de verdade; as props do cabeçalho não mudam.
import type { MouseEvent as ReactMouseEvent } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { SIDE_PANEL_CONTENT_SHIFT_PX, TERMINAL_DRAWER_RESIZE_HANDLE_PX } from '../constants.js';
import { useSlidePanel } from '../hooks/useSlidePanel.js';

export interface ChatDrawerProps {
  title: string;
  /** `servidor · pasta`. */
  room: string;
  status: string;
  offline: boolean;
  isOpen: boolean;
  widthPx: number;
  onResizeStart: (e: ReactMouseEvent) => void;
  onClose: () => void;
}

function ChatDrawerBody() {
  return (
    <div className="flex-1 min-h-0 p-8 text-sm text-text-muted">
      O chat completo chega no Plano 4.
    </div>
  );
}

export function ChatDrawer({
  title,
  room,
  status,
  offline,
  isOpen,
  widthPx,
  onResizeStart,
  onClose,
}: ChatDrawerProps) {
  const { rendered, shown, panelTransition, contentTransition, onPanelTransitionEnd } =
    useSlidePanel(isOpen);

  return (
    <div className={`h-full shrink-0 ${rendered || isOpen ? 'flex' : 'hidden'}`}>
      <div
        className="h-full flex justify-start overflow-hidden bg-bg border-l-2 border-border"
        style={{ width: shown ? widthPx : 0, transition: panelTransition }}
        onTransitionEnd={onPanelTransitionEnd}
      >
        <div
          className="relative h-full shrink-0 flex flex-col"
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
          <div className="flex items-center justify-between gap-8 py-4 px-10 border-b border-border">
            <div className="flex flex-col min-w-0">
              <span className="text-accent-bright text-lg overflow-hidden text-ellipsis whitespace-nowrap">
                {title}
              </span>
              <span className="text-xs text-text-muted overflow-hidden text-ellipsis whitespace-nowrap">
                {room}
              </span>
              <span className={`text-xs ${offline ? 'text-danger' : 'text-text-muted'}`}>
                {status}
              </span>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} title="Fechar">
              <PixelIcon name="close" />
            </Button>
          </div>
          <ChatDrawerBody />
        </div>
      </div>
    </div>
  );
}
