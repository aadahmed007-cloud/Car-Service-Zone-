// Tracks whether an HttpOnly cookie session is currently active in-memory for the UI lifecycle.
// Session credentials live strictly inside the HttpOnly csz_session cookie managed by the server.
let cookieSessionActive = false;

export function isCookieSessionActive(): boolean {
  return cookieSessionActive;
}

export function setCookieSessionActive(active: boolean): void {
  cookieSessionActive = active;
}
