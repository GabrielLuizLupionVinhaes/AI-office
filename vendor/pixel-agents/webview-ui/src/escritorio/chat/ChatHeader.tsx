// escritorio-ia: arquivo novo. Cabeçalho do chat: nome, `servidor · pasta`, selo de estado, seletores de modelo,
// modo e esforço, barra de contexto e o botão Parar (só enquanto o agente trabalha).
import { AGENT_NAME_MAX, type AgentState, type EffortLevel, type HostInfo, type PermissionModeId } from '@escritorio-ia/protocol';
import { useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import { PixelIcon } from '../../components/ui/PixelIcon.js';

const STATE_BADGE: Record<AgentState, string> = {
  working: 'Trabalhando',
  waiting: 'Esperando você',
  idle: 'Pronto',
  sleeping: 'Dormindo',
  error: 'Erro',
  closed: 'Encerrado',
};
const OFFLINE_BADGE = 'Servidor offline';

const BADGE_COLOR: Record<AgentState, string> = {
  working: 'border-status-active text-status-active',
  waiting: 'border-status-permission text-status-permission',
  idle: 'border-status-success text-status-success',
  sleeping: 'border-border text-text-muted',
  error: 'border-danger text-danger',
  closed: 'border-border text-text-muted',
};

/** Rótulos dos modos (Global Constraints). */
export const MODE_LABEL: Record<PermissionModeId, string> = {
  default: 'Manual',
  acceptEdits: 'Aceitar edições',
  plan: 'Plano',
  auto: 'Auto',
  bypassPermissions: 'Ignorar permissões',
};
const BASE_MODES: PermissionModeId[] = ['default', 'acceptEdits', 'plan', 'auto'];

export function badgeText(state: AgentState, offline: boolean): string {
  return offline ? OFFLINE_BADGE : STATE_BADGE[state];
}

export interface ModeOption {
  value: PermissionModeId;
  label: string;
  disabled: boolean;
}

/**
 * Os modos do seletor: os quatro de sempre que o servidor oferece; `bypassPermissions` só se o servidor o listar e
 * o agente não rodar como root. `Auto` fica desabilitado quando o modelo atual não tem o modo automático.
 */
export function modeOptions(
  hostInfo: HostInfo | null,
  model: string | null,
  current: PermissionModeId | null,
): ModeOption[] {
  const offered = hostInfo?.permissionModes ?? BASE_MODES;
  const modes = BASE_MODES.filter((m) => offered.includes(m));
  if (hostInfo && !hostInfo.isRoot && offered.includes('bypassPermissions')) modes.push('bypassPermissions');
  // O modo atual sempre aparece (o seletor mostra o que vale), menos o bypass, que só entra pela regra acima.
  if (current && current !== 'bypassPermissions' && !modes.includes(current)) modes.push(current);
  const noAuto = hostInfo?.models.find((m) => m.value === model)?.supportsAutoMode === false;
  return modes.map((value) => ({ value, label: MODE_LABEL[value], disabled: value === 'auto' && noAuto }));
}

/** Os modelos do servidor (`displayName`); o atual entra pelo id se o servidor não o listar. */
export function modelOptions(hostInfo: HostInfo | null, current: string | null): Array<{ value: string; label: string }> {
  const options = (hostInfo?.models ?? []).map((m) => ({ value: m.value, label: m.displayName }));
  if (current && !options.some((o) => o.value === current)) options.push({ value: current, label: current });
  return options;
}

/** Rótulos do esforço (`/effort` do Claude Code); `Padrão` é o do modelo. */
export const EFFORT_LABEL: Record<EffortLevel, string> = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
  xhigh: 'Extra alto',
  max: 'Máximo',
};
export const EFFORT_DEFAULT_LABEL = 'Padrão';

export const EFFORT_LOADING_TITLE = 'Carregando os modelos do servidor…';
export const EFFORT_OLD_SERVICE_TITLE =
  'O serviço deste servidor ainda não tem esforço: ele é atualizado numa próxima conexão sem agentes trabalhando.';
export const EFFORT_NO_LEVELS_TITLE = 'Este modelo não tem níveis de esforço.';

