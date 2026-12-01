'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Image as ImageIcon, Loader2, RefreshCw, ShieldCheck, Sparkles, Video } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, Kicker, MediaFrame, Pill, StatusCallout, Surface, Text } from '@/components/DesignSystem';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { TemplatePageShell, TemplateSlotUpload } from '@/components/templates/TemplatePrimitives';
import { openCreditTopUp } from '@/lib/credit-top-up';
import {
  announceGenerationStarted,
  fetchGenerationStatusWithRetry,
  isGenerationStatusAbortError,
  useAnnounceRunOnPage,
  waitForNextGenerationStatusPoll,
} from '@/lib/generation-status-client';
import {
  clearPendingPresetStart,
  parsePendingPresetStart,
  readPendingPresetStartRaw,
  savePendingPresetStart,
  subscribePendingPresetStarts,
  type PendingPresetStart,
} from '@/lib/preset-pending-start';
import { isUnconfirmedOutcome, readJsonResponse } from '@/lib/read-json-response';
import { supabase } from '@/lib/supabase';
import { uploadMediaToTemporaryStorage } from '@/lib/temporary-media-upload';
import {
  PRESET_CONSENT_LINE,
  PRESET_NEW_RUN_WORDS,
  PRESET_SOUND_LINE,
  PRESET_UNCONFIRMED_WORDS,
  presetBoxesReady,
  presetClipProblem,
  presetGenerateLabel,
  presetMainAction,
  presetPriceChangedWords,
  presetQuoteBody,
  presetShownPrice,
  presetStartBody,
  presetStartOutcome,
  presetStartPrice,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
  type PresetBox,
  type PresetFilledBox,
  type PresetMedia,
  type PresetSummary,
} from '../../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * A one-tap template's page (docs/plans/one-tap-templates-plan-2026-11-30.md): its demo, one box
 * per file it takes, the price, Generate, the run and its result. The template's model, settings
 * and prompt stay on the server; this page knows only what `PresetSummary` says.
 *
 * The run is the creators' own (`POST /api/presets/:slug/runs`), followed on the status route the
 * start names, so it is held, queued, refunded and announced as theirs, and lands in Studio.
 */

type BoxState = {
  file: File | null;
  previewUrl: string | null;
  durationSeconds: number | null;
  measuring: boolean;
  error: string | null;
};

type RunState =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'starting' }
  | { phase: 'running'; queued: boolean; cost: number; generationId: string | null; statusUrl: string }
  /** Started for sure, and no longer followed here (a long run, or reads that kept failing). */
  | { phase: 'background'; cost: number; generationId: string | null; statusUrl: string }
  | { phase: 'succeeded'; generationId: string | null; output: string }
  /** A refusal, or a run that failed (`generationId` then names it, and it was refunded). */
  | { phase: 'failed'; message: string; generationId?: string | null }
  /** The price moved, with nothing held: the next press starts at the new price. */
  | { phase: 'repriced'; message: string }
  | { phase: 'short'; cost: number | null };

const EMPTY_BOX: BoxState = { file: null, previewUrl: null, durationSeconds: null, measuring: false, error: null };

/** A clip's length, read from the file in the browser as the creators read it. */
function measureMediaSeconds(file: File, kind: 'video' | 'audio'): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const element = document.createElement(kind === 'audio' ? 'audio' : 'video');
    element.preload = 'metadata';
    const done = (value: number | null) => {
      URL.revokeObjectURL(url);
      element.removeAttribute('src');
      resolve(value);
    };
    element.onloadedmetadata = () => done(Number.isFinite(element.duration) && element.duration > 0 ? element.duration : null);
    element.onerror = () => done(null);
    element.src = url;
  });
}

/** What a box takes, under it: the kinds the creators' upload takes, and a clip's bounds. */
function presetBoxRequirements(box: PresetBox): string {
  if (box.kind === 'image') return 'JPEG, PNG or WebP';
  const bounds = box.minSeconds && box.maxSeconds
    ? ` · ${box.minSeconds} to ${box.maxSeconds} seconds`
    : box.maxSeconds ? ` · up to ${box.maxSeconds} seconds` : '';
  return `MP4 or MOV${bounds}`;
}

function newIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

function DemoMedia({ media, label }: { media: PresetMedia; label: string }) {
  if (media.kind === 'video') {
    return (
      <InlineMediaVideo
        src={media.url}
        poster={media.posterUrl ?? undefined}
        muted
        loop
        autoPlay
        playsInline
        preload="metadata"
        aria-label={label}
        className="h-full w-full object-cover"
      />
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={media.url} alt={label} loading="lazy" decoding="async" className="h-full w-full object-cover" />;
}

export default function PresetPageClient({
  preset,
  requestedVersion = null,
}: {
  preset: PresetSummary;
  /** The version the address asked for (`?version=`), which sign-in brings the person back to. */
  requestedVersion?: string | null;
}) {
  const router = useRouter();
  const { session, credits } = useAuth();
  const userId = session?.user?.id ?? null;
  const [boxes, setBoxes] = useState<Record<string, BoxState>>(() => Object.fromEntries(preset.boxes.map((box) => [box.key, EMPTY_BOX])));
  // A quote of these files, kept by the version and the clips' lengths it was asked for, so a
  // change of clip or of version drops it without a reset of its own.
  const [quote, setQuote] = useState<{ key: string; credits: number | null; error: string | null } | null>(null);
  // Set when a start's refusal said the price moved: these files are priced again before a press.
  const [repriceKey, setRepriceKey] = useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [run, setRun] = useState<RunState>({ phase: 'idle' });
  // The start this page sent and has no answer to, held in memory beside the tab's kept copy.
  const [heldStart, setHeldStart] = useState<PendingPresetStart | null>(null);
  // What the server said to the last Check again, when it said nothing of the first attempt.
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // The template's own price read again after a price refusal, for the version it was read for:
  // a flat template starts at it whatever files come next (#992's recheck), with no page refresh,
  // which a failed read would turn into the error page.
  const [freshPrice, setFreshPrice] = useState<{ version: number; price: PresetSummary['price'] } | null>(null);
  const price = freshPrice && freshPrice.version === preset.version ? freshPrice.price : preset.price;
  const pollAbort = useRef<AbortController | null>(null);
  const previewUrls = useRef(new Set<string>());

  useEffect(() => () => {
    pollAbort.current?.abort();
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
  }, []);

  const keptRaw = useSyncExternalStore(subscribePendingPresetStarts, () => readPendingPresetStartRaw(preset.slug), () => null);
  const keptStart = useMemo(() => parsePendingPresetStart(keptRaw, { slug: preset.slug, userId }), [keptRaw, preset.slug, userId]);
  // Only the signed-in account's own: a start another account sent is never asked again under this one.
  const pendingStart = (heldStart && heldStart.userId === userId ? heldStart : null) ?? keptStart;

  const filled = useMemo(() => new Set(Object.entries(boxes).filter(([, state]) => state.file).map(([key]) => key)), [boxes]);
  const anyProblem = Object.values(boxes).some((state) => state.error || state.measuring);
  const ready = presetBoxesReady(preset.boxes, filled) && !anyProblem;
  const lengths = useMemo(() => preset.boxes
    .filter((box) => box.kind !== 'image' && boxes[box.key]?.file)
    .map((box) => ({ box: box.key, durationSeconds: boxes[box.key]?.durationSeconds ?? null })), [boxes, preset.boxes]);
  const quoteKey = lengths.every((entry) => entry.durationSeconds !== null)
    ? `${preset.version}|${JSON.stringify(lengths)}`
    : null;
  // A length-priced template asks for its quote once every clip is measured; any template asks
  // again after a start's refusal said its price moved.
  const wantsQuote = quoteKey !== null && ready && (price?.followsLength === true || repriceKey === quoteKey);
  const quoteForFiles = quote && quote.key === quoteKey ? quote : null;
  const quotedCredits = quoteForFiles?.credits ?? null;
  const startPrice = wantsQuote && quotedCredits === null ? null : presetStartPrice(price, quotedCredits);
  const shownPrice = presetShownPrice(price, quotedCredits);
  const busy = run.phase === 'uploading' || run.phase === 'starting' || run.phase === 'running';
  // While a start may have begun, or a run goes on unseen, the boxes and Generate wait: the button asks again.
  const held = !busy && (pendingStart !== null || run.phase === 'background');
  // Owner, 2026-11-02: a balance known to be short of the run is sold credits in Generate's place.
  const mainAction = presetMainAction({ signedIn: Boolean(session), held, busy, ready, startPrice, balance: credits });

  // The app-wide poller leaves a run this page shows to the page, and its end to the page's own words.
  const shownRunId = run.phase === 'running' || run.phase === 'background' || run.phase === 'succeeded' || run.phase === 'failed'
    ? run.generationId ?? null
    : null;
  useAnnounceRunOnPage(
    shownRunId,
    run.phase === 'running',
    run.phase === 'succeeded' ? 'succeeded' : run.phase === 'failed' && run.generationId ? 'failed' : null,
  );

  useEffect(() => {
    if (!wantsQuote || !quoteKey) return;
    const controller = new AbortController();
    const key = quoteKey;
    fetch(`/api/presets/${encodeURIComponent(preset.slug)}/quote`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(presetQuoteBody(preset.version, lengths)),
    })
      .then(async (response) => {
        const body = await readJsonResponse(response);
        const answered = response.ok ? readPresetQuote(body) : null;
        setQuote(answered
          ? { key, credits: answered.costCredits, error: null }
          : { key, credits: null, error: 'The price could not be worked out.' });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setQuote({ key, credits: null, error: 'The price could not be worked out.' });
      });
    return () => controller.abort();
    // `lengths` is what `quoteKey` spells out; the key alone decides when to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, wantsQuote, quoteAttempt, preset.slug, preset.version]);

  const chooseFile = useCallback(async (box: PresetBox, file: File | null) => {
    const previous = boxes[box.key]?.previewUrl;
    if (previous) {
      URL.revokeObjectURL(previous);
      previewUrls.current.delete(previous);
    }
    if (run.phase === 'failed' || run.phase === 'succeeded' || run.phase === 'repriced' || run.phase === 'short') setRun({ phase: 'idle' });
    if (!file) {
      setBoxes((current) => ({ ...current, [box.key]: EMPTY_BOX }));
      return;
    }
    const previewUrl = URL.createObjectURL(file);
    previewUrls.current.add(previewUrl);
    if (box.kind === 'image') {
      const error = file.type.startsWith('image/') ? null : 'Choose a picture here.';
      setBoxes((current) => ({ ...current, [box.key]: { file, previewUrl, durationSeconds: null, measuring: false, error } }));
      return;
    }
    setBoxes((current) => ({ ...current, [box.key]: { file, previewUrl, durationSeconds: null, measuring: true, error: null } }));
    const seconds = await measureMediaSeconds(file, box.kind);
    // Only while the box still holds this file: a clip chosen since keeps its own length.
    setBoxes((current) => (current[box.key]?.file !== file ? current : {
      ...current,
      [box.key]: {
        ...current[box.key],
        measuring: false,
        durationSeconds: seconds,
        error: seconds === null ? 'This file\'s length could not be read. Try another clip.' : presetClipProblem(box, seconds),
      },
    }));
  }, [boxes, run.phase]);

  const followRun = useCallback(async (statusUrl: string, generationId: string | null) => {
    const controller = new AbortController();
    pollAbort.current?.abort();
    pollAbort.current = controller;
    const startedAt = Date.now();
    try {
      while (Date.now() - startedAt < 15 * 60 * 1000) {
        const data = await fetchGenerationStatusWithRetry({
          url: statusUrl,
          getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
          signal: controller.signal,
        });
        if (data.status === 'succeeded') {
          setRun({ phase: 'succeeded', generationId, output: data.output || data.outputs?.[0] || '' });
          return;
        }
        if (data.status === 'failed') {
          // A failed run is refunded; the balance on screen is still the debited one.
          window.dispatchEvent(new Event('credits_updated'));
          setRun({ phase: 'failed', message: data.error || 'The run failed. Your credits were returned.', generationId });
          return;
        }
        setRun((current) => (current.phase === 'running' ? { ...current, queued: data.queued === true } : current));
        await waitForNextGenerationStatusPoll(data.retryAfterMs, { signal: controller.signal });
      }
      setRun((current) => ({ phase: 'background', cost: current.phase === 'running' ? current.cost : 0, generationId, statusUrl }));
    } catch (error) {
      if (controller.signal.aborted || isGenerationStatusAbortError(error)) return;
      // The run goes on with its credits; Check again follows it here once more, and Studio shows it.
      setRun((current) => ({ phase: 'background', cost: current.phase === 'running' ? current.cost : 0, generationId, statusUrl }));
    }
  }, []);

  /**
   * Sends a start, or asks again with one kept (`replay`), and acts on the answer by the shared
   * rule: a Check again refused before the server looks its key up keeps the start.
   */
  const send = useCallback(async (start: PendingPresetStart, { replay }: { replay: boolean }) => {
    setRun({ phase: 'starting' });
    setCheckNote(null);
    const settle = () => {
      clearPendingPresetStart(start.slug, start.idempotencyKey);
      setHeldStart(null);
    };
    let response: Response;
    try {
      const accessToken = (await supabase.auth.getSession()).data.session?.access_token ?? session?.access_token ?? null;
      response = await fetch(`/api/presets/${encodeURIComponent(start.slug)}/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          'Idempotency-Key': start.idempotencyKey,
        },
        body: JSON.stringify(start.body),
      });
    } catch {
      // No answer: the start is kept, and Check again asks with the same key and body.
      setRun({ phase: 'idle' });
      return;
    }
    const body = await readJsonResponse(response);
    const started = response.ok ? readPresetStartResponse(body) : null;
    if (started) {
      settle();
      window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: started.remainingCredits } }));
      announceGenerationStarted();
      const statusUrl = `${started.statusPath}?id=${encodeURIComponent(started.predictionId)}`;
      setRun({ phase: 'running', queued: started.queued, cost: started.cost, generationId: started.generationId, statusUrl });
      void followRun(statusUrl, started.generationId);
      return;
    }
    const outcome = isUnconfirmedOutcome(response, body) ? { kind: 'unconfirmed' as const } : presetStartOutcome(response.status, body, { replay });
    if (outcome.kind === 'unconfirmed' || outcome.kind === 'unsent') {
      setCheckNote(outcome.kind === 'unconfirmed' ? outcome.message ?? null : null);
      setRun({ phase: 'idle' });
      return;
    }
    settle();
    switch (outcome.kind) {
      case 'short': {
        const cost = typeof start.body.expectedCostCredits === 'number' ? start.body.expectedCostCredits : null;
        // The server's balance decides, never the one this page last read. Nothing was held.
        setRun({ phase: 'short', cost });
        openCreditTopUp(cost !== null && credits !== null ? { cost, balance: credits } : null);
        return;
      }
      case 'price': {
        // Nothing was held. The measured lengths replace the page's, and the files are priced again.
        if (outcome.lengths.length > 0) {
          setBoxes((current) => {
            const next = { ...current };
            for (const { box, durationSeconds } of outcome.lengths) {
              if (next[box]?.file) next[box] = { ...next[box], durationSeconds };
            }
            return next;
          });
        }
        const measured = preset.boxes
          .filter((box) => box.kind !== 'image' && boxes[box.key]?.file)
          .map((box) => ({
            box: box.key,
            durationSeconds: outcome.lengths.find((length) => length.box === box.key)?.durationSeconds ?? boxes[box.key]?.durationSeconds ?? null,
          }));
        const key = `${preset.version}|${JSON.stringify(measured)}`;
        setRepriceKey(key);
        setQuote(outcome.credits !== null ? { key, credits: outcome.credits, error: null } : null);
        // With no figure in the answer, the same files are quoted anew, a length-priced template's
        // too, whose quote was already asked for under the same key.
        if (outcome.credits === null) setQuoteAttempt((count) => count + 1);
        setRun({ phase: 'repriced', message: presetPriceChangedWords(outcome.credits) });
        // The template's own price is read again, so a flat template keeps the new one whatever
        // files come next. A read that fails leaves the quote of these files, which still holds.
        void fetch(`/api/presets/${encodeURIComponent(preset.slug)}?version=${preset.version}`)
          .then(async (response) => {
            const summary = response.ok ? readPresetSummary(((await readJsonResponse(response)) as { preset?: unknown }).preset) : null;
            if (summary && summary.version === preset.version) setFreshPrice({ version: summary.version, price: summary.price });
          })
          .catch(() => undefined);
        return;
      }
      case 'reload':
        router.refresh();
        setRun({ phase: 'failed', message: outcome.message });
        return;
      case 'boxes':
        setBoxes((current) => {
          const next = { ...current };
          for (const [box, problem] of Object.entries(outcome.problems)) {
            if (next[box]) next[box] = { ...next[box], error: problem };
          }
          return next;
        });
        setRun({ phase: 'failed', message: outcome.message });
        return;
      case 'refused':
        setRun({ phase: 'failed', message: outcome.message });
    }
  }, [boxes, credits, followRun, preset.boxes, preset.slug, preset.version, router, session?.access_token]);

  const signIn = useCallback(() => {
    const version = requestedVersion ?? (preset.staged ? String(preset.version) : null);
    const returnUrl = `/templates/${preset.slug}${version ? `?version=${encodeURIComponent(version)}` : ''}`;
    router.push(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
  }, [preset.slug, preset.staged, preset.version, requestedVersion, router]);

  const generate = useCallback(async () => {
    if (!session?.access_token || !userId) {
      signIn();
      return;
    }
    if (!ready || busy || held || startPrice === null) return;
    setRun({ phase: 'uploading' });
    let files: PresetFilledBox[];
    try {
      files = await Promise.all(preset.boxes
        .filter((box) => boxes[box.key]?.file)
        .map(async (box) => {
          const state = boxes[box.key];
          const uploaded = await uploadMediaToTemporaryStorage(state.file as File, { userId });
          return { box: box.key, url: uploaded.signedUrl, storagePath: uploaded.storagePath, durationSeconds: state.durationSeconds };
        }));
    } catch (error) {
      setRun({ phase: 'failed', message: error instanceof Error ? error.message : 'Your files could not be uploaded.' });
      return;
    }
    // One key per run, kept with the exact body before it is sent: asking again after a lost
    // answer sends both unchanged, so the run starts, and is charged, once.
    const start: PendingPresetStart = {
      version: 1,
      slug: preset.slug,
      presetVersion: preset.version,
      idempotencyKey: newIdempotencyKey(),
      body: presetStartBody(preset.version, files, startPrice),
      userId,
      createdAt: new Date().toISOString(),
    };
    setHeldStart(start);
    savePendingPresetStart(start);
    await send(start, { replay: false });
  }, [boxes, busy, held, preset.boxes, preset.slug, preset.version, ready, send, session?.access_token, signIn, startPrice, userId]);

  const checkAgain = useCallback(() => {
    if (pendingStart) {
      void send(pendingStart, { replay: true });
      return;
    }
    if (run.phase === 'background') {
      setRun({ phase: 'running', queued: false, cost: run.cost, generationId: run.generationId, statusUrl: run.statusUrl });
      void followRun(run.statusUrl, run.generationId);
    }
  }, [followRun, pendingStart, run, send]);

  /** Gives up the kept start, as the creators let a person: the next press is a new run, charged again. */
  const startOver = useCallback(() => {
    if (pendingStart) clearPendingPresetStart(pendingStart.slug, pendingStart.idempotencyKey);
    setHeldStart(null);
    setCheckNote(null);
    setRun({ phase: 'idle' });
  }, [pendingStart]);

  const OutputIcon = preset.outputKind === 'video' ? Video : ImageIcon;
  const hasPhotoBox = preset.boxes.some((box) => box.kind === 'image');

  return (
    <TemplatePageShell>
      <div className="mb-6">
        <Link href="/templates" className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-bold text-zinc-400 hover:text-white">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Templates
        </Link>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section aria-labelledby="preset-title" className="min-w-0">
          <Kicker icon={Sparkles}>{preset.staged ? 'Template · staged for testing' : 'Template'}</Kicker>
          <Text as="h1" variant="pageTitle" className="mt-3" id="preset-title">{preset.name}</Text>
          {preset.tagline ? <Text className="mt-3">{preset.tagline}</Text> : null}
          {preset.demo.after ? (
            <div className="mt-6 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)] items-center gap-3">
              <div className="grid gap-2">
                {preset.demo.before.map((media, index) => (
                  <MediaFrame key={media.url} aspectRatio={preset.aspectRatio?.replace(':', ' / ') ?? '9 / 16'} className="overflow-hidden rounded-2xl">
                    <DemoMedia media={media} label={`Example input ${index + 1}`} />
                  </MediaFrame>
                ))}
              </div>
              <ArrowRight className="h-5 w-5 text-zinc-500" aria-hidden />
              <MediaFrame aspectRatio={preset.aspectRatio?.replace(':', ' / ') ?? '9 / 16'} className="overflow-hidden rounded-2xl">
                <DemoMedia media={preset.demo.after} label="Example result" />
              </MediaFrame>
            </div>
          ) : null}
          {preset.description ? <Text variant="bodySm" className="mt-6">{preset.description}</Text> : null}
        </section>

        <section aria-labelledby="preset-make" className="min-w-0">
          <Surface padding="lg">
            <Text as="h2" variant="cardTitle" id="preset-make">Make yours</Text>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {preset.boxes.map((box) => {
                const state = boxes[box.key] ?? EMPTY_BOX;
                return (
                  <TemplateSlotUpload
                    key={box.key}
                    slot={{ key: box.key, kind: box.kind === 'image' ? 'image' : 'video', label: box.label, description: box.tip ?? undefined, required: box.required }}
                    file={state.file}
                    previewUrl={state.previewUrl}
                    stored={false}
                    disabled={busy || held}
                    validating={state.measuring}
                    error={state.error}
                    requirements={presetBoxRequirements(box)}
                    onChange={(file) => void chooseFile(box, file)}
                  />
                );
              })}
            </div>
            {hasPhotoBox ? (
              <p className="mt-4 flex items-start gap-2 text-sm font-semibold text-zinc-300">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-200" aria-hidden />
                {PRESET_CONSENT_LINE}
              </p>
            ) : null}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {shownPrice ? <Pill accent="neutral">{shownPrice}</Pill> : null}
              {quoteForFiles?.error ? (
                <>
                  <Text variant="caption" as="span">{quoteForFiles.error}</Text>
                  <Button variant="ghost" icon={RefreshCw} iconPosition="start" onClick={() => setQuoteAttempt((count) => count + 1)}>
                    Try again
                  </Button>
                </>
              ) : null}
            </div>
            {mainAction === 'check-again' ? (
              <Button variant="primary" className="mt-4 w-full" icon={RefreshCw} iconPosition="start" onClick={checkAgain}>
                Check again
              </Button>
            ) : mainAction === 'top-up' && startPrice !== null && credits !== null ? (
              <Button variant="primary" className="mt-4 w-full" onClick={() => openCreditTopUp({ cost: startPrice, balance: credits })}>
                Top Up Credits
              </Button>
            ) : (
              <Button
                variant="primary"
                className="mt-4 w-full"
                icon={busy ? Loader2 : OutputIcon}
                iconPosition="start"
                disabled={session ? !ready || busy || startPrice === null : false}
                pending={busy}
                onClick={() => (session ? void generate() : signIn())}
              >
                {session ? presetGenerateLabel(startPrice) : 'Sign in to generate'}
              </Button>
            )}
            {preset.outputKind === 'video' ? <Text variant="caption" className="mt-2">{PRESET_SOUND_LINE}</Text> : null}

            <div className="mt-6" aria-live="polite">
              {run.phase === 'uploading' ? <StatusCallout tone="info" icon={Loader2} title="Uploading your files…" /> : null}
              {run.phase === 'starting' ? <StatusCallout tone="info" icon={Loader2} title="Starting your run…" /> : null}
              {run.phase === 'running' ? (
                <StatusCallout
                  tone="info"
                  icon={Loader2}
                  title={run.queued ? 'In line: it starts in a moment' : 'Making it now'}
                  body={`${run.cost} credits held. It lands in Studio when it is done, and you are told even if you leave.`}
                />
              ) : null}
              {pendingStart && !busy ? (
                <div className="grid gap-3">
                  <StatusCallout
                    tone="warning"
                    title="Did it start?"
                    body={checkNote ?? PRESET_UNCONFIRMED_WORDS}
                    action={<Button href="/creations" variant="secondary">Open Studio</Button>}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <Text variant="caption" as="span">{PRESET_NEW_RUN_WORDS}</Text>
                    <Button variant="ghost" onClick={startOver}>Start a new run</Button>
                  </div>
                </div>
              ) : null}
              {run.phase === 'background' && !pendingStart ? (
                <StatusCallout
                  tone="info"
                  title="Still working"
                  body="It goes on without this page. It lands in Studio when it is done, and you are told. Check again to follow it here."
                  action={<Button href="/creations" variant="secondary">Open Studio</Button>}
                />
              ) : null}
              {run.phase === 'short' ? (
                <StatusCallout
                  tone="warning"
                  title="Not enough credits for this run"
                  body={run.cost !== null && credits !== null
                    ? `It costs ${run.cost} credits and you have ${credits}. Nothing was charged.`
                    : 'Nothing was charged.'}
                  action={(
                    <Button
                      variant="primary"
                      onClick={() => openCreditTopUp(run.cost !== null && credits !== null ? { cost: run.cost, balance: credits } : null)}
                    >
                      Top Up Credits
                    </Button>
                  )}
                />
              ) : null}
              {run.phase === 'repriced' ? (
                <StatusCallout tone="info" title="The price changed" body={run.message} />
              ) : null}
              {run.phase === 'failed' ? (
                <StatusCallout tone="danger" title="It did not work" body={run.message} />
              ) : null}
              {run.phase === 'succeeded' ? (
                <div className="grid gap-4">
                  <MediaFrame aspectRatio={preset.aspectRatio?.replace(':', ' / ') ?? '9 / 16'} className="overflow-hidden rounded-2xl">
                    {preset.outputKind === 'video' ? (
                      <InlineMediaVideo src={run.output} controls playsInline loop className="h-full w-full object-contain" aria-label="Your result" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={run.output} alt="Your result" className="h-full w-full object-contain" />
                    )}
                  </MediaFrame>
                  <div className="flex flex-wrap gap-3">
                    {run.generationId ? (
                      <Button href={`/post/new?generationId=${encodeURIComponent(run.generationId)}`} variant="primary" icon={ArrowRight}>Post</Button>
                    ) : null}
                    <Button href="/creations" variant="secondary">Open in Studio</Button>
                    <Button variant="ghost" icon={RefreshCw} iconPosition="start" onClick={() => setRun({ phase: 'idle' })}>Try again</Button>
                  </div>
                </div>
              ) : null}
            </div>
          </Surface>
        </section>
      </div>
      {/* The page's own top-up sheet: a short balance buys credits here (owner, 2026-11-02). */}
      <CreditTopUpHost />
    </TemplatePageShell>
  );
}
