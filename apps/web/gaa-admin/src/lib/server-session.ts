import "server-only";

import {
  authApiFetch as _authApiFetch,
  clearSessionCookieOnResponse as _clearSessionCookieOnResponse,
  exchangeSessionForAccessToken as _exchangeSessionForAccessToken,
  logoutAllSessions as _logoutAllSessions,
  logoutSession as _logoutSession,
  readSessionCookie as _readSessionCookie,
} from "@barrelsgd/auth/server";
import type { NextResponse } from "next/server";
import { cache } from "react";
import { getAuthConfig } from "@/lib/auth-config";

export type {
  SessionAccessTokenResponse,
  SessionPublic,
  SessionUserPublic,
} from "@barrelsgd/auth";
export { AuthApiError, isAuthApiError } from "@barrelsgd/auth";

interface ResponseParser<T> {
  parse: (payload: unknown) => T;
}

export function clearSessionCookieOnResponse(response: NextResponse): void {
  _clearSessionCookieOnResponse(getAuthConfig(), response);
}

export const readSessionCookie = cache(
  (): Promise<string | null> => _readSessionCookie(getAuthConfig())
);

export function authApiFetch<T>(
  path: string,
  parser: ResponseParser<T>,
  init: Omit<RequestInit, "body" | "headers"> & {
    body?: unknown;
    accessToken?: string;
  } = {}
): Promise<T> {
  return _authApiFetch<T>(getAuthConfig(), path, parser, init);
}

export const exchangeSessionForAccessToken = cache(
  (sessionToken: string, background = false) =>
    _exchangeSessionForAccessToken(getAuthConfig(), sessionToken, { background })
);

export function logoutSession(sessionToken: string): Promise<void> {
  return _logoutSession(getAuthConfig(), sessionToken);
}

export function logoutAllSessions(sessionToken: string): Promise<void> {
  return _logoutAllSessions(getAuthConfig(), sessionToken);
}