/**
 * O seletor de esforço: `Padrão` e os níveis que o modelo atual aceita; o nível escolhido continua à vista mesmo se
 * o modelo não o tiver (o Claude Code o rebaixa), e dá para voltar ao `Padrão`. Sem níveis e sem nível escolhido,
 * fica desligado, com o motivo: carregando, serviço 0.1.0 (antes da atualização) ou modelo sem esforço.
 */
export function effortOptions(
  hostInfo: HostInfo | null,
  model: string | null,
  current: EffortLevel | null,
): { options: Array<{ value: EffortLevel | ''; label: string }>; disabled: boolean; title: string | undefined } {
  const row = hostInfo?.models.find((m) => m.value === model);
  const levels = row?.effortLevels ?? [];
  const shown: EffortLevel[] = [...levels];
  if (current && !shown.includes(current)) shown.push(current);
  const disabled = shown.length === 0;
  const title = !disabled
    ? undefined
    : !hostInfo
      ? EFFORT_LOADING_TITLE
      : row && row.effortLevels === undefined
        ? EFFORT_OLD_SERVICE_TITLE
        : EFFORT_NO_LEVELS_TITLE;
  return {
    options: [
      { value: '', label: EFFORT_DEFAULT_LABEL },
      ...shown.map((value) => ({ value, label: EFFORT_LABEL[value] })),
    ],
    disabled,
    title,
  };
}

/** Janela de contexto (Global Constraints do Plano 3): 1 000 000; 200 000 para os ids com `haiku-4-5`. */
export function contextWindowFor(model: string): number {
  return model.includes('haiku-4-5') ? 200_000 : 1_000_000;
}

export function contextPercent(usedTokens: number, model: string): number {
  const pct = Math.round((usedTokens / contextWindowFor(model)) * 100);
  return Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
}

const select =
  'min-w-0 max-w-[160px] px-4 py-2 text-sm bg-bg-dark text-text border border-border disabled:opacity-50';

