// Holds the active custom session Bearer token strictly in JavaScript memory
// (never persisted in localStorage or sessionStorage).
let sessionToken: string | null = null;

export function getSessionToken(): string | null {
  return sessionToken;
}

export function setSessionToken(token: string | null): void {
  sessionToken = token && token.trim() ? token.trim() : null;
}

export function clearSessionToken(): void {
  sessionToken = null;
}
