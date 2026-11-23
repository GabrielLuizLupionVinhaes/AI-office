import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export interface InputQueue {
  push(text: string): void;
  end(): void;
  iterable: AsyncIterable<SDKUserMessage>;
}

/** Entrada do modo streaming do SDK: cada `push` vira uma mensagem do usuário, na ordem. */
export function createInputQueue(): InputQueue {
  const pending: SDKUserMessage[] = [];
  const waiters: Array<(result: IteratorResult<SDKUserMessage>) => void> = [];
  let ended = false;

  const end = (): void => {
    ended = true;
    for (const waiter of waiters.splice(0)) waiter({ value: undefined, done: true });
  };

  const iterator: AsyncIterator<SDKUserMessage> = {
    next() {
      const message = pending.shift();
      if (message) return Promise.resolve({ value: message, done: false });
      if (ended) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => waiters.push(resolve));
    },
    return() {
      end();
      return Promise.resolve({ value: undefined, done: true });
    },
  };

  return {
    push(text) {
      if (ended) return;
      const message: SDKUserMessage = { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
      const waiter = waiters.shift();
      if (waiter) waiter({ value: message, done: false });
      else pending.push(message);
    },
    end,
    iterable: { [Symbol.asyncIterator]: () => iterator },
  };
}
