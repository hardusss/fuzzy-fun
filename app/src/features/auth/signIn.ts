import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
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

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return false;

  const params = new URL(result.url).searchParams;
  const code = params.get('code');
  if (!code) {
    throw new Error(params.get('error_description') ?? 'Sign-in failed');
  }

  const { error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) throw exchangeError;

  return true;
}

export async function signInAsGuest(): Promise<void> {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}