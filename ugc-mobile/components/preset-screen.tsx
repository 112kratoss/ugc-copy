import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, Image as ImageIcon, RefreshCw, ShieldCheck, Upload, Video } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';

import { MediaPreview } from '@/components/media-preview';
import { AppText, Card, Kicker, Pill, PrimaryButton, SecondaryButton, StatusBlock } from '@/components/ui';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { haptic } from '@/lib/haptics';
import { assetDurationSeconds, pickMedia, uploadPickedMedia } from '@/lib/media';
import {
  isPresetSlug,
  PRESET_CONSENT_LINE,
  PRESET_SOUND_LINE,
  presetBoxAction,
  presetPriceLine,
  presetQuoteBody,
  presetStartBody,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
  type PresetBox,
  type PresetFilledBox,
  type PresetSummary,
} from '@/lib/preset-policy/preset-policy';
import {
  emptyPresetBoxes,
  presetGenerateState,
  presetQuoteLengths,
  presetStartRefusal,
  presetStatusMethod,
  withPresetPick,
  type PresetBoxState,
  type PresetRunPhase,
} from '@/lib/preset-run-view-model';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { GenerationStatusResponse } from '@/lib/types';

/**
 * A one-tap template in the app (docs/plans/one-tap-templates-plan-2026-11-30.md): its demo, a box
 * per file, the price, Generate, the run and its result. The template's model, settings and prompt
 * stay on the server; the screen knows what `PresetSummary` says. The rules and words are the
 * web's too (`lib/preset-policy/`), and what the screen does with them is
 * `lib/preset-run-view-model.ts`.
 */

const POLL_FALLBACK_MS = 5_000;
const POLL_LIMIT_MS = 15 * 60 * 1000;

