import { supabase } from '@/lib/supabase';
import type {
  AnswerRequest,
  AnswerResponse,
  ApiErrorCode,
  CurrentGameResponse,
  GameResultResponse,
  JoinConfirmRequest,
  JoinConfirmResponse,
  JoinTxRequest,
  JoinTxResponse,
  LeaderboardPeriod,
  LeaderboardResponse,
  LeaveConfirmRequest,
  LeaveConfirmResponse,
  LeaveRequest,
  LeaveResponse,
  MeResponse,
  PushTokenRequest,
  PushTokenResponse,
  RefundTxRequest,
  RefundTxResponse,
  RefundsResponse,
  TimeResponse,
} from '@/types/protocol';

// EXPO_PUBLIC_API_URL wins when it is set. Without it a development build talks to a
// server on the dev machine (10.0.2.2 from the Android emulator) and a release build to
// the hosted one.
const DEFAULT_API_URL = __DEV__ ? 'http://10.0.2.2:8787' : 'https://fuzzy-fun-server.onrender.com';
const API_URL = (process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

const TIMEOUT_MS = 12_000;

export class ApiError extends Error {
  constructor(
    // 'offline' is added here: the request never reached the server.
    public code: ApiErrorCode | 'offline',
    message: string,
    public status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<T> {
  if (!auth) return send<T>(method, path, body, null);

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError('unauthorized', 'Not signed in', 401);

  try {
    return await send<T>(method, path, body, token);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'unauthorized') throw error;
  }

  // The server did not accept the token. Get a fresh one and try once more.
  const refreshed = await supabase.auth.refreshSession().catch(() => null);
  const fresh = refreshed?.data.session?.access_token;
  if (fresh) {
    try {
      return await send<T>(method, path, body, fresh);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'unauthorized') throw error;
    }
  }

  // Nothing to refresh with: this session is over (signed out elsewhere, or revoked).
  // Drop it on this phone, which sends the user to the welcome screen to sign in again.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  throw new ApiError('unauthorized', 'Session ended', 401);
}

async function send<T>(method: 'GET' | 'POST', path: string, body: unknown, token: string | null): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError('offline', 'Could not reach the server');
  } finally {
    clearTimeout(timer);
  }

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(json?.error ?? 'internal', json?.message ?? `HTTP ${response.status}`, response.status);
  }
  return json as T;
}

export const api = {
  time: () => request<TimeResponse>('GET', '/time', undefined, false),
  currentGame: () => request<CurrentGameResponse>('GET', '/games/current'),
  joinTx: (body: JoinTxRequest) => request<JoinTxResponse>('POST', '/tx/join', body),
  joinConfirm: (body: JoinConfirmRequest) => request<JoinConfirmResponse>('POST', '/tx/join/confirm', body),
  leave: (body: LeaveRequest) => request<LeaveResponse>('POST', '/tx/leave', body),
  leaveConfirm: (body: LeaveConfirmRequest) => request<LeaveConfirmResponse>('POST', '/tx/leave/confirm', body),
  refunds: () => request<RefundsResponse>('GET', '/refunds'),
  refundTx: (body: RefundTxRequest) => request<RefundTxResponse>('POST', '/tx/refund', body),
  pushToken: (body: PushTokenRequest) => request<PushTokenResponse>('POST', '/push/token', body),
  pushTokenRemove: (body: PushTokenRequest) => request<PushTokenResponse>('POST', '/push/token/remove', body),
  answer: (body: AnswerRequest) => request<AnswerResponse>('POST', '/answer', body),
  result: (gameId: string) => request<GameResultResponse>('GET', `/games/${gameId}/result`),
  leaderboard: (period: LeaderboardPeriod) => request<LeaderboardResponse>('GET', `/leaderboard?period=${period}`),
  me: () => request<MeResponse>('GET', '/me'),
};
