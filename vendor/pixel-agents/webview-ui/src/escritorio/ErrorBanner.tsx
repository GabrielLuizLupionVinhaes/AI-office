// escritorio-ia: arquivo novo. Faixa de aviso discreta, que o usuário dispensa (falha ao criar ou fechar um agente).
import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';

export function ErrorBanner({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  if (message === null) return null;
  return (
    <div
      role="alert"
      className="absolute top-40 left-1/2 -translate-x-1/2 z-30 max-w-[min(560px,calc(100%-16px))] flex items-start gap-8 py-4 px-8 bg-bg border-2 border-danger text-xs text-danger"
    >
      <span className="min-w-0 break-words">{message}</span>
      <Button variant="ghost" size="icon" onClick={onDismiss} title="Dispensar">
        <PixelIcon name="close" />
      </Button>
    </div>
  );
}
