import type { ErrorCode } from '@escritorio-ia/protocol';

export class ServiceError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
    this.name = 'ServiceError';
  }
}
