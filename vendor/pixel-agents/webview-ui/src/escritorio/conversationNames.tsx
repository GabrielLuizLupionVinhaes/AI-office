// escritorio-ia: arquivo novo. O nome da conversa de cada personagem remoto: a plaquinha acima da cabeça (sem
// seleção) e a primeira linha do painel (ToolOverlay). O nome vem do app: `chat.keyOf` + `chat.summaryOf` ao aparecer,
// e cada resumo que o app repassa (`chat.onAgentSummary`, inclusive depois de renomear).
import { useEffect, useRef, useState } from 'react';

import { OVERLAY_LABEL_Z_INDEX } from '../constants.js';
import type { AgentKey } from './api.js';

/** Quantos caracteres a plaquinha mostra antes do "…" (o nome inteiro aparece no painel, com o mouse em cima). */
export const NAME_TAG_MAX = 24;

export function nameTagText(name: string): string {
  const chars = [...name];
  return chars.length <= NAME_TAG_MAX ? name : `${chars.slice(0, NAME_TAG_MAX - 1).join('')}…`;
}

const keyString = (key: AgentKey) => `${key.hostAlias}/${key.agentId}`;

/** `{ id do personagem: nome da conversa }` dos personagens remotos entre `agentIds`; vazio fora do app. */
export function useConversationNames(agentIds: readonly number[]): Record<number, string> {
  const [names, setNames] = useState<Record<number, string>>({});
  /** Personagens já procurados (a chave, ou null enquanto a busca anda). */
  const keys = useRef(new Map<number, string | null>());
  /** O personagem de cada agente remoto. */
  const ids = useRef(new Map<string, number>());

  useEffect(() => {
    const api = window.escritorio;
    if (!api) return;
    return api.chat.onAgentSummary((key, summary) => {
      const id = ids.current.get(keyString(key));
      const name = summary?.name;
      if (id === undefined || typeof name !== 'string' || name === '') return;
      setNames((prev) => (prev[id] === name ? prev : { ...prev, [id]: name }));
    });
  }, []);

  const idsKey = agentIds.join(',');
  useEffect(() => {
    const api = window.escritorio;
    if (!api) return;
    const present = new Set(agentIds);
    for (const [id, key] of [...keys.current]) {
      if (present.has(id)) continue;
      keys.current.delete(id);
      if (key !== null) ids.current.delete(key);
    }
    setNames((prev) => {
      const kept = Object.entries(prev).filter(([id]) => present.has(Number(id)));
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
    });
    for (const id of agentIds) {
      if (keys.current.has(id)) continue;
      keys.current.set(id, null);
      void (async () => {
        const key = await api.chat.keyOf(id);
        if (!key || keys.current.get(id) !== null) return; // não é remoto, ou o personagem saiu
        const ks = keyString(key);
        keys.current.set(id, ks);
        ids.current.set(ks, id);
        const summary = await api.chat.summaryOf(key);
        const name = summary?.name;
        if (typeof name === 'string' && name !== '' && ids.current.get(ks) === id) {
          setNames((prev) => (prev[id] !== undefined ? prev : { ...prev, [id]: name })); // um resumo mais novo vence
        }
      })().catch(() => {
        if (keys.current.get(id) === null) keys.current.delete(id); // tenta de novo na próxima mudança
      });
    }
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return names;
}

/** A plaquinha: só o nome, acima da cabeça (ou do balão), no estilo do painel do escritório. */
export function ConversationNameTag({ name, left, bottom }: { name: string; left: number; bottom: number }) {
  return (
    <div
      className="absolute -translate-x-1/2 -translate-y-full pixel-panel border-border px-6 pt-1 pb-2 whitespace-nowrap pointer-events-none"
      style={{ left, top: bottom, zIndex: OVERLAY_LABEL_Z_INDEX, opacity: 0.9, fontSize: '18px', lineHeight: 1 }}
      data-testid="agent-name-tag"
    >
      {nameTagText(name)}
    </div>
  );
}
