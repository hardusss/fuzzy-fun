import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';
import { supabase } from '@/lib/supabase';
import type { Provider } from '@supabase/supabase-js';


// Returns true when signed in, false when the user closed the browser.
export async function signInWithOAuth(provider: Provider): Promise<boolean> {
  const redirectTo = makeRedirectUri();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true
    },
  });

  if (error) throw error;
  if (!data.url) throw new Error('No sign-in URL');

  const returnUrl = await openBrowserAndWaitForReturn(data.url, redirectTo);
  if (__DEV__) console.log('[auth] redirectTo:', redirectTo, 'returned:', returnUrl ? returnUrl.split('?')[0] : null);
  if (!returnUrl) return false;

  const params = readParams(returnUrl);
  const code = params.get('code');
  if (!code) {
    throw new Error(params.get('error_description') ?? 'Sign-in failed');
  }

  const { error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) throw exchangeError;

  return true;
}

// How long to wait for the return link after the browser reports it was closed.
const RETURN_LINK_GRACE_MS = 1500;

// Opens the sign-in page and resolves with the link the app was reopened with,
// or null when the user closed the browser.
//
// On Android openAuthSessionAsync reports "dismiss" when the app comes back to the
// foreground before the link event, or when the link is not an exact prefix match of
// redirectTo (Supabase can send "fuzzy:?code=…" for "fuzzy://"). So the link is also
// caught here, matched by scheme only.
async function openBrowserAndWaitForReturn(authUrl: string, redirectTo: string): Promise<string | null> {
  const scheme = redirectTo.split(':')[0] + ':';

  let caught: string | null = null;
  let onCaught: (() => void) | null = null;
  const subscription = Linking.addEventListener('url', ({ url }) => {
    if (!url.startsWith(scheme)) return;
    caught = url;
    onCaught?.();
  });

  try {
    const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectTo);
    if (result.type === 'success') return result.url;
    if (caught) return caught;

    await new Promise<void>((resolve) => {
      onCaught = resolve;
      setTimeout(resolve, RETURN_LINK_GRACE_MS);
    });
    return caught;
  } finally {
    subscription.remove();
  }
}

// Reads the parameters after "?" and after "#", without relying on URL parsing
// of host-less links such as "fuzzy:?code=…".
function readParams(url: string): URLSearchParams {
  const [beforeHash, hash = ''] = url.split('#');
  const query = beforeHash.split('?')[1] ?? '';
  return new URLSearchParams([query, hash].filter(Boolean).join('&'));
}

export async function signInAsGuest(): Promise<void> {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  // 'local': this phone only. The default would also end the same account's sessions
  // on every other device, mid-game included.
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}