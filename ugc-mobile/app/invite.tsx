import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { CheckCircle2, Copy, Gift, RotateCcw, ShoppingBag, UserPlus, UsersRound } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';

import {
  AppText,
  AppTextInput,
  Card,
  Kicker,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionTitle,
  StatusBlock,
} from '@/components/ui';
import { MetricGridSkeleton } from '@/components/skeleton';
import { useAuth } from '@/lib/auth';
import { copyToClipboard } from '@/lib/copy-to-clipboard';
import { ShareGlyph } from '@/lib/platform-glyphs';
import { inviteCodeShareLine, normalizeInviteShortCode } from '@/lib/invite-share-link/invite-typed-code';
import { formatCreditAmount } from '@/lib/pricing';
import {
  bonusCreditsPhrase,
  formatReferralPercent,
  readReferralProgram,
  saveTypedInviteCode,
} from '@/lib/referral-attribution';
import { shareMessageContent } from '@/lib/share-sheet-content';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { ReferralReward, ReferralStats } from '@/lib/types';

const REFERRAL_DISCLOSURE = 'Referral link — I may earn bonus credits if you top up.';

export default function InviteScreen() {
  const theme = useAppTheme();
  const { user, api } = useAuth();
  const overviewQuery = useQuery({
    queryKey: ['referrals-me', user?.id],
    enabled: Boolean(user),
    queryFn: api.getReferralOverview,
  });
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  // The six-character code friends can type at sign-up (owner, 2026-11-11).
  const [shortCode, setShortCode] = useState<string | null>(null);
  const [isPreparingLink, setIsPreparingLink] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'neutral'; title: string; body?: string } | null>(null);

  useEffect(() => {
    if (overviewQuery.data?.shareUrl) setShareUrl(overviewQuery.data.shareUrl);
  }, [overviewQuery.data?.shareUrl]);
  useEffect(() => {
    const code = normalizeInviteShortCode(overviewQuery.data?.shortCode);
    if (code) setShortCode(code);
  }, [overviewQuery.data?.shortCode]);

  if (!user) return <SignedOutInvite />;

  // The server's terms, or none: while they load, or if they cannot be read,
  // the copy names no numbers rather than numbers of its own.
  const program = readReferralProgram(overviewQuery.data?.program);
  const inviterBonus = bonusCreditsPhrase(program?.inviterPercent);
  const inviteeBonus = bonusCreditsPhrase(program?.inviteeFirstPurchasePercent);
  const inviterPercentLabel = formatReferralPercent(program?.inviterPercent);
  // The words of an invite, without its link. Share and Copy both send them
  // whole with the link once on the line below (`shareMessageContent`): the
  // offer and the referral disclosure travel with the link.
  const inviteText = (code: string | null) => {
    const codeLine = inviteCodeShareLine(code);
    return `Try Magic Booklet and get ${inviteeBonus} on your first top-up.${codeLine ? ` ${codeLine}.` : ''} ${REFERRAL_DISCLOSURE}`;
  };

  const ensureShareUrl = async (): Promise<{ url: string; code: string | null }> => {
    if (shareUrl) return { url: shareUrl, code: shortCode };
    const link = await api.createReferralLink();
    const code = normalizeInviteShortCode(link.shortCode) ?? shortCode;
    setShareUrl(link.shareUrl);
    if (code) setShortCode(code);
    return { url: link.shareUrl, code };
  };

  const shareInvite = async () => {
    setIsPreparingLink(true);
    setNotice(null);
    try {
      const { url, code } = await ensureShareUrl();
      const result = await Share.share(shareMessageContent({ title: 'Invite & Earn with Magic Booklet', text: inviteText(code), url }));
      // Android's share intent cannot report a dismissal — it answers
      // "shared" either way — so only iOS may claim success. Confirming an
      // action that may not have happened is worse than staying quiet; on
      // Android the share sheet itself is the feedback.
      if (Platform.OS === 'ios' && result.action === Share.sharedAction) {
        setNotice({ tone: 'success', title: 'Invite ready', body: 'Your referral link was shared.' });
      }
    } catch (error) {
      setNotice({
        tone: 'danger',
        title: 'Could not share invite',
        body: error instanceof Error ? error.message : 'Check your connection, then try again.',
      });
    } finally {
      setIsPreparingLink(false);
    }
  };

  const copyInvite = async () => {
    setIsPreparingLink(true);
    setNotice(null);
    try {
      const { url, code } = await ensureShareUrl();
      const message = 'Invite message, referral disclosure, and link copied.';
      await copyToClipboard(`${inviteText(code)}\n${url}`, message);
      setNotice({ tone: 'success', title: 'Link copied', body: message });
    } catch (error) {
      setNotice({
        tone: 'danger',
        title: 'Could not copy link',
        body: error instanceof Error ? error.message : 'Check your connection, then try again.',
      });
    } finally {
      setIsPreparingLink(false);
    }
  };

  const copyCode = async () => {
    if (!shortCode) return;
    setNotice(null);
    try {
      await copyToClipboard(shortCode, `Invite code ${shortCode} copied.`);
      setNotice({ tone: 'success', title: 'Code copied', body: `Friends can type ${shortCode} when they create their account.` });
    } catch {
      setNotice({ tone: 'danger', title: 'Could not copy code', body: 'Try again.' });
    }
  };

  return (
    <Screen>
      <SectionTitle
        title="Create more, together."
        body={`Friends get ${inviteeBonus} on their first top-up. You earn ${inviterBonus} whenever they top up.`}
      />

      <Card accent="commerce" padding="lg">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ width: 58, height: 58, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.colors.commerce}1f` }}>
            <Gift size={appTheme.icon.feature} color={theme.colors.commerce} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Kicker color="commerce">Share the magic</Kicker>
            <AppText variant="sectionTitle">{inviterPercentLabel ? `Earn ${inviterPercentLabel} in credits` : 'Earn bonus credits'}</AppText>
            <AppText variant="bodySm" color="muted">On every verified credit-pack purchase by friends you refer.</AppText>
          </View>
        </View>
        <PrimaryButton
          label="Share invite"
          accent="commerce"
          loading={isPreparingLink}
          onPress={() => void shareInvite()}
          accessibilityHint="Opens the native share sheet with your referral disclosure and link"
        />
        {shortCode ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: appTheme.spacing.gap,
              borderRadius: appTheme.radii.lg,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surfaceInset,
              paddingVertical: appTheme.spacing.compact,
              paddingLeft: appTheme.spacing.card,
              paddingRight: appTheme.spacing.compact,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <AppText variant="caption" color="muted">Your invite code</AppText>
              <AppText
                variant="sectionTitle"
                selectable
                accessibilityLabel={`Invite code ${shortCode.split('').join(' ')}`}
                style={{ letterSpacing: 4, fontVariant: ['tabular-nums'] }}
              >
                {shortCode}
              </AppText>
            </View>
            <SecondaryButton
              label="Copy code"
              icon={Copy}
              onPress={() => void copyCode()}
              accessibilityHint="Copies your six-character invite code, for friends to type when they sign up"
            />
          </View>
        ) : null}
        <SecondaryButton
          label="Copy referral link"
          disabled={isPreparingLink}
          onPress={() => void copyInvite()}
          accessibilityHint="Copies your invite message, referral disclosure, and personal referral link"
        />
        <AppText variant="caption" color="muted">{REFERRAL_DISCLOSURE}</AppText>
      </Card>

      {notice ? <StatusBlock tone={notice.tone} title={notice.title} body={notice.body} /> : null}

      {overviewQuery.isLoading ? <MetricGridSkeleton label="Loading invite activity" /> : null}

      {overviewQuery.error ? (
        <View style={{ gap: appTheme.spacing.gap }}>
          <StatusBlock tone="danger" title="Could not load invite activity" body="Your referral link and existing rewards are safe. Check your connection, then retry." />
          <SecondaryButton label="Retry invite activity" onPress={() => void overviewQuery.refetch()} />
        </View>
      ) : null}

      {overviewQuery.data ? (
        <>
          <ReferralMetrics stats={overviewQuery.data.stats} />
          <RewardActivity rewards={overviewQuery.data.recentRewards} />
        </>
      ) : null}

      <Card variant="soft">
        <AppText variant="cardTitle">How rewards work</AppText>
        <RuleRow
          icon={<UserPlus size={appTheme.icon.compact} color={theme.colors.info} />}
          text={program
            ? `A new friend joins within ${program.attributionWindowDays} days of opening your link, or with your code.`
            : 'A new friend joins after opening your link, or with your code.'}
        />
        <RuleRow icon={<ShoppingBag size={appTheme.icon.compact} color={theme.colors.commerce} />} text={`They receive ${inviteeBonus} on their first verified credit-pack purchase.`} />
        <RuleRow icon={<CheckCircle2 size={appTheme.icon.compact} color={theme.colors.success} />} text={`You receive ${inviterBonus} on each verified credit-pack purchase they make.`} />
        <RuleRow icon={<RotateCcw size={appTheme.icon.compact} color={theme.colors.warning} />} text="Refunded or disputed purchases reverse the matching bonus credits." />
        <AppText variant="caption" color="faint">Bonus credits are for creation tools, have no cash value, and cannot unlock marketplace resources.</AppText>
      </Card>
    </Screen>
  );
}

function SignedOutInvite() {
  const theme = useAppTheme();
  const { api } = useAuth();
  const [codeInput, setCodeInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Saved here, as on the sign-in page: the code is this phone's invite from
  // now on, and the account made next claims it.
  const applyCode = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    const result = await saveTypedInviteCode(api, codeInput);
    setSaving(false);
    if (result.ok) {
      setSaved(result.message);
      setCodeInput('');
    } else {
      setError(result.message);
    }
  };

  return (
    <Screen keyboardAware>
      <SectionTitle
        title="Share creativity. Earn credits."
        body="Sign in to get your personal link, or apply an invite code you received before creating a new account."
      />
      <Card accent="commerce" padding="lg">
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 8 }}>
          <View style={{ width: 68, height: 68, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.colors.commerce}1f` }}>
            <Gift size={32} color={theme.colors.commerce} />
          </View>
          <AppText variant="sectionTitle" style={{ textAlign: 'center' }}>Friends create better together</AppText>
          {/* Signed out there is no account to read the program's terms for, so
              no numbers here: the invite link's own landing names them. */}
          <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>
            New users can receive bonus credits on their first top-up. Inviters earn bonus credits when referred friends top up.
          </AppText>
        </View>
        <PrimaryButton
          label="Sign in to invite friends"
          accent="commerce"
          onPress={() => router.push({ pathname: '/auth', params: { returnTo: '/invite' } } as never)}
        />
      </Card>

      <Card variant="soft">
        <AppText variant="cardTitle">Have an invite code?</AppText>
        <AppText variant="bodySm" color="muted">Type the 6-character code a friend gave you, or paste their invite link, before you create your account.</AppText>
        <AppTextInput
          label="Invite code"
          accessibilityLabel="Invite code or invite link"
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="K7P2QX or invite link"
          value={codeInput}
          onChangeText={(value) => {
            setCodeInput(value);
            if (error) setError(null);
          }}
          onSubmitEditing={() => void applyCode()}
          returnKeyType="go"
        />
        {error ? <StatusBlock tone="danger" title="Invite code not saved" body={error} /> : null}
        {saved ? <StatusBlock tone="success" title="Invite saved" body={saved} /> : null}
        <PrimaryButton
          label="Apply invite code"
          loading={saving}
          disabled={!codeInput.trim() || saving}
          onPress={() => void applyCode()}
        />
      </Card>
    </Screen>
  );
}

function ReferralMetrics({ stats }: { stats: ReferralStats }) {
  const theme = useAppTheme();
  const metrics = [
    { label: 'Link visits', value: stats.visits, icon: ShareGlyph, color: theme.colors.info },
    { label: 'Friends joined', value: stats.signups, icon: UsersRound, color: theme.colors.primary },
    { label: 'Purchasers', value: stats.purchasers, icon: ShoppingBag, color: theme.colors.commerce },
    { label: 'Credits earned', value: stats.creditsEarned, icon: Gift, color: theme.colors.success },
  ];

  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <AppText variant="sectionTitle">Your invite activity</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: appTheme.spacing.gap }}>
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <View key={metric.label} style={{ width: '48%', flexGrow: 1 }}>
              <Card variant="soft" padding="sm" style={{ minHeight: 112 }}>
                <Icon size={20} color={metric.color} />
                <AppText variant="sectionTitle" style={{ fontVariant: ['tabular-nums'] }}>{formatCreditAmount(metric.value)}</AppText>
                <AppText variant="caption" color="muted">{metric.label}</AppText>
              </Card>
            </View>
          );
        })}
      </View>
      {stats.creditsReversed > 0 ? (
        <StatusBlock tone="warning" title={`${formatCreditAmount(stats.creditsReversed)} credits reversed`} body="A referred purchase was refunded or disputed." />
      ) : null}
    </View>
  );
}

function RewardActivity({ rewards }: { rewards: ReferralReward[] }) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <AppText variant="sectionTitle">Recent rewards</AppText>
      {rewards.length === 0 ? (
        <StatusBlock title="No rewards yet" body="Share your link to start filling this activity list." />
      ) : (
        <Card variant="soft" padding="sm">
          {rewards.map((reward, index) => (
            <View key={reward.id}>
              <View accessible accessibilityLabel={`${reward.status === 'reversed' ? 'Reversed' : 'Earned'} ${formatCreditAmount(reward.credits)} credits`} style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
                <View style={{ width: 38, height: 38, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: reward.status === 'reversed' ? theme.semantic.warning.background : theme.semantic.success.background }}>
                  {reward.status === 'reversed'
                    ? <RotateCcw size={18} color={theme.colors.warning} />
                    : <Gift size={18} color={theme.colors.success} />}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <AppText variant="label">{reward.kind === 'invitee_first_purchase' ? 'First top-up bonus' : 'Friend top-up reward'}</AppText>
                  <AppText variant="caption" color="muted">{formatRewardDate(reward.createdAt)}</AppText>
                </View>
                <AppText variant="label" color={reward.status === 'reversed' ? 'warning' : 'success'} style={{ fontVariant: ['tabular-nums'] }}>
                  {reward.status === 'reversed' ? '-' : '+'}{formatCreditAmount(reward.credits)}
                </AppText>
              </View>
              {index < rewards.length - 1 ? <View style={{ height: 1, backgroundColor: theme.colors.borderSubtle }} /> : null}
            </View>
          ))}
        </Card>
      )}
    </View>
  );
}

function RuleRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ width: 34, height: 34, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surfaceStrong }}>{icon}</View>
      <AppText variant="bodySm" color="textSecondary" style={{ flex: 1, paddingTop: 6 }}>{text}</AppText>
    </View>
  );
}

function formatRewardDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Recent activity'
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
