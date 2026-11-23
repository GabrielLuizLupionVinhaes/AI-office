// escritorio-ia: arquivo novo. Lista de servidores do app, atualizada por `hosts.onChange`.
import { useEffect, useState } from 'react';

import type { HostView } from './api.js';

export function useHosts(): HostView[] {
  const [hosts, setHosts] = useState<HostView[]>([]);
  useEffect(() => {
    const api = window.escritorio;
    if (!api) return;
    let alive = true;
    void api.hosts
      .list()
      .then((h) => alive && setHosts(h))
      .catch(() => {});
    const off = api.hosts.onChange((h) => setHosts(h));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return hosts;
}
