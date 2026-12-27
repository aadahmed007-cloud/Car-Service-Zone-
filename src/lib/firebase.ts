import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

function configureGoogleProvider(loginHint?: string): void {
  const trimmed = loginHint?.trim();
  const params: Record<string, string> = { prompt: 'select_account' };
  if (trimmed) {
    params['login_hint'] = trimmed;
  }
  googleAuthProvider.setCustomParameters(params);
}

export const signInWithGoogle = (loginHint?: string) => {
  configureGoogleProvider(loginHint);
  return signInWithPopup(auth, googleAuthProvider);
};

export const signInWithGoogleRedirect = (loginHint?: string) => {
  configureGoogleProvider(loginHint);
  return signInWithRedirect(auth, googleAuthProvider);
};

export const completeGoogleRedirect = () => getRedirectResult(auth);
export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  await auth.authStateReady();
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers, credentials: 'include' });
}
