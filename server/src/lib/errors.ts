import type { ApiErrorCode } from '../protocol';

const STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  bad_request: 400,
  not_found: 404,
  game_started: 409,
  already_joined: 409,
  not_joined: 409,
  not_enough_sol: 402,
  tx_failed: 422,
  too_late: 409,
  already_answered: 409,
  out: 409,
  internal: 500,
};

// Thrown anywhere below a route; the router turns it into `{ error, message }`.
export class ApiFail extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
  get status(): number {
    return STATUS[this.code];
  }
}
