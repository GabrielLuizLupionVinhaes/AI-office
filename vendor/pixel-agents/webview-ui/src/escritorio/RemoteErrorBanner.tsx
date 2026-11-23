// escritorio-ia: arquivo novo. O aviso de falha ao criar ou fechar um agente remoto, montado no escritório. Só no
// app (com `window.escritorio`): fora dele, o escritório se comporta como o original.
import { useEffect, useState } from 'react';

import { transport } from '../transport/index.js';
import { ErrorBanner } from './ErrorBanner.js';
import { remoteFailureText } from './remoteErrors.js';

export function RemoteErrorBanner() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.escritorio) return;
    return transport.onMessage((msg) => {
      const text = remoteFailureText(msg);
      if (text !== null) setMessage(text); // a falha mais recente substitui a anterior
    });
  }, []);
  return <ErrorBanner message={message} onDismiss={() => setMessage(null)} />;
}
