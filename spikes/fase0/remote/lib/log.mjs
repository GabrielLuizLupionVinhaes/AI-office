const startedAt = Date.now();

const truncate = (_key, value) =>
  typeof value === 'string' && value.length > 200 ? `${value.slice(0, 200)}…` : value;

export function logEvent(label, data) {
  const body = data === undefined ? '' : ` ${JSON.stringify(data, truncate)}`;
  console.log(`[+${Date.now() - startedAt}ms] ${label}${body}`);
}
