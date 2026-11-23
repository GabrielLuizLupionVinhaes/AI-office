// escritorio-ia: arquivo novo. Cartão de um pedido do agente: permissão, pergunta ou plano. Pedido já resolvido
// (em qualquer lugar) vira só leitura e nunca envia nada; enquanto a resposta viaja os botões ficam desabilitados e
// um erro volta para o cartão. As pré-visualizações são sempre texto, nunca HTML.
import type { Decision, PendingRequest } from '@escritorio-ia/protocol';
import { describeTool } from '@escritorio-ia/protocol';
import { useRef, useState } from 'react';

import type { ChatItem, RequestOutcome } from './chatReducer.js';
import { DiffView } from './DiffView.js';
import { MarkdownView } from './MarkdownView.js';
import './cards.css';

type RequestItem = Extract<ChatItem, { kind: 'request' }>;
type Obj = Record<string, unknown>;

const OUTCOME_LABEL: Record<RequestOutcome, string> = {
  allowed: 'Permitido',
  denied: 'Negado',
  answered: 'Respondido',
  cancelled: 'Cancelado',
};

const DEFAULT_DENY = 'Negado pelo usuário';
const DEFAULT_REPLAN = 'Continue planejando.';
const NO_ANSWER: Decision = { kind: 'deny', message: 'O usuário preferiu não responder.' };
const UNREADABLE_QUESTION = 'Não foi possível ler esta pergunta.';