function ContextBar({ usedTokens, model }: { usedTokens: number; model: string }) {
  const pct = contextPercent(usedTokens, model);
  const fill = pct >= 90 ? 'bg-danger' : pct >= 75 ? 'bg-warning' : 'bg-accent';
  const tokens = `${usedTokens.toLocaleString('pt-BR')} de ${contextWindowFor(model).toLocaleString('pt-BR')} tokens`;
  return (
    <div className="flex items-center gap-6 min-w-0" title={tokens}>
      <div
        role="progressbar"
        aria-label="Contexto"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="w-80 h-8 shrink-0 bg-bg-dark border border-border"
      >
        <div className={`h-full ${fill}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-text-muted whitespace-nowrap">{pct}% do contexto</span>
    </div>
  );
}

const TITLE_CLASS = 'text-accent-bright text-lg overflow-hidden text-ellipsis whitespace-nowrap';

/**
 * O nome da conversa. Com o servidor conectado, um clique o troca por um campo: Enter ou sair do campo salva, Esc
 * cancela; vazio ou igual ao atual não envia nada. O nome novo chega pelo resumo do agente (o serviço confirma).
 */
function ChatTitle({
  title,
  onRename,
}: {
  title: string;
  /** Sem ela (servidor offline), o nome é só texto. */
  onRename: ((name: string) => Promise<void>) | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Enter e Esc fecham o campo; o blur que pode vir junto não salva de novo.
  const finished = useRef(false);

  if (draft === null) {
    return (
      <button
        type="button"
        className={`${TITLE_CLASS} min-w-0 max-w-full text-left p-0 bg-transparent border-0 ${onRename ? 'cursor-text hover:underline' : 'cursor-default'}`}
        data-testid="chat-title"
        title={onRename ? 'Clique para renomear' : undefined}
        disabled={!onRename}
        onClick={() => {
          finished.current = false;
          setDraft(title);
        }}
      >
        {title}
      </button>
    );
  }

  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const name = draft.trim();
    setDraft(null);
    if (save && onRename && name !== '' && name !== title) void onRename(name).catch(() => {}); // a gaveta mostra o erro
  };
  return (
    <input
      type="text"
      aria-label="Nome da conversa"
      data-testid="chat-title-input"
      autoFocus
      maxLength={AGENT_NAME_MAX}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation(); // o Esc é do campo, não da gaveta
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
      className="min-w-0 px-4 text-lg text-text bg-bg-dark border border-border"
    />
  );
}

export interface ChatHeaderProps {
  title: string;
  room: string;
  offline: boolean;
  state: AgentState;
  model: string | null;
  mode: PermissionModeId | null;
  effort: EffortLevel | null;
  usedTokens: number | null;
  /** O modelo que decide a janela de contexto (o que respondeu por último, ou o pedido). */
  contextModel: string;
  hostInfo: HostInfo | null;
  onSetModel: (model: string) => Promise<void>;
  onSetMode: (mode: PermissionModeId) => Promise<void>;
  onSetEffort: (effort: EffortLevel | null) => Promise<void>;
  onRename: (name: string) => Promise<void>;
  onInterrupt: () => Promise<void>;
  onClose: () => void;
}

export function ChatHeader({
  title,
  room,
  offline,
  state,
  model,
  mode,
  effort,
  usedTokens,
  contextModel,
  hostInfo,
  onSetModel,
  onSetMode,
  onSetEffort,
  onRename,
  onInterrupt,
  onClose,
}: ChatHeaderProps) {
  const [stopping, setStopping] = useState(false);
  const models = modelOptions(hostInfo, model);
  const modes = modeOptions(hostInfo, model, mode);
  const efforts = effortOptions(hostInfo, model, effort);
  const badge = badgeText(state, offline);

  const stop = () => {
    if (stopping) return;
    setStopping(true);
    void onInterrupt()
      .catch(() => {}) // a gaveta mostra o erro
      .finally(() => setStopping(false));
  };

  return (
    <div className="flex flex-col gap-4 py-4 px-10 border-b border-border">
      <div className="flex items-start justify-between gap-8">
        <div className="flex flex-col min-w-0">
          <ChatTitle title={title} onRename={offline ? null : onRename} />
          <span className="text-xs text-text-muted overflow-hidden text-ellipsis whitespace-nowrap">{room}</span>
        </div>
        <div className="flex items-center gap-6 shrink-0">
          <span
            className={`px-4 text-xs border ${offline ? 'border-danger text-danger' : BADGE_COLOR[state]}`}
            data-testid="chat-state"
            data-state={state}
            data-offline={offline ? 'true' : 'false'}
          >
            {badge}
          </span>
          <Button variant="ghost" size="icon" onClick={onClose} title="Fechar" data-testid="chat-close">
            <PixelIcon name="close" />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-10 gap-y-4 text-sm">
        <label className="flex items-center gap-4">
          <span className="text-text-muted">Modelo</span>
          <select
            aria-label="Modelo"
            data-testid="chat-model"
            className={select}
            value={model ?? ''}
            disabled={offline || !hostInfo}
            onChange={(e) => void onSetModel(e.target.value).catch(() => {})}
          >
            {models.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-4">
          <span className="text-text-muted">Modo</span>
          <select
            aria-label="Modo"
            data-testid="chat-mode"
            className={select}
            value={mode ?? ''}
            disabled={offline}
            onChange={(e) => void onSetMode(e.target.value as PermissionModeId).catch(() => {})}
          >
            {modes.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-4">
          <span className="text-text-muted">Esforço</span>
          <select
            aria-label="Esforço"
            data-testid="chat-effort"
            className={select}
            value={effort ?? ''}
            disabled={offline || efforts.disabled}
            title={efforts.title}
            onChange={(e) => {
              const value = e.target.value;
              void onSetEffort(value === '' ? null : (value as EffortLevel)).catch(() => {});
            }}
          >
            {efforts.options.map((o) => (
              <option key={o.value || 'default'} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(usedTokens !== null || (state === 'working' && !offline)) && (
        <div className="flex items-center justify-between gap-8 min-h-20">
          {usedTokens !== null ? <ContextBar usedTokens={usedTokens} model={contextModel} /> : <span />}
          {state === 'working' && !offline && (
            <button
              type="button"
              className="px-8 py-2 text-sm border border-danger text-danger bg-transparent cursor-pointer hover:bg-btn-hover disabled:opacity-50 disabled:cursor-default"
              disabled={stopping}
              data-testid="chat-stop"
              onClick={stop}
            >
              Parar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
