import { describe, expect, it } from 'vitest';

import {
  answerText, countsTo, findAwayFinished, findNotify, findNotified, isAsciiPath, logLines, longestCountFromOne, pickConversation,
  redact, sizeLabel, turnAfter,
} from '../lib/text.mjs';

const count = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i)).join('\n');

describe('counting answers (steps 6 and 8)', () => {
  it('finds 1..n in order, even after an introduction that mentions the range', () => {
    expect(longestCountFromOne(count(1, 300))).toBe(300);
    expect(longestCountFromOne(`Aqui está a contagem de 1 a 300:\n\n${count(1, 300)}\n\nPronto!`)).toBe(300);
    expect(countsTo(count(1, 200), 200)).toBe(true);
    expect(countsTo(count(1, 200), 300)).toBe(false);
  });

  it('stops at a gap or a number out of order', () => {
    expect(longestCountFromOne(`${count(1, 150)}\n${count(152, 300)}`)).toBe(150);
    expect(longestCountFromOne(`${count(1, 10)}\n12\n11\n${count(13, 20)}`)).toBe(10);
    expect(longestCountFromOne(`${count(1, 99)}\n99\n${count(100, 200)}`)).toBe(99);
    expect(countsTo(`${count(1, 199)}`, 200)).toBe(false);
  });

  it('is zero without numbers (or without a 1)', () => {
    expect(longestCountFromOne('')).toBe(0);
    expect(longestCountFromOne('nada aqui')).toBe(0);
    expect(longestCountFromOne(count(2, 300))).toBe(0);
    expect(longestCountFromOne(undefined)).toBe(0);
  });
});

describe('picking the old conversation (Ruling P4-R8)', () => {
  const MB = 1024 * 1024;
  const s = (sessionId, minutesAgo, fileSize) => ({ sessionId, lastModified: 1_000_000_000 - minutesAgo * 60_000, fileSize });

  it('takes the most recent one under 5 MB', () => {
    const pick = pickConversation([s('a', 30, 200 * MB), s('b', 3, 6 * MB), s('c', 20, 2 * MB), s('d', 60, 1 * MB)]);
    expect(pick.session.sessionId).toBe('c');
    expect(pick.rule).toMatch(/menos de 5 MB/);
  });

  it('does not depend on the listed order', () => {
    const list = [s('d', 60, 1 * MB), s('c', 20, 2 * MB), s('a', 30, 200 * MB)];
    expect(pickConversation(list).session.sessionId).toBe('c');
    expect(pickConversation([...list].reverse()).session.sessionId).toBe('c');
  });

  it('falls back to the smallest listed when none is under 5 MB', () => {
    const pick = pickConversation([s('a', 1, 224 * MB), s('b', 5, 8 * MB), s('c', 9, 5 * MB)]);
    expect(pick.session.sessionId).toBe('c');
    expect(pick.rule).toMatch(/menor/);
  });

  it('skips unknown sizes, and takes the most recent when no size is known', () => {
    expect(pickConversation([s('a', 1, null), s('b', 5, 4 * MB)]).session.sessionId).toBe('b');
    const pick = pickConversation([s('a', 10, null), s('b', 5, null)]);
    expect(pick.session.sessionId).toBe('b');
    expect(pick.unknownSize).toBe(true);
    expect(pickConversation([])).toBeNull();
    expect(pickConversation(undefined)).toBeNull();
  });

  it('labels sizes', () => {
    expect(sizeLabel(2.34 * MB)).toBe('2,3 MB');
    expect(sizeLabel(120 * 1024)).toBe('120 KB');
    expect(sizeLabel(null)).toBe('?');
  });
});

