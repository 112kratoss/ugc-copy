import type { GoTrueClient, Session, User } from '@supabase/auth-js';
import { Platform } from 'react-native';

import { authorizeNativeAppleAccountDeletion } from './apple-auth';
import { signInWithGoogleOAuth } from './google-auth';

/**
 * `website`: the deletion continues on the website's /delete-account, which
 * signs the person in and runs its own Continue with Apple. Nothing on this
 * device confirms it, so it is never an `AccountDeletionReauthentication`.
 */
export type AccountReauthenticationMethod = 'password' | 'google' | 'apple' | 'website';
export type AccountDeletionReauthentication =
  | { method: 'password'; password: string }
  | { method: 'google' }
  | { method: 'apple' };

export class AccountReauthenticationAccountMismatchError extends Error {
  constructor() {
    super('You signed in to a different account. Sign in to the account you want to delete.');
    this.name = 'AccountReauthenticationAccountMismatchError';
  }
}

/**
 * The sign-in that confirms a deletion failed on this device, before the server
 * was asked to delete anything. Carries the method and what it failed with, so
 * the deletion screen can say it in the sign-in screen's words rather than
 * Supabase's or a developer's (audit 01-7).
 */
export class AccountReauthenticationFailedError extends Error {
  constructor(
    readonly method: AccountDeletionReauthentication['method'],
    readonly failure: unknown,
  ) {
    super(failure instanceof Error ? failure.message : 'Sign-in verification failed.');
    this.name = 'AccountReauthenticationFailedError';
  }
}

/**
 * The ways the deletion screen offers to confirm a deletion for `user`. Apple
 * needs an iPhone or iPad (its native authorization code), so anywhere else an
 * account with an Apple identity is sent to the website; the password and
 * Google work on either phone, as Google sign-in does since decision D1, so an
 * account with a Google identity is offered Google on iOS as well as Android.
 */
export function getAccountReauthenticationMethods(
  user: User | null,
  platform = Platform.OS,
): AccountReauthenticationMethod[] {
  if (!user) return [];
  const identityProviders = (user.identities ?? [])
    .map((identity) => identity.provider)
    .filter((provider): provider is string => typeof provider === 'string');
  const metadataProviders = Array.isArray(user.app_metadata?.providers)
    ? user.app_metadata.providers.filter((provider): provider is string => typeof provider === 'string')
    : [];
  const primaryProvider = typeof user.app_metadata?.provider === 'string'
    ? [user.app_metadata.provider]
    : [];
  const providers = new Set<string>([
    ...identityProviders,
    ...metadataProviders,
    ...primaryProvider,
  ]);

  // Apple requires its own authorization code for token revocation, even when
  // another identity is linked to the same Magic Booklet account.
  if (providers.has('apple')) return getAppleReauthenticationMethods(platform);

  const methods: AccountReauthenticationMethod[] = [];
  if (providers.has('email') || (providers.size === 0 && user.email)) methods.push('password');
  if (providers.has('google')) methods.push('google');
  return methods;
}

/**
 * The ways to confirm a deletion for an account with an Apple identity, read
 * from the session or learned from the server's APPLE_REAUTH_REQUIRED. An
 * iPhone or iPad gets Apple's code from the native sheet; anywhere else only
 * the website can.
 */
export function getAppleReauthenticationMethods(platform = Platform.OS): AccountReauthenticationMethod[] {
  return platform === 'ios' ? ['apple'] : ['website'];
}

export async function reauthenticateAccountForDeletion({
  appleAuthorize = authorizeNativeAppleAccountDeletion,
  currentUser,
  googleSignIn = signInWithGoogleOAuth,
  method,
  platform = Platform.OS,
  supabase,
}: {
  appleAuthorize?: typeof authorizeNativeAppleAccountDeletion;
  currentUser: User;
  googleSignIn?: typeof signInWithGoogleOAuth;
  method: AccountDeletionReauthentication;
  platform?: string;
  supabase: { auth: GoTrueClient };
}): Promise<{ session?: Session; appleAuthorizationCode?: string }> {
  if (method.method === 'password') {
    if (!currentUser.email) {
      throw new Error('This account does not have an email address for password verification.');
    }
    if (!method.password) {
      throw new Error('Enter your current password.');
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: currentUser.email,
      password: method.password,
    });
    if (error) throw error;
  } else if (method.method === 'google') {
    await googleSignIn(supabase);
  } else {
    if (platform !== 'ios') {
      throw new Error('Continue with Apple on an iPhone or iPad to delete this account.');
    }
    const appleCredential = await appleAuthorize();
    return { appleAuthorizationCode: appleCredential.authorizationCode };
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const reauthenticatedSession = data.session;
  if (!reauthenticatedSession?.user) {
    throw new Error('Sign-in verification did not create a session. Please try again.');
  }
  if (reauthenticatedSession.user.id !== currentUser.id) {
    throw new AccountReauthenticationAccountMismatchError();
  }

  return { session: reauthenticatedSession };
}
