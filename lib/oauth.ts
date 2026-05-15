import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import type { AuthError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

WebBrowser.maybeCompleteAuthSession();

export function parseOAuthCallbackParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const hashIdx = url.indexOf('#');
  if (hashIdx !== -1) {
    new URLSearchParams(url.slice(hashIdx + 1)).forEach((v, k) => {
      out[k] = v;
    });
  }
  const qIndex = url.indexOf('?');
  if (qIndex !== -1) {
    const queryOnly = url.slice(qIndex + 1).split('#')[0];
    new URLSearchParams(queryOnly).forEach((v, k) => {
      out[k] = v;
    });
  }
  return out;
}

export async function signInWithOAuthProvider(
  provider: 'google' | 'apple'
): Promise<{ error: AuthError | Error | null }> {
  const redirectTo = Linking.createURL('/');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) return { error };
  if (!data.url) return { error: new Error('No OAuth URL returned') };

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);

  if (result.type !== 'success') {
    return {
      error: new Error(result.type === 'cancel' ? 'Sign in cancelled' : 'Sign in failed'),
    };
  }

  const callbackUrl = 'url' in result ? result.url : null;
  if (!callbackUrl) return { error: new Error('No callback URL') };

  const params = parseOAuthCallbackParams(callbackUrl);

  if (params.error) {
    return {
      error: new Error(params.error_description || params.error || 'OAuth error'),
    };
  }

  if (params.code) {
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
    if (exchangeError) return { error: exchangeError };
    await supabase.auth.updateUser({ data: { role: 'customer' } });
    return { error: null };
  }

  const access_token = params.access_token;
  const refresh_token = params.refresh_token;
  if (!access_token || !refresh_token) {
    return { error: new Error('Could not complete sign-in (missing tokens)') };
  }

  const { error: sessionError } = await supabase.auth.setSession({
    access_token,
    refresh_token,
  });
  if (sessionError) return { error: sessionError };

  await supabase.auth.updateUser({ data: { role: 'customer' } });
  return { error: null };
}