function idempotencyKey(): string {
  const random = () => Math.random().toString(16).slice(2, 10);
  return `preset-${Date.now().toString(16)}-${random()}${random()}`;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

function BoxCard({
  box,
  state,
  disabled,
  onPick,
  onRemove,
}: {
  box: PresetBox;
  state: PresetBoxState;
  disabled: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const theme = useAppTheme();
  const BoxIcon = box.kind === 'image' ? ImageIcon : Video;
  const file = state.file;
  return (
    <Card variant="soft" padding="md" style={{ gap: 10 }}>
      <AppText variant="cardTitle" heading>{box.label}</AppText>
      {box.tip ? <AppText variant="bodySm" color="muted">{box.tip}</AppText> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={file ? `Replace ${box.label}` : `${presetBoxAction(box)}: ${box.label}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPick}
        style={({ pressed }) => ({
          minHeight: 120,
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderStyle: file ? 'solid' : 'dashed',
          borderColor: state.problem ? theme.colors.danger : theme.colors.borderStrong,
          backgroundColor: theme.colors.surfaceStrong,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          opacity: pressed ? appTheme.opacity.pressed : 1,
        })}
      >
        {file && file.kind === 'image' ? (
          <Image source={{ uri: file.uri }} contentFit="cover" style={{ width: '100%', height: 180 }} accessibilityIgnoresInvertColors />
        ) : file ? (
          <View style={{ alignItems: 'center', gap: 6, padding: 16 }}>
            <Video color={theme.colors.text} size={appTheme.icon.feature} />
            <AppText variant="label">{file.fileName ?? 'Your clip'}</AppText>
            {typeof file.durationSeconds === 'number' ? (
              <AppText variant="caption" color="muted">{`${Math.round(file.durationSeconds * 10) / 10} seconds`}</AppText>
            ) : null}
          </View>
        ) : (
          <View style={{ alignItems: 'center', gap: 8, padding: 16 }}>
            <BoxIcon color={theme.colors.textSecondary} size={appTheme.icon.feature} />
            <AppText variant="label">{presetBoxAction(box)}</AppText>
          </View>
        )}
      </Pressable>
      {state.problem ? <AppText variant="bodySm" color={theme.colors.danger}>{state.problem}</AppText> : null}
      {file ? <SecondaryButton label="Remove" onPress={onRemove} disabled={disabled} /> : null}
    </Card>
  );
}

export function PresetScreen({ preset }: { preset: PresetSummary }) {
  const theme = useAppTheme();
  const { api, user, identityUserId } = useAuth();
  const queryClient = useQueryClient();
  const [boxes, setBoxes] = useState<Record<string, PresetBoxState>>(() => emptyPresetBoxes(preset));
  const [quote, setQuote] = useState<{ key: string; credits: number | null; error: string | null } | null>(null);
  const [run, setRun] = useState<PresetRunPhase>({ phase: 'idle' });
  const pollAbort = useRef<AbortController | null>(null);

  useEffect(() => () => pollAbort.current?.abort(), []);

  const lengths = useMemo(() => presetQuoteLengths(preset, boxes), [boxes, preset]);
  const lengthsKey = lengths ? JSON.stringify(lengths) : null;
  const quotedCredits = quote && quote.key === lengthsKey ? quote.credits : null;
  const quoteError = quote && quote.key === lengthsKey ? quote.error : null;
  const generate = presetGenerateState(preset, boxes, quotedCredits, run);
  const busy = run.phase === 'uploading' || run.phase === 'starting' || run.phase === 'running';

  useEffect(() => {
    if (!lengthsKey) return;
    let live = true;
    api.quotePreset(preset.slug, presetQuoteBody(preset.version, JSON.parse(lengthsKey) as PresetFilledBox[]))
      .then((answer) => {
        if (!live) return;
        const read = readPresetQuote(answer);
        setQuote(read
          ? { key: lengthsKey, credits: read.costCredits, error: null }
          : { key: lengthsKey, credits: null, error: 'The price could not be worked out. Try another clip.' });
      })
      .catch((error: unknown) => {
        if (!live) return;
        setQuote({ key: lengthsKey, credits: null, error: error instanceof Error ? error.message : 'The price could not be worked out.' });
      });
    return () => {
      live = false;
    };
  }, [api, lengthsKey, preset.slug, preset.version]);

  const pick = useCallback(async (box: PresetBox) => {
    const asset = await pickMedia(box.kind === 'image' ? 'image' : 'video');
    if (!asset) return;
    haptic.select();
    if (run.phase === 'failed' || run.phase === 'succeeded' || run.phase === 'short') setRun({ phase: 'idle' });
    setBoxes((current) => withPresetPick(current, box, {
      uri: asset.uri,
      kind: asset.type === 'video' ? 'video' : 'image',
      mimeType: asset.mimeType ?? null,
      fileName: asset.fileName ?? null,
      sizeBytes: asset.fileSize ?? null,
      durationSeconds: asset.type === 'video' ? assetDurationSeconds(asset.duration) : null,
    }));
  }, [run.phase]);

  const follow = useCallback(async (statusPath: string, predictionId: string, generationId: string | null) => {
    const method = presetStatusMethod(statusPath);
    if (!method) {
      setRun({ phase: 'background' });
      return;
    }
    const controller = new AbortController();
    pollAbort.current?.abort();
    pollAbort.current = controller;
    const startedAt = Date.now();
    while (!controller.signal.aborted && Date.now() - startedAt < POLL_LIMIT_MS) {
      let status: GenerationStatusResponse;
      try {
        status = await api[method](predictionId);
      } catch {
        // A status read that fails says nothing of the run, which goes on with its credits.
        if (!controller.signal.aborted) setRun({ phase: 'background' });
        return;
      }
      if (controller.signal.aborted) return;
      if (status.status === 'succeeded') {
        haptic.success();
        setRun({ phase: 'succeeded', generationId, output: status.output || status.outputs?.[0] || '' });
        invalidateActiveGenerations(queryClient, identityUserId);
        return;
      }
      if (status.status === 'failed') {
        setRun({ phase: 'failed', message: status.error || 'The run failed. Your credits were returned.' });
        invalidateActiveGenerations(queryClient, identityUserId);
        return;
      }
      setRun((current) => (current.phase === 'running' ? { ...current, queued: status.queued === true } : current));
      await wait(typeof status.retryAfterMs === 'number' && status.retryAfterMs > 0 ? status.retryAfterMs : POLL_FALLBACK_MS, controller.signal);
    }
    if (!controller.signal.aborted) setRun({ phase: 'background' });
  }, [api, identityUserId, queryClient]);

  const start = useCallback(async () => {
    if (!generate.enabled) return;
    setRun({ phase: 'uploading' });
    let filled: PresetFilledBox[];
    try {
      filled = await Promise.all(preset.boxes
        .filter((box) => boxes[box.key]?.file)
        .map(async (box) => {
          const file = boxes[box.key].file!;
          const uploaded = await uploadPickedMedia(file.uri, {
            api,
            mimeType: file.mimeType,
            fileName: file.fileName,
            sizeBytes: file.sizeBytes,
            durationSeconds: file.durationSeconds,
            kind: file.kind,
          });
          return { box: box.key, url: uploaded.signedUrl, storagePath: uploaded.storagePath, durationSeconds: file.durationSeconds };
        }));
    } catch (error) {
      setRun({ phase: 'failed', message: error instanceof Error ? error.message : 'Your files could not be uploaded.' });
      return;
    }

    setRun({ phase: 'starting' });
    let answer: unknown;
    try {
      answer = await api.startPresetRun(preset.slug, presetStartBody(preset.version, filled, generate.startPrice), idempotencyKey());
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 0) {
        // Sent, with no answer: whether the run began is unknown, and Studio will show it if it did.
        setRun({ phase: 'background' });
        return;
      }
      const refusal = presetStartRefusal(error.status, error.details ?? { code: error.code, error: error.message });
      if (refusal.unconfirmed) {
        setRun({ phase: 'background' });
        return;
      }
      if (Object.keys(refusal.boxProblems).length > 0) {
        setBoxes((current) => Object.fromEntries(Object.entries(current).map(([key, state]) => [
          key,
          refusal.boxProblems[key] ? { ...state, problem: refusal.boxProblems[key] } : state,
        ])));
      }
      if (refusal.quotedCredits !== null && lengthsKey) setQuote({ key: lengthsKey, credits: refusal.quotedCredits, error: null });
      if (refusal.reload) void queryClient.invalidateQueries({ queryKey: ['preset', preset.slug] });
      setRun(refusal.topUp ? { phase: 'short', cost: generate.startPrice } : { phase: 'failed', message: refusal.message });
      return;
    }
    const started = readPresetStartResponse(answer);
    if (!started) {
      setRun({ phase: 'background' });
      return;
    }
    haptic.light();
    invalidateActiveGenerations(queryClient, identityUserId);
    setRun({ phase: 'running', queued: started.queued, cost: started.cost, generationId: started.generationId });
    void follow(started.statusPath, started.predictionId, started.generationId);
  }, [api, boxes, follow, generate.enabled, generate.startPrice, identityUserId, lengthsKey, preset.boxes, preset.slug, preset.version, queryClient]);

  const signedIn = Boolean(user);
  const aspect = preset.aspectRatio?.split(':').map(Number);
  const demoHeight = aspect && aspect.length === 2 && aspect[0] > 0 ? Math.min(420, Math.round(260 * (aspect[1] / aspect[0]))) : 320;

  return (
    <ScrollView
      keyboardShouldPersistTaps="never"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: appTheme.spacing.screen, gap: appTheme.spacing.section, paddingBottom: 48 }}
    >
      <View style={{ gap: 8 }}>
        <Kicker>{preset.staged ? 'Staged for testing' : 'One tap'}</Kicker>
        <AppText variant="pageTitle" heading>{preset.name}</AppText>
        {preset.tagline ? <AppText variant="body" color="muted">{preset.tagline}</AppText> : null}
      </View>

      {preset.demo.after ? (
        <View style={{ gap: 8 }}>
          <AppText variant="label" color="muted">Example</AppText>
          <MediaPreview
            url={preset.demo.after.url}
            kind={preset.demo.after.kind}
            height={demoHeight}
            poster={preset.demo.after.posterUrl ? { url: preset.demo.after.posterUrl } : null}
          />
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <AppText variant="sectionTitle" heading>Make yours</AppText>
        {preset.boxes.map((box) => (
          <BoxCard
            key={box.key}
            box={box}
            state={boxes[box.key] ?? { file: null, problem: null }}
            disabled={busy}
            onPick={() => void pick(box)}
            onRemove={() => setBoxes((current) => withPresetPick(current, box, null))}
          />
        ))}
        {preset.boxes.some((box) => box.kind === 'image') ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <ShieldCheck color={theme.colors.success} size={appTheme.icon.compact} />
            <AppText variant="bodySm" style={{ flex: 1 }}>{PRESET_CONSENT_LINE}</AppText>
          </View>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {generate.price ? <Pill label={generate.price} /> : null}
          {quoteError ? <AppText variant="caption" color="muted">{quoteError}</AppText> : null}
        </View>
        {signedIn ? (
          <PrimaryButton
            label={generate.label}
            loadingLabel={run.phase === 'uploading' ? 'Uploading…' : 'Starting…'}
            loading={run.phase === 'uploading' || run.phase === 'starting'}
            disabled={!generate.enabled}
            icon={Upload}
            onPress={() => void withAiDataConsent(() => void start())}
          />
        ) : (
          <PrimaryButton
            label="Sign in to generate"
            trailingIcon={ArrowRight}
            onPress={() => router.push({ pathname: '/auth', params: { returnTo: `/templates/${preset.slug}` } } as never)}
          />
        )}
        {preset.outputKind === 'video' ? <AppText variant="caption" color="muted">{PRESET_SOUND_LINE}</AppText> : null}
      </View>

      {run.phase === 'running' ? (
        <StatusBlock
          tone="info"
          title={run.queued ? 'In line: it starts in a moment' : 'Making it now'}
          body={`${run.cost} credits held. It lands in Studio when it is done, and you are told even if you leave.`}
        />
      ) : null}
      {run.phase === 'background' ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="info" title="Still working" body="It goes on without this screen. It lands in Studio when it is done, and you are told." />
          <SecondaryButton label="Open Studio" onPress={() => router.push('/(tabs)/studio')} />
        </View>
      ) : null}
      {run.phase === 'short' ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="warning" title="Not enough credits for this run" body={run.cost !== null ? `It costs ${run.cost} credits. Nothing was charged.` : 'Nothing was charged.'} />
          <SecondaryButton label="Buy credits" onPress={() => router.push('/(tabs)/pricing')} />
        </View>
      ) : null}
      {run.phase === 'failed' ? <StatusBlock tone="danger" title="It did not work" body={run.message} /> : null}
      {run.phase === 'succeeded' ? (
        <View style={{ gap: 12 }}>
          <MediaPreview url={run.output} kind={preset.outputKind} height={demoHeight} />
          {run.generationId ? (
            <PrimaryButton
              label="Post"
              trailingIcon={ArrowRight}
              onPress={() => router.push({ pathname: '/post/new', params: { generationId: run.generationId } } as never)}
            />
          ) : null}
          <SecondaryButton label="Open in Studio" onPress={() => router.push('/(tabs)/studio')} />
          <SecondaryButton label="Try again" icon={RefreshCw} onPress={() => setRun({ phase: 'idle' })} />
        </View>
      ) : null}
    </ScrollView>
  );
}

/** The query key a template's read is kept under; a start refused with `PRESET_CHANGED` drops it. */
export function presetQueryKey(slug: string, userId: string | null, version: number | null) {
  return ['preset', slug, userId, version] as const;
}

/**
 * `templates/<slug>`: a one-tap template when the address is one, else the canvas template's
 * screen, as before (`renderTemplate`). A read that fails is no template either: the canvas
 * screen then says what it can of the address.
 */
export function PresetOrTemplateScreen({
  slug,
  version,
  renderTemplate,
}: {
  slug: string;
  version: number | null;
  renderTemplate: () => ReactElement;
}) {
  const theme = useAppTheme();
  const { api, identityUserId } = useAuth();
  const candidate = isPresetSlug(slug);
  const presetQuery = useQuery({
    queryKey: presetQueryKey(slug, identityUserId, version),
    enabled: candidate,
    retry: false,
    queryFn: async () => {
      try {
        return readPresetSummary((await api.getPreset(slug, { version })).preset);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
  if (!candidate) return renderTemplate();
  if (presetQuery.isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.background }}>
        <ActivityIndicator accessibilityLabel="Loading template" color={theme.colors.primary} />
      </View>
    );
  }
  return presetQuery.data ? <PresetScreen preset={presetQuery.data} /> : renderTemplate();
}

/** A one-tap template in the Templates list: its result as the poster, its name and its price. */
export function PresetCatalogCard({ preset }: { preset: PresetSummary }) {
  const theme = useAppTheme();
  const after = preset.demo.after;
  const poster = after ? (after.kind === 'image' ? after.url : after.posterUrl) : null;
  const price = presetPriceLine(preset.price);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${preset.name}${price ? `, ${price}` : ''}. Use template`}
      onPress={() => router.push(`/templates/${encodeURIComponent(preset.slug)}` as never)}
      style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Card padding="sm" style={{ gap: 10 }}>
        <View style={{ height: 220, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceStrong, alignItems: 'center', justifyContent: 'center' }}>
          {poster ? (
            <Image source={{ uri: poster }} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
          ) : (
            <Video color={theme.colors.textSecondary} size={appTheme.icon.feature} />
          )}
        </View>
        <View style={{ gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
          <AppText variant="cardTitle" heading numberOfLines={2}>{preset.name}</AppText>
          {preset.tagline ? <AppText variant="bodySm" color="muted" numberOfLines={2}>{preset.tagline}</AppText> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
            {price ? <Pill label={price} /> : <View />}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <AppText variant="label">Use template</AppText>
              <ArrowRight color={theme.colors.text} size={appTheme.icon.sm} />
            </View>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}
