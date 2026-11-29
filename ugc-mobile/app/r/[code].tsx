import { router, useLocalSearchParams } from 'expo-router';
import { CheckCircle2, Gift, Link2, ShieldCheck, UserPlus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AppText, Card, PrimaryButton, Screen, SecondaryButton, SectionTitle, StatusBlock } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  bonusCreditsPhrase,
  capturePendingReferral,
  claimPendingReferral,
  clearPendingReferral,
  formatReferralPercent,
  getLatestReferralClaimRecord,
  getPendingReferral,
  normalizeReferralCode,
  type RecentReferralClaim,
} from '@/lib/referral-attribution';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { ReferralProgramSummary } from '@/lib/types';

type InviteState =
  | { status: 'loading' }
  | { status: 'ready'; code: string; keptEarlierInvite: boolean }
  | { status: 'claimed'; code: string; held: boolean }
  | { status: 'ineligible'; code: string; reason?: string }
  | { status: 'error'; code: string | null; message: string; savedLocally: boolean; visitRecorded: boolean };

export default function ReferralLandingScreen() {
  const theme = useAppTheme();
  const params = useLocalSearchParams<{ code?: string | string[]; next?: string | string[] }>();
  const { api, user, isLoading: isAuthLoading } = useAuth();
  const rawCode = Array.isArray(params.code) ? params.code[0] : params.code;
  const code = normalizeReferralCode(rawCode);
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const destination = normalizeMobileReferralDestination(rawNext);
  const [state, setState] = useState<InviteState>({ status: 'loading' });
  // The terms the server sent with this invite's visit; null until known, and
  // the copy then names no numbers rather than numbers of its own.
  const [program, setProgram] = useState<ReferralProgramSummary | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function prepareInvite() {
      if (!code) {
        setState({ status: 'error', code: null, message: 'This invite code is incomplete or invalid.', savedLocally: false, visitRecorded: false });
        return;
      }

      setState({ status: 'loading' });
      // Whose claim the phone recorded matters, so nothing is read or recorded
      // until the session is known: the effect runs again when it is.
      if (isAuthLoading) return;
      const showClaim = (claim: RecentReferralClaim) => {
        setProgram(claim.program ?? null);
        setState(claim.response.claimed
          ? { status: 'claimed', code, held: claim.response.held === true }
          : { status: 'ineligible', code, reason: claim.response.reason });
      };
      try {
        // This account's own claim of the last few minutes, whichever invite it
        // was for: a sign-up that kept an earlier invite comes back to this
        // landing's, and a second visit and claim here would only answer that
        // the account already has an inviter (review of #767).
        const recentClaim = await getLatestReferralClaimRecord(user?.id);
        if (cancelled) return;
        if (recentClaim) {
          showClaim(recentClaim);
          return;
        }

        const captured = await capturePendingReferral(api, code, { next: rawNext });
        if (cancelled) return;
        setProgram(captured.pending.program ?? null);

        if (!user) {
          setState({ status: 'ready', code: captured.pending.code, keptEarlierInvite: captured.keptEarlierInvite });
          return;
        }

        // The claim a sign-up started (`lib/auth.tsx`) can finish while this
        // visit was being recorded. That claim is the account's: this visit is
        // put away rather than claimed as well.
        const settled = await getLatestReferralClaimRecord(user.id);
        if (cancelled) return;
        if (settled) {
          await clearPendingReferral();
          if (cancelled) return;
          showClaim(settled);
          return;
        }

        const claim = await claimPendingReferral(api, { userId: user.id });
        if (cancelled) return;
        if (claim?.claimed) {
          setState({ status: 'claimed', code: captured.pending.code, held: claim.held === true });
        } else {
          setState({ status: 'ineligible', code: captured.pending.code, reason: claim?.reason });
        }
      } catch (error) {
        if (cancelled) return;
        const pending = await getPendingReferral().catch(() => null);
        if (cancelled) return;
        if (pending?.code === code) setProgram(pending.program ?? null);
        setState({
          status: 'error',
          code,
          message: error instanceof Error ? error.message : 'Check your connection, then try again.',
          savedLocally: pending?.code === code,
          visitRecorded: Boolean(pending?.visitToken),
        });
      }
    }

    void prepareInvite();
    return () => {
      cancelled = true;
    };
  }, [api, code, isAuthLoading, rawNext, retryKey, user?.id]);

  const returnTo = code
    ? `/r/${encodeURIComponent(code)}${rawNext ? `?next=${encodeURIComponent(rawNext)}` : ''}`
    : '/invite';
  const inviteePercent = formatReferralPercent(program?.inviteeFirstPurchasePercent);
  const firstTopUpBonus = inviteePercent ? `${inviteePercent} first top-up bonus` : 'first top-up bonus';

  return (
    <Screen>
      <SectionTitle
        eyebrow="Magic Booklet invite"
        title="Your creative bonus is waiting."
        body={`New users get ${bonusCreditsPhrase(program?.inviteeFirstPurchasePercent)} on their first verified credit-pack purchase.`}
      />

      <Card accent="commerce" padding="lg">
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 8 }}>
          <View style={{ width: 72, height: 72, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.colors.commerce}1f` }}>
            <Gift size={34} color={theme.colors.commerce} />
          </View>
          <AppText variant="sectionTitle" style={{ textAlign: 'center' }}>
            {inviteePercent ? firstTopUpBonus : 'First top-up bonus'}
          </AppText>
          {/* What the app itself creates: audio and workflows exist only in
              the web's workflow builder. */}
          <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>
            Create images, videos and motion with your bonus credits.
          </AppText>
        </View>
      </Card>

      {state.status === 'loading' ? (
        <StatusBlock title="Saving your invite" body="Securely connecting this invite to your device." />
      ) : null}

      {state.status === 'ready' ? (
        <>
          <StatusBlock
            tone={state.keptEarlierInvite ? 'info' : 'success'}
            title={state.keptEarlierInvite ? 'Your first invite is already saved' : 'Invite saved'}
            body={state.keptEarlierInvite
              ? 'Magic Booklet keeps the first eligible invite opened on this device.'
              : 'Create your new account now. The invite will be claimed after authentication.'}
          />
          <PrimaryButton
            label="Create account"
            accent="commerce"
            onPress={() => router.push({ pathname: '/auth', params: { mode: 'signup', returnTo } } as never)}
          />
          <SecondaryButton
            label="I already have an account"
            onPress={() => router.push({ pathname: '/auth', params: { mode: 'login', returnTo } } as never)}
          />
        </>
      ) : null}

      {state.status === 'claimed' ? (
        <>
          {/* A referral the abuse guard holds is the friend's invite all the same, but no bonus is
              on its way until it is checked: saying "applied" promised one (review of 2026-11-10). */}
          {state.held ? (
            <StatusBlock
              tone="warning"
              title="Invite received"
              body="Its bonus is on hold while we check it. Contact support if you think this is a mistake."
            />
          ) : (
            <StatusBlock tone="success" title="Invite applied" body={`Your ${firstTopUpBonus} will be added to your first verified credit-pack purchase.`} />
          )}
          <PrimaryButton label="Continue to Magic Booklet" onPress={() => router.replace(destination as never)} />
          <SecondaryButton label="View Invite & Earn" onPress={() => router.replace('/invite' as never)} />
        </>
      ) : null}

      {state.status === 'ineligible' ? (
        <>
          <StatusBlock tone="warning" title="Invite not applied" body={claimReasonMessage(state.reason)} />
          <PrimaryButton label="Continue to Magic Booklet" onPress={() => router.replace(destination as never)} />
        </>
      ) : null}

      {state.status === 'error' ? (
        <>
          <StatusBlock
            tone="danger"
            title="Could not finish this invite"
            body={state.savedLocally
              ? `${state.visitRecorded ? 'The verified invite is saved on this device.' : 'The code is saved locally, but it has not been verified yet.'} ${state.message}`
              : state.message}
          />
          <PrimaryButton label="Retry invite" onPress={() => setRetryKey((value) => value + 1)} />
          {state.savedLocally && state.visitRecorded && !user ? (
            <SecondaryButton
              label="Create account with saved code"
              onPress={() => router.push({ pathname: '/auth', params: { mode: 'signup', returnTo } } as never)}
            />
          ) : null}
          <SecondaryButton label="Enter a different code" onPress={() => router.replace('/invite' as never)} />
        </>
      ) : null}

      <Card variant="soft">
        <Rule
          icon={<Link2 size={19} color={theme.colors.info} />}
          text={program
            ? `The first eligible invite opened within ${program.attributionWindowDays} days is used.`
            : 'The first eligible invite you open is used.'}
        />
        <Rule icon={<UserPlus size={19} color={theme.colors.primary} />} text="The bonus is available to new Magic Booklet accounts only." />
        <Rule icon={<CheckCircle2 size={19} color={theme.colors.success} />} text="Rewards are issued after payment verification." />
        <Rule icon={<ShieldCheck size={19} color={theme.colors.warning} />} text="Self-referrals, refunded purchases, and abuse do not qualify." />
      </Card>
    </Screen>
  );
}

function Rule({ icon, text }: { icon: React.ReactNode; text: string }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ width: 34, height: 34, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surfaceStrong }}>{icon}</View>
      <AppText variant="bodySm" color="textSecondary" style={{ flex: 1, paddingTop: 6 }}>{text}</AppText>
    </View>
  );
}

function claimReasonMessage(reason?: string) {
  switch (reason) {
    case 'self_referral':
      return 'You cannot apply your own referral link.';
    case 'already_attributed':
      return 'This account already has an inviter.';
    case 'existing_account':
      return 'Invite bonuses are only available to new accounts.';
    // The server's one answer for an expired, disabled or already-used link.
    case 'visit_unavailable':
      return 'This invite link is no longer active. It may have expired or already been used.';
    default:
      return 'This account is not eligible for this invite, but you can continue using Magic Booklet.';
  }
}

function normalizeMobileReferralDestination(value?: string) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/(tabs)';
  if (value === '/create') return '/(tabs)';
  if (/^\/create\/(?:image|video|motion)$/.test(value)) return value;
  if (value === '/pricing') return '/(tabs)/pricing';
  // Kept in step with NOTIFICATION_ROUTE_PATTERNS in lib/notifications.ts: both
  // decide which web paths an outside link may land a viewer on, and a path
  // allowed by one and refused by the other is always a bug in the stricter one.
  if (value === '/invite' || /^\/showcase\/[^/]+$/.test(value) || /^\/creators\/[^/]+$/.test(value)) {
    return value;
  }
  return '/(tabs)';
}