const asObj = (v: unknown): Obj => (v !== null && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

interface Question {
  question: string;
  header: string;
  multiSelect: boolean;
  options: string[];
}

/** As perguntas do pedido; nenhuma se alguma não der para ler (sem o texto, a resposta não teria chave). */
function questionsOf(input: Obj): Question[] {
  const list = Array.isArray(input.questions) ? input.questions : [];
  const questions = list.map((q) => {
    const o = asObj(q);
    const options = Array.isArray(o.options) ? o.options.map((opt) => str(asObj(opt).label)).filter(Boolean) : [];
    return { question: str(o.question), header: str(o.header), multiSelect: o.multiSelect === true, options };
  });
  return questions.every((q) => q.question !== '') ? questions : [];
}

const btn =
  'px-8 py-4 text-sm border border-border bg-btn-bg text-text cursor-pointer hover:bg-btn-hover disabled:opacity-50 disabled:cursor-default';
const btnPrimary =
  'px-8 py-4 text-sm border border-accent bg-accent text-text-on-accent cursor-pointer disabled:opacity-50 disabled:cursor-default';
const field = 'w-full px-6 py-4 text-sm bg-bg-dark text-text border border-border';

function Preview({ request }: { request: PendingRequest }) {
  const input = asObj(request.input);
  if (request.toolName === 'Bash' && typeof input.command === 'string') {
    return <pre className="chat-mono chat-pre p-6 bg-bg-dark border border-border">{input.command}</pre>;
  }
  if (request.toolName === 'Edit') {
    return <DiffView path={str(input.file_path)} oldText={str(input.old_string)} newText={str(input.new_string)} />;
  }
  if (request.toolName === 'Write') {
    return <DiffView path={str(input.file_path)} oldText="" newText={str(input.content)} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {request.description && <div className="text-sm">{request.description}</div>}
      <pre className="chat-mono chat-pre p-6 bg-bg-dark border border-border">
        {JSON.stringify(request.input, null, 2) ?? ''}
      </pre>
    </div>
  );
}

function QuestionForm({
  requestId,
  questions,
  disabled,
  onSubmit,
  onSkip,
}: {
  /** Nos nomes dos grupos de opções: duas perguntas abertas não dividem o mesmo grupo. */
  requestId: string;
  questions: Question[];
  disabled: boolean;
  onSubmit: (answers: Record<string, string>) => void;
  /** `Não responder`: o agente segue sem a resposta (também para uma pergunta que não deu para ler). */
  onSkip: () => void;
}) {
  // Por pergunta: as opções marcadas (uma só nas de escolha única) e o texto livre.
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''));

  const answerOf = (i: number): string => {
    const q = questions[i]!;
    const extra = other[i]!.trim();
    if (!q.multiSelect && extra !== '') return extra;
    return [...picked[i]!, ...(extra !== '' ? [extra] : [])].join(', ');
  };
  const complete = questions.length > 0 && questions.every((_, i) => answerOf(i) !== '');
  const setAt = <T,>(list: T[], i: number, value: T) => list.map((v, j) => (j === i ? value : v));

  return (
    <div className="flex flex-col gap-6">
      {questions.length === 0 && <div className="text-sm text-text-muted">{UNREADABLE_QUESTION}</div>}
      {questions.map((q, i) => (
        <fieldset key={i} className="m-0 p-0 border-0 flex flex-col gap-3" disabled={disabled}>
          <legend className="p-0 text-sm">
            {q.header !== '' && <span className="text-xs text-text-muted">{q.header} · </span>}
            {q.question}
          </legend>
          {q.options.map((label) => {
            const checked = picked[i]!.includes(label);
            return (
              <label key={label} className="flex items-center gap-6 text-sm cursor-pointer">
                <input
                  type={q.multiSelect ? 'checkbox' : 'radio'}
                  name={`${requestId}:q${i}`}
                  checked={checked}
                  onChange={() => {
                    if (q.multiSelect) {
                      setPicked(setAt(picked, i, checked ? picked[i]!.filter((l) => l !== label) : [...picked[i]!, label]));
                    } else {
                      setPicked(setAt(picked, i, [label]));
                      setOther(setAt(other, i, ''));
                    }
                  }}
                />
                {label}
              </label>
            );
          })}
          <input
            type="text"
            className={field}
            aria-label={questions.length > 1 ? `Outra resposta (${q.header || q.question})` : 'Outra resposta'}
            placeholder="Outra resposta"
            value={other[i]}
            onChange={(e) => {
              setOther(setAt(other, i, e.target.value));
              if (!q.multiSelect && e.target.value.trim() !== '') setPicked(setAt(picked, i, []));
            }}
          />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-4">
        {questions.length > 0 && (
          <button
            type="button"
            className={btnPrimary}
            disabled={disabled || !complete}
            onClick={() => onSubmit(Object.fromEntries(questions.map((q, i) => [q.question, answerOf(i)])))}
          >
            Responder
          </button>
        )}
        <button type="button" className={btn} disabled={disabled} onClick={onSkip}>
          Não responder
        </button>
      </div>
    </div>
  );
}

export function RequestCard({
  item,
  onRespond,
}: {
  item: RequestItem;
  onRespond: (requestId: string, decision: Decision) => Promise<void>;
}) {
  const { request, outcome } = item;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState('');
  const inFlight = useRef(false);

  const title =
    request.kind === 'plan'
      ? 'Plano proposto'
      : request.kind === 'question'
        ? 'O agente tem uma pergunta'
        : (request.displayName ?? describeTool(request.toolName, request.input));

  const send = async (decision: Decision) => {
    if (outcome !== null || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await onRespond(request.requestId, decision);
    } catch (e) {
      setError(e instanceof Error && e.message !== '' ? e.message : 'Falha ao enviar a resposta.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const input = asObj(request.input);
  const resolved = outcome !== null;

  return (
    <div
      className={`border ${resolved ? 'border-border' : 'border-status-permission'} bg-panel text-sm`}
      data-testid="request-card"
      data-request-kind={request.kind}
      data-request-id={request.requestId}
      data-outcome={outcome ?? ''}
    >
      <div className="flex justify-between gap-8 px-6 py-4 border-b border-border">
        <span className="truncate">{title}</span>
        {resolved && <span className="text-xs text-text-muted">{OUTCOME_LABEL[outcome]}</span>}
      </div>
      <div className="flex flex-col gap-6 p-6">
        {request.kind === 'permission' && <Preview request={request} />}
        {request.kind === 'plan' && <MarkdownView text={str(input.plan)} />}
        {!resolved && request.kind === 'permission' && (
          <>
            <input
              type="text"
              className={field}
              aria-label="Motivo (opcional)"
              placeholder="Motivo (opcional)"
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                className={btnPrimary}
                disabled={busy}
                data-testid="request-allow"
                onClick={() => void send({ kind: 'allow', scope: 'once' })}
              >
                Permitir
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                data-testid="request-allow-session"
                onClick={() => void send({ kind: 'allow', scope: 'session' })}
              >
                Permitir nesta conversa
              </button>
              {request.canPersist && (
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  data-testid="request-allow-project"
                  onClick={() => void send({ kind: 'allow', scope: 'project' })}
                >
                  Sempre neste projeto
                </button>
              )}
              <button
                type="button"
                className={btn}
                disabled={busy}
                data-testid="request-deny"
                onClick={() => void send({ kind: 'deny', message: reason.trim() || DEFAULT_DENY })}
              >
                Negar
              </button>
            </div>
          </>
        )}
        {!resolved && request.kind === 'question' && (
          <QuestionForm
            requestId={request.requestId}
            questions={questionsOf(input)}
            disabled={busy}
            onSubmit={(answers) => void send({ kind: 'answer', answers })}
            onSkip={() => void send(NO_ANSWER)}
          />
        )}
        {!resolved && request.kind === 'plan' && (
          <>
            <textarea
              className={field}
              rows={2}
              aria-label="O que mudar no plano"
              placeholder="O que mudar no plano (opcional)"
              value={feedback}
              disabled={busy}
              onChange={(e) => setFeedback(e.target.value)}
            />
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                className={btnPrimary}
                disabled={busy}
                onClick={() => void send({ kind: 'approve_plan', mode: 'acceptEdits' })}
              >
                Aprovar e aceitar edições
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => void send({ kind: 'approve_plan', mode: 'default' })}>
                Aprovar e revisar cada edição
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => void send({ kind: 'reject_plan', message: feedback.trim() || DEFAULT_REPLAN })}
              >
                Continuar planejando
              </button>
            </div>
          </>
        )}
        {error !== null && !resolved && (
          <div role="alert" className="text-sm text-danger" data-testid="request-error">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