describe('console output', () => {
  it('never shows the password or a token', () => {
    const token = 'f'.repeat(64);
    const line = redact(`senha s3cr3t! em http://127.0.0.1:5/?token=${token} e #token=abc ${token}\nfim`, ['s3cr3t!']);
    expect(line).not.toContain('s3cr3t!');
    expect(line).not.toContain(token);
    expect(line).not.toContain('abc');
    expect(line).not.toContain('\n');
    expect(line).toContain('<senha>');
    expect(redact('x'.repeat(1000))).toHaveLength(400);
  });

  it('checks the temp path is plain ASCII', () => {
    expect(isAsciiPath('C:\\Users\\User\\AppData\\Local\\Temp')).toBe(true);
    expect(isAsciiPath('C:\\Users\\Ana\\Desktop\\Teste Claudião')).toBe(false);
    expect(isAsciiPath('')).toBe(false);
  });
});

describe('acceptance log lines', () => {
  const lines = logLines([
    'NOTIFY turn_end terminou',
    'NOTIFY permission pede permissão para Write',
    '',
    'AWAY Enquanto você estava fora: 1 espera você.',
    'NOTIFY permission pede permissão para Bash',
    'AWAY Enquanto você estava fora: 1 terminou.',
    '',
  ].join('\r\n'));

  it('reads only the lines after the step started', () => {
    expect(lines).toHaveLength(5);
    expect(findNotify(lines, 'permission')).toBe('NOTIFY permission pede permissão para Write');
    expect(findNotify(lines, 'permission', 2)).toBe('NOTIFY permission pede permissão para Bash');
    expect(findNotify(lines, 'permission', 4)).toBeNull();
    expect(findNotify(lines, 'question')).toBeNull();
  });

  it('wants an away line that says terminou/terminaram', () => {
    expect(findAwayFinished(lines)).toBe('AWAY Enquanto você estava fora: 1 terminou.');
    expect(findAwayFinished(['AWAY Enquanto você estava fora: 2 terminaram, 1 espera você.'])).not.toBeNull();
    expect(findAwayFinished(['AWAY Enquanto você estava fora: 1 espera você.'])).toBeNull();
    expect(findAwayFinished(lines, 5)).toBeNull();
  });
});

describe('chat turns', () => {
  const items = [
    { kind: 'chat-user', text: 'Conte de 1 a 300' },
    { kind: 'chat-assistant', text: count(1, 3) },
    { kind: 'chat-turn', text: '' },
    { kind: 'chat-user', text: ' Conte de 1 a 300 ' },
    { kind: 'chat-assistant', text: 'Contando:' },
    { kind: 'tool-card', text: 'x' },
    { kind: 'chat-assistant', text: count(1, 300) },
    { kind: 'chat-turn', text: '' },
  ];

  it('takes the items after the last message with that text', () => {
    const turn = turnAfter(items, 'Conte de 1 a 300');
    expect(turn).toHaveLength(4);
    expect(longestCountFromOne(answerText(turn))).toBe(300);
    expect(turnAfter(items, 'outra')).toBeNull();
  });
});

describe('step 5 notice (toast or taskbar flash)', () => {
  it('accepts a NOTIFY without a NOTIFY_FAILED of the same kind', () => {
    expect(findNotified(['NOTIFY permission pede'], 'permission')).toBe('NOTIFY permission pede');
    expect(findNotified([], 'permission')).toBeNull();
  });

  it('accepts NOTIFY_FAILED plus FLASH of the same kind, and nothing less', () => {
    expect(findNotified(['NOTIFY_FAILED permission x'], 'permission')).toBeNull();
    expect(findNotified(['NOTIFY_FAILED permission x', 'FLASH question'], 'permission')).toBeNull();
    expect(findNotified(['NOTIFY_FAILED permission x', 'FLASH permission'], 'permission')).toBe('FLASH permission (o aviso do Windows falhou)');
  });

  it('a failed toast cancels a NOTIFY line of the same kind, and only reads after fromLine', () => {
    expect(findNotified(['NOTIFY permission a', 'NOTIFY_FAILED permission x'], 'permission')).toBeNull();
    expect(findNotified(['FLASH permission', 'NOTIFY_FAILED permission x'], 'permission', 1)).toBeNull();
  });
});
