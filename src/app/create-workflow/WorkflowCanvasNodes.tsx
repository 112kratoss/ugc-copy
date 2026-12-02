'use client';

import RecoverableMediaAudio from '@/components/RecoverableMediaAudio';

import {
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  getBezierPath,
  useUpdateNodeInternals,
  type EdgeProps,
  type NodeProps,
} from '@xyflow/react';
import {
  AudioLines,
  Clapperboard,
  Combine,
  Download,
  FileText,
  Image as ImageIcon,
  ImageDown,
  MessageSquareText,
  Mic,
  Music,
  Play,
  Plus,
  Scissors,
  ShieldCheck,
  Split,
  Trash2,
  Video,
  Volume2,
  Wand2,
} from 'lucide-react';

import { buildMediaProxyUrl, getDisplayMediaUrl, getStoredMediaLocation } from '@/lib/media-urls';
import { WorkflowOutputThumbnail, useWorkflowOutputGenerationId } from './WorkflowOutputThumbnails';
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  getVideoElementSupport,
  getVideoReferenceSupport,
} from '@/lib/client-generation-models';
import type { WorkflowAssistantPreviewState } from '@/lib/workflow-assistant-client';
import type {
  ApprovalGateNodeData,
  AudioInputNodeData,
  ImageGenerateNodeData,
  ImageInputNodeData,
  MotionGenerateNodeData,
  MusicGenerateNodeData,
  NoteNodeData,
  SoundEffectsGenerateNodeData,
  TextInputNodeData,
  VideoAudioNodeData,
  VideoFrameNodeData,
  VideoGenerateNodeData,
  VideoInputNodeData,
  VideoJoinNodeData,
  VideoSplitNodeData,
  VideoTrimNodeData,
  VoiceoverGenerateNodeData,
  WorkflowCanvasEdge,
  WorkflowCanvasNode,
  WorkflowNodeCapabilityValidation,
  WorkflowNodeData,
  WorkflowNodeKind,
} from '@/lib/workflow-canvas';
import {
  WORKFLOW_JOIN_CLIP_HANDLES,
  WORKFLOW_JOIN_MAX_CLIPS,
  WORKFLOW_JOIN_MIN_CLIPS,
  WORKFLOW_SUBJECTS_VIDEO_MODEL,
  WORKFLOW_UTILITY_MAX_INPUT_SECONDS,
  getWorkflowVideoStepInputSides,
  isSeedance2VideoModel,
  normalizeNodeData,
} from '@/lib/workflow-canvas';
import type {
  PreviewMediaKind,
  PreviewMediaState,
} from './workflowCanvasUiTypes';

export interface WorkflowNodeLibraryItem {
  type: WorkflowNodeKind;
  label: string;
  icon: ReactNode;
}

export const WORKFLOW_NODE_LIBRARY: WorkflowNodeLibraryItem[] = [
  { type: 'text-input', label: 'Prompt', icon: <FileText className="h-4 w-4" /> },
  { type: 'image-input', label: 'Image input', icon: <ImageIcon className="h-4 w-4" /> },
  { type: 'video-input', label: 'Video input', icon: <Video className="h-4 w-4" /> },
  { type: 'audio-input', label: 'Audio input', icon: <Volume2 className="h-4 w-4" /> },
  { type: 'image-generate', label: 'Image gen', icon: <ImageIcon className="h-4 w-4" /> },
  { type: 'video-generate', label: 'Video gen', icon: <Clapperboard className="h-4 w-4" /> },
  { type: 'approval-gate', label: 'Approval', icon: <ShieldCheck className="h-4 w-4" /> },
  { type: 'motion-generate', label: 'Motion', icon: <Wand2 className="h-4 w-4" /> },
  { type: 'voiceover-generate', label: 'Voiceover', icon: <Mic className="h-4 w-4" /> },
  { type: 'sound-effects-generate', label: 'Sound FX', icon: <Volume2 className="h-4 w-4" /> },
  { type: 'video-frame', label: 'Frame', icon: <ImageDown className="h-4 w-4" /> },
  { type: 'video-trim', label: 'Trim', icon: <Scissors className="h-4 w-4" /> },
  { type: 'video-join', label: 'Join', icon: <Combine className="h-4 w-4" /> },
  { type: 'video-audio', label: 'Add audio', icon: <AudioLines className="h-4 w-4" /> },
  { type: 'video-split', label: 'Split', icon: <Split className="h-4 w-4" /> },
  { type: 'note', label: 'Note', icon: <MessageSquareText className="h-4 w-4" /> },
  { type: 'group', label: 'Group', icon: <Plus className="h-4 w-4" /> },
];

const VOICEOVER_MODEL_LABELS: Record<VoiceoverGenerateNodeData['model'], string> = {
  'text-to-speech-turbo-2-5': 'Turbo 2.5',
  'text-to-speech-multilingual-v2': 'Multilingual V2',
  'text-to-dialogue-v3': 'Dialogue V3',
};

const SOUND_EFFECT_MODEL_LABELS: Record<SoundEffectsGenerateNodeData['model'], string> = {
  'sound-effect-v2': 'Sound Effect V2',
};

const HANDLE_COLORS: Record<string, string> = {
  text: '#f59e0b',
  prompt: '#f59e0b',
  image: '#38bdf8',
  'image-reference': '#38bdf8',
  'start-frame': '#38bdf8',
  'end-frame': '#fb7185',
  'reference-image': '#38bdf8',
  'element-image': '#ff7a59',
  video: '#22c55e',
  'reference-video': '#22c55e',
  audio: '#f2b95e',
  'reference-audio': '#f2b95e',
  'subject-image': '#c084fc',
  // A join's clip points take a video, so they wear its colour.
  'clip-1': '#22c55e',
  'clip-2': '#22c55e',
  'clip-3': '#22c55e',
  'clip-4': '#22c55e',
  // A split's second part is a clip too.
  'video-after': '#22c55e',
};

const HANDLE_SIZE = 12;
const HANDLE_OUTSET = 14;
const HANDLE_RING = '0 0 0 4px rgba(9, 9, 11, 0.92)';
const EDGE_DELETE_HIDE_DELAY_MS = 90;

export interface WorkflowNodeRuntimeData {
  assistantManaged?: boolean;
  assistantPreviewState?: WorkflowAssistantPreviewState | null;
  capabilityValidation?: WorkflowNodeCapabilityValidation;
  isRunControlDisabled?: boolean;
  isRunMenuOpen?: boolean;
  onCloseRunMenu?: () => void;
  onApprove?: () => void;
  onDeleteNode?: () => void;
  onOpenRunMenu?: () => void;
  onRunBranch?: () => void;
  onRunNode?: () => void;
  runBranchDisabled?: boolean;
  /** What Run from here costs, e.g. "40 credits". */
  runBranchPriceLabel?: string | null;
  runMessage?: string | null;
  runNodeDisabled?: boolean;
  /** What Run this step costs. */
  runNodePriceLabel?: string | null;
  /** Why a price is missing or only an estimate. */
  runPriceNote?: string | null;
  showPlayControl?: boolean;
  isApproving?: boolean;
  templatePathState?: 'active' | 'dimmed' | 'output' | 'issue';
}

interface WorkflowEdgeRuntimeData {
  onDeleteEdge?: (edgeId: string) => void;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

type RuntimeWorkflowNodeData<T extends WorkflowNodeData = WorkflowNodeData> = T & {
  __runtime?: WorkflowNodeRuntimeData;
};

const PreviewMediaContext = createContext<(preview: PreviewMediaState) => void>(() => undefined);

export function WorkflowCanvasPreviewProvider({
  children,
  onOpenPreview,
}: PropsWithChildren<{ onOpenPreview: (preview: PreviewMediaState) => void }>) {
  return (
    <PreviewMediaContext.Provider value={onOpenPreview}>
      {children}
    </PreviewMediaContext.Provider>
  );
}

function getEdgeStrokeColor(edge: Pick<WorkflowCanvasEdge, 'sourceHandle'>): string {
  return HANDLE_COLORS[edge.sourceHandle || ''] || '#d4d4d8';
}

export function decorateWorkflowEdge(
  edge: WorkflowCanvasEdge,
  runtimeData?: WorkflowEdgeRuntimeData
): WorkflowCanvasEdge {
  return {
    ...edge,
    type: edge.type ?? 'workflow',
    animated: edge.animated ?? true,
    interactionWidth: edge.interactionWidth ?? 32,
    data: {
      ...(edge.data || {}),
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
      ...(runtimeData || {}),
    },
    style: {
      stroke: getEdgeStrokeColor(edge),
      strokeWidth: 2,
      ...(edge.style || {}),
    },
  };
}

export function decorateWorkflowNode(
  node: WorkflowCanvasNode,
  runtimeData?: WorkflowNodeRuntimeData
): WorkflowCanvasNode {
  if (!runtimeData) {
    return node;
  }

  return {
    ...node,
    data: {
      ...(node.data as Record<string, unknown>),
      __runtime: runtimeData,
    } as unknown as WorkflowNodeData,
  };
}

function getWorkflowNodeRuntimeData<T extends WorkflowNodeData>(data: T): WorkflowNodeRuntimeData | undefined {
  return (data as RuntimeWorkflowNodeData<T>).__runtime;
}

function SourceHandle({
  id,
  top,
}: {
  id: string;
  top: number;
}) {
  return (
    <Handle
      type="source"
      position={Position.Right}
      id={id}
      style={{
        top,
        right: -HANDLE_OUTSET,
        width: HANDLE_SIZE,
        height: HANDLE_SIZE,
        background: HANDLE_COLORS[id] || '#fff',
        border: '2px solid #09090b',
        boxShadow: HANDLE_RING,
      }}
    />
  );
}

function TargetHandle({ id, top, hidden = false }: { id: string; top: number; hidden?: boolean }) {
  return (
    <Handle
      type="target"
      position={Position.Left}
      id={id}
      style={{
        top,
        left: -HANDLE_OUTSET,
        width: HANDLE_SIZE,
        height: HANDLE_SIZE,
        background: HANDLE_COLORS[id] || '#fff',
        border: '2px solid #09090b',
        boxShadow: HANDLE_RING,
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? 'none' : 'auto',
      }}
    />
  );
}

function InputHandleLabel({
  label,
  top,
  width = 16,
  offset = 76,
}: {
  label: string;
  top: number;
  width?: number;
  offset?: number;
}) {
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-y-1/2 text-right text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500"
      style={{ top, left: `-${offset}px`, width: `${width * 4}px` }}
    >
      {label}
    </div>
  );
}

/** An output point's name, beside the point on a card's right edge. */
function OutputHandleLabel({ label, top, width = 16, offset = 76 }: { label: string; top: number; width?: number; offset?: number }) {
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-y-1/2 text-left text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500"
      style={{ top, right: `-${offset}px`, width: `${width * 4}px` }}
    >
      {label}
    </div>
  );
}

function NodeShell({
  dragging = false,
  icon,
  title,
  subtitle,
  status,
  minHeight,
  preview,
  runtime,
  children,
}: {
  dragging?: boolean;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  status: string;
  minHeight?: number;
  preview?: ReactNode;
  runtime?: WorkflowNodeRuntimeData;
  children?: ReactNode;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const showActionRail = Boolean(
    runtime &&
    (runtime.showPlayControl || runtime.onDeleteNode) &&
    (isHovered || runtime.isRunMenuOpen)
  );
  const assistantPreviewState = runtime?.assistantPreviewState ?? null;
  const assistantManaged = Boolean(runtime?.assistantManaged);
  const assistantBadgeLabel = assistantPreviewState
    ? assistantPreviewState === 'added'
      ? 'Added'
      : assistantPreviewState === 'changed'
        ? 'Changed'
        : 'Removed'
    : assistantManaged
      ? 'AI'
      : null;
  const assistantBadgeClassName = assistantPreviewState === 'added'
    ? 'border border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
    : assistantPreviewState === 'changed'
      ? 'border border-sky-500/35 bg-sky-500/10 text-sky-200'
      : assistantPreviewState === 'removed'
        ? 'border border-rose-500/35 bg-rose-500/10 text-rose-200'
        : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200';
  const baseShellToneClassName = assistantPreviewState === 'added'
    ? 'border-emerald-400/45 bg-emerald-500/[0.05] ring-emerald-400/10'
    : assistantPreviewState === 'changed'
      ? 'border-sky-400/45 bg-sky-500/[0.05] ring-sky-400/10'
      : assistantPreviewState === 'removed'
        ? 'border-rose-400/45 bg-rose-500/[0.05] ring-rose-400/10 opacity-75'
        : assistantManaged
          ? 'border-white/15 ring-white/[0.04]'
          : 'border-white/10 ring-white/[0.03]';
  const shellToneClassName = runtime?.templatePathState === 'issue'
    ? 'border-rose-400/65 bg-rose-500/[0.06] ring-rose-400/20 shadow-[0_0_0_1px_rgba(251,113,133,0.12),0_18px_48px_rgba(0,0,0,0.42)]'
    : runtime?.templatePathState === 'output'
      ? 'border-emerald-300/70 bg-emerald-500/[0.08] ring-emerald-300/20 shadow-[0_0_36px_rgba(16,185,129,0.12),0_18px_48px_rgba(0,0,0,0.42)]'
      : runtime?.templatePathState === 'active'
        ? 'border-emerald-500/35 bg-emerald-500/[0.035] ring-emerald-400/10'
        : baseShellToneClassName;
  const pathVisibilityClassName = runtime?.templatePathState === 'dimmed'
    ? 'opacity-30 saturate-50'
    : '';
  // The run menu opens upward from its button. With a message and a price note under its two
  // choices it grew under the canvas's sticky header, where a press reaches the header instead
  // (CI's run of workflow-run-catalog-revision.spec.ts, 2026-10-13). Measured once drawn, and
  // again when its lines change: it opens below the button when the room above is short. The
  // side is written onto the element itself, which is the measurement's only reader.
  const runMenuRef = useRef<HTMLDivElement>(null);
  const runMenuOpen = Boolean(runtime?.isRunMenuOpen);
  const runMenuLines = [runtime?.runMessage, runtime?.runPriceNote, runtime?.runNodePriceLabel, runtime?.runBranchPriceLabel].join('\n');
  useLayoutEffect(() => {
    const menu = runMenuRef.current;
    const anchor = menu?.parentElement;
    if (!runMenuOpen || !menu || !anchor) return;
    const header = document.querySelector('[data-testid="workflow-canvas-header"]');
    const roomAbove = header ? header.getBoundingClientRect().bottom : 0;
    const below = anchor.getBoundingClientRect().top - menu.getBoundingClientRect().height < roomAbove;
    menu.dataset.placement = below ? 'below' : 'above';
    for (const [className, on] of [['top-full', below], ['translate-y-2', below], ['top-0', !below], ['-translate-y-full', !below]] as const) {
      menu.classList.toggle(className, on);
    }
  }, [runMenuOpen, runMenuLines]);

  return (
    <div
      className={`workflow-canvas-node-shell group relative min-w-[230px] max-w-[260px] overflow-visible rounded-2xl border bg-[#090909] p-3 ring-1 transition-[opacity,border-color,background-color] duration-200 ${shellToneClassName} ${pathVisibilityClassName} ${dragging ? 'shadow-[0_10px_30px_rgba(0,0,0,0.32)]' : 'shadow-[0_18px_48px_rgba(0,0,0,0.42)]'}`}
      style={{
        minHeight,
        backfaceVisibility: 'hidden',
        WebkitBackfaceVisibility: 'hidden',
        transform: 'translateZ(0)',
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {showActionRail && runtime && (
        <div className="nodrag nopan absolute left-1/2 top-0 z-20 flex -translate-x-1/2 -translate-y-[68%] items-center gap-2 rounded-2xl border border-white/12 bg-[#090909]/96 px-2 py-1 shadow-[0_12px_36px_rgba(0,0,0,0.42)] backdrop-blur">
          {runtime.showPlayControl && (
            <div className="relative flex items-center">
              <button
                type="button"
                aria-label="Run node"
                data-testid="workflow-node-action-play"
                disabled={runtime.isRunControlDisabled}
                className="nodrag nopan inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-[#090909]/95 text-zinc-100 transition hover:scale-105 hover:border-emerald-400/45 hover:bg-emerald-500/12 hover:text-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  runtime.onOpenRunMenu?.();
                }}
              >
                <Play className="h-4 w-4 fill-current" />
              </button>

              {runtime.isRunMenuOpen && (
                <div
                  ref={runMenuRef}
                  data-testid="workflow-node-run-menu"
                  data-placement="above"
                  className="nodrag nopan absolute left-1/2 top-0 w-60 -translate-x-1/2 -translate-y-full rounded-2xl border border-white/10 bg-[#090909]/95 p-2 shadow-[0_20px_48px_rgba(0,0,0,0.5)] backdrop-blur"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                >
                  <div className="space-y-1">
                    {runtime.onRunNode && (
                      <button
                        type="button"
                        aria-label={runtime.runNodePriceLabel ? `Run this step · ${runtime.runNodePriceLabel}` : 'Run this step'}
                        data-testid="workflow-node-run-node"
                        disabled={runtime.runNodeDisabled}
                        className="flex w-full items-center rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-sm text-zinc-100 transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          runtime.onRunNode?.();
                        }}
                      >
                        Run this step
                        {runtime.runNodePriceLabel ? (
                          <span className="text-zinc-400">{` · ${runtime.runNodePriceLabel}`}</span>
                        ) : null}
                      </button>
                    )}
                    {runtime.onRunBranch && (
                      <button
                        type="button"
                        aria-label={runtime.runBranchPriceLabel ? `Run from here · ${runtime.runBranchPriceLabel}` : 'Run from here'}
                        data-testid="workflow-node-run-branch"
                        disabled={runtime.runBranchDisabled}
                        className="flex w-full items-center rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-sm text-zinc-100 transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          runtime.onRunBranch?.();
                        }}
                      >
                        Run from here
                        {runtime.runBranchPriceLabel ? (
                          <span className="text-zinc-400">{` · ${runtime.runBranchPriceLabel}`}</span>
                        ) : null}
                      </button>
                    )}
                  </div>
                  {runtime.runMessage && (
                    <div className="mt-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-[11px] leading-relaxed text-zinc-400">
                      {runtime.runMessage}
                    </div>
                  )}
                  {runtime.runPriceNote && (
                    <div className="mt-2 px-1 text-[11px] leading-relaxed text-zinc-500">
                      {runtime.runPriceNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {runtime.onDeleteNode && (
            <button
              type="button"
              aria-label="Delete node"
              data-testid="workflow-node-action-delete"
              className="nodrag nopan inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-[#090909]/95 text-zinc-100 transition hover:scale-105 hover:border-rose-400/45 hover:bg-rose-500/12 hover:text-rose-100"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                runtime.onDeleteNode?.();
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-white">
          <span className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-200">{icon}</span>
          <div>
            <div className="text-sm font-semibold">{title}</div>
            <div className="text-[11px] text-zinc-500">{subtitle}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {assistantBadgeLabel ? (
            <span className={`rounded-full px-2 py-1 text-[10px] font-medium uppercase tracking-[0.16em] ${assistantBadgeClassName}`}>
              {assistantBadgeLabel}
            </span>
          ) : null}
          <span className={`rounded-full px-2 py-1 text-[10px] font-medium uppercase tracking-[0.16em] ${
            status === 'succeeded'
              ? 'bg-emerald-500/10 text-emerald-300'
              : status === 'queued'
                ? 'bg-sky-500/10 text-sky-300'
              : status === 'processing'
                  ? 'bg-amber-500/10 text-amber-300'
                  : status === 'awaiting_approval'
                    ? 'bg-violet-500/10 text-violet-200'
                  : status === 'failed' || status === 'blocked'
                    ? 'bg-rose-500/10 text-rose-300'
                    : 'bg-white/5 text-zinc-400'
          }`}>
            {status === 'awaiting_approval' ? 'review' : status}
          </span>
        </div>
      </div>
      {preview}
      {children}
    </div>
  );
}

function PreviewMediaLink({
  href,
  label,
  kind,
  generationId,
  disabled = false,
  children,
}: {
  href: string;
  label: string;
  kind: PreviewMediaKind;
  generationId?: string | null;
  disabled?: boolean;
  children: ReactNode;
}) {
  const openPreview = useContext(PreviewMediaContext);
  const sharedClassName = 'group relative mt-3 block w-full overflow-hidden rounded-xl bg-transparent text-left nodrag nopan';

  if (disabled) {
    return <div className={sharedClassName}>{children}</div>;
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        openPreview({ kind, url: href, title: label, generationId });
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={sharedClassName}
      title={label}
      aria-label={label}
      onKeyDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {children}
      <span className="pointer-events-none absolute inset-x-2 bottom-2 rounded-full bg-black/70 px-2 py-1 text-center text-[10px] font-medium uppercase tracking-[0.16em] text-white opacity-0 transition group-hover:opacity-100">
        Open preview
      </span>
    </button>
  );
}

function AudioPreview({ url, dragging }: { url: string; dragging?: boolean }) {
  if (dragging) {
    return (
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs uppercase tracking-[0.18em] text-zinc-400">
        Audio ready
      </div>
    );
  }

  return <RecoverableMediaAudio src={url} className="nodrag nopan mt-3 w-full rounded-xl border border-white/10" />;
}

/**
 * Catalog-published models may have no bundled registry entry when a node
 * renders: their descriptor loads after the first paint, and a retired one
 * never does. Every registry read on the canvas therefore tolerates a missing
 * model and falls back to the id, instead of throwing inside React Flow.
 */
export function getWorkflowModelDisplayName(
  registry: Record<string, { displayName: string }>,
  modelId: string,
): string {
  return registry[modelId]?.displayName ?? modelId;
}

export function getImageGenerateNodeSummary(data: ImageGenerateNodeData): string[] {
  const model = IMAGE_MODELS[data.model] as (typeof IMAGE_MODELS)[keyof typeof IMAGE_MODELS] | undefined;
  const details = (data.model === 'grok-imagine-image'
    ? ['Multi-output']
    : model?.supportsOutputFormat
    ? [data.resolution, data.outputFormat?.toUpperCase()]
    : [data.resolution]).filter((detail): detail is string => Boolean(detail));
  const handledReferenceCount = data.referenceBindings.filter((binding) => Boolean(binding.handle)).length;

  if (model?.supportsGoogleSearch && data.googleSearch) {
    details.push('Google Search');
  }

  const summary = [data.aspectRatio ? `Aspect ${data.aspectRatio}` : 'Catalog settings', details.join(' • ')].filter(Boolean);
  if (data.referenceBindings.length > 0) {
    summary.push(`Refs ${data.referenceBindings.length}`);
    if (handledReferenceCount > 0) {
      summary.push(`Handled ${handledReferenceCount}`);
    }
  } else if (data.elements.length > 0) {
    summary.push(`Legacy ${data.elements.length}`);
  }

  return summary;
}

export function getImageGenerateNodeSummaryWithCapabilities(
  data: ImageGenerateNodeData,
  capabilityValidation?: WorkflowNodeCapabilityValidation
): string[] {
  const summary = getImageGenerateNodeSummary(data);

  if (capabilityValidation?.referenceImageLimit !== null && capabilityValidation?.referenceImageLimit !== undefined) {
    summary.push(`Refs ${capabilityValidation.referenceImageCount}/${capabilityValidation.referenceImageLimit}`);
    if (capabilityValidation.connectedElementCount > 0) {
      summary.push(`Handled ${capabilityValidation.connectedElementCount}`);
    } else if (capabilityValidation.legacyElementCount > 0) {
      summary.push(`Legacy ${capabilityValidation.legacyElementCount}`);
    }
    if (capabilityValidation.namedElementCount > 0) {
      summary.push(`Budget ${capabilityValidation.totalReferenceImageCount}/${capabilityValidation.referenceImageLimit}`);
    }
  }

  return summary;
}

/**
 * `usesReferences` names the step's mode when nothing else on the card does: a step on a model
 * with no frames (Gemini Omni Video) always runs on references; any other step does once it is
 * given a picture, clip or track (`getVideoGenerateNodeSummaryWithCapabilities` says so).
 */
export function getVideoGenerateNodeSummary(
  data: VideoGenerateNodeData,
  usesReferences = !getWorkflowVideoStepInputSides(data).frames,
): string[] {
  const model = VIDEO_MODELS[data.model] as (typeof VIDEO_MODELS)[keyof typeof VIDEO_MODELS] | undefined;
  const details: string[] = [];
  const activeMode = model?.modeOptions.find((option) => option.value === data.mode);
  const handledReferenceCount = data.referenceBindings.filter((binding) => Boolean(binding.handle)).length;

  if (activeMode) {
    details.push(activeMode.label);
  }

  if (model && model.resolutions.length > 0 && data.resolution) {
    details.push(data.resolution);
  }

  if (model?.supportsSound) {
    details.push(data.sound ? 'Native audio on' : 'Silent');
  }

  if (model?.supportsFixedLens && data.fixedLens) {
    details.push('Fixed lens');
  }

  const durationLabel = data.duration === undefined
    ? null
    : model?.durations.length === 1 ? `${data.duration}s fixed` : `${data.duration}s`;
  const summary = [[data.aspectRatio, durationLabel].filter(Boolean).join(' • ') || 'Catalog settings', details.join(' • ')].filter(Boolean);

  if (data.isMultiShot) {
    summary.push(`${data.multiPrompts.length} shots`);
  } else if (data.referenceBindings.length > 0) {
    summary.push(`Refs ${data.referenceBindings.length}`);
    if (handledReferenceCount > 0) {
      summary.push(`Handled ${handledReferenceCount}`);
    }
  } else if (data.elements.length > 0) {
    summary.push(`Legacy ${data.elements.length}`);
  } else {
    summary.push(usesReferences ? 'References mode' : 'Frames mode');
  }

  return summary;
}

export function getVideoGenerateNodeSummaryWithCapabilities(
  data: VideoGenerateNodeData,
  capabilityValidation?: WorkflowNodeCapabilityValidation
): string[] {
  const usesReferences = capabilityValidation?.activeReferenceMode === 'references'
    || !getWorkflowVideoStepInputSides(data).frames;
  const summary = getVideoGenerateNodeSummary(data, usesReferences);
  // Kling O3's named subjects stand in for frames and references, in single-shot and across shots.
  if (capabilityValidation?.activeReferenceMode === 'subjects') {
    const modeLine = summary.findIndex((line) => line === 'Frames mode' || line === 'References mode');
    if (modeLine >= 0) summary[modeLine] = 'Subjects mode';
    const subjects = capabilityValidation.subjectCount ?? 0;
    const pictures = capabilityValidation.subjectPictureCount ?? 0;
    summary.push(`Subjects ${subjects} • ${pictures} ${pictures === 1 ? 'picture' : 'pictures'}`);
    return summary;
  }
  // The card keys its lines by their text, and the step's own data can already name a count.
  const pushOnce = (line: string) => {
    if (!summary.includes(line)) summary.push(line);
  };

  if (capabilityValidation) {
    // Kling 3.0's clips are named video elements, which ride beside its frames on a frames run.
    const klingClips = data.model === 'kling-3.0-video' && capabilityValidation.referenceVideoCount > 0
      ? ` • Video refs ${capabilityValidation.referenceVideoCount}/${capabilityValidation.referenceVideoLimit ?? 0}`
      : '';
    if (capabilityValidation.isMultiShot) {
      summary.push(`Frames: start${capabilityValidation.endFrameCount > 0 ? '/end' : ''}${klingClips}`);
    } else if (usesReferences) {
      // Each kind the step takes or was given, counted against its limit, as the motion step does
      // and the inspector's limits read them: a clip left from a model that took one counts
      // against 0 on a model that takes none, never against itself.
      const {
        referenceImageCount: images,
        referenceImageLimit: imageLimit,
        referenceVideoCount: videos,
        referenceVideoLimit: videoLimit,
        referenceAudioCount: audios,
      } = capabilityValidation;
      const counts: string[] = [];
      if ((imageLimit ?? 0) > 0 || images > 0) counts.push(`Image refs ${images}/${imageLimit ?? 0}`);
      if ((videoLimit ?? 0) > 0 || videos > 0) counts.push(`Video refs ${videos}/${videoLimit ?? 0}`);
      if (audios > 0) counts.push(`Audio refs ${audios}`);
      if (counts.length > 0) pushOnce(counts.join(' • '));
      if (capabilityValidation.connectedElementCount > 0) {
        pushOnce(`Handled ${capabilityValidation.connectedElementCount}`);
      } else if (capabilityValidation.legacyElementCount > 0) {
        pushOnce(`Legacy ${capabilityValidation.legacyElementCount}`);
      }
    } else {
      const frameLabel = capabilityValidation.endFrameCount > 0 ? 'start/end' : capabilityValidation.startFrameCount > 0 ? 'start' : 'none';
      summary.push(`Frames: ${frameLabel}${klingClips}`);
    }
  }

  return summary;
}

export function getMotionGenerateNodeSummary(
  data: MotionGenerateNodeData,
  capabilityValidation?: WorkflowNodeCapabilityValidation
): string[] {
  const summary = [`${data.mode} • ${data.characterOrientation}`];

  if (
    capabilityValidation &&
    capabilityValidation.referenceImageLimit !== null &&
    capabilityValidation.referenceVideoLimit !== null
  ) {
    summary.push(
      `Image refs ${capabilityValidation.referenceImageCount}/${capabilityValidation.referenceImageLimit} • Video refs ${capabilityValidation.referenceVideoCount}/${capabilityValidation.referenceVideoLimit}`
    );
  }

  if (capabilityValidation?.referenceVideoDurationLimitSeconds) {
    summary.push(`${capabilityValidation.referenceVideoDurationLimitSeconds}s ref max`);
  }

  return summary;
}

const TextInputNode = memo(function TextInputNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<TextInputNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  return (
    <NodeShell dragging={dragging} icon={<FileText className="h-4 w-4" />} title={typed.title} subtitle={typed.subtitle} status={typed.runState.status} runtime={runtime}>
      <TargetHandle id="prompt" top={36} />
      <SourceHandle id="text" top={78} />
      <div className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-zinc-200">
        {typed.text}
      </div>
    </NodeShell>
  );
});

const NoteNode = memo(function NoteNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<NoteNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  return (
    <NodeShell dragging={dragging} icon={<MessageSquareText className="h-4 w-4" />} title={typed.title} subtitle={typed.subtitle} status={typed.runState.status} runtime={runtime}>
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-relaxed text-zinc-300">
        {typed.text}
      </div>
    </NodeShell>
  );
});

const ImageInputNode = memo(function ImageInputNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<ImageInputNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.storagePath
    ? getDisplayMediaUrl(typed.storagePath)
    : typed.imageUrl
      ? getDisplayMediaUrl(typed.imageUrl)
      : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<ImageIcon className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 108}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open image input preview" kind="image" disabled={dragging}>
          <Image
            unoptimized
            src={previewUrl}
            alt=""
            width={640}
            height={224}
            className={`h-28 w-full rounded-xl border border-white/10 object-cover ${dragging ? '' : 'transition group-hover:scale-[1.02]'}`}
          />
        </PreviewMediaLink>
      ) : undefined}
    >
      <SourceHandle id="image" top={92} />
      <div className={`mt-3 inline-flex rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] ${
        typed.templateInput.mode === 'consumer'
          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
          : 'border-white/10 bg-white/[0.04] text-zinc-400'
      }`}>
        {typed.templateInput.mode === 'consumer' ? 'Consumer upload' : 'Fixed asset'}
      </div>
      {!typed.imageUrl && (
        <div className="mt-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-center text-xs text-zinc-500">
          Upload an image or connect one here.
        </div>
      )}
    </NodeShell>
  );
});

const VideoInputNode = memo(function VideoInputNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoInputNodeData>;
  const generationId = useWorkflowOutputGenerationId(null, typed.storagePath || typed.videoUrl);
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.storagePath
    ? getDisplayMediaUrl(typed.storagePath)
    : typed.videoUrl
      ? getDisplayMediaUrl(typed.videoUrl)
      : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Video className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 108}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open video input preview" kind="video" generationId={generationId} disabled={dragging}>
          <WorkflowOutputThumbnail generationId={generationId} />
        </PreviewMediaLink>
      ) : undefined}
    >
      <SourceHandle id="video" top={92} />
      <div className={`mt-3 inline-flex rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] ${
        typed.templateInput.mode === 'consumer'
          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
          : 'border-white/10 bg-white/[0.04] text-zinc-400'
      }`}>
        {typed.templateInput.mode === 'consumer' ? 'Consumer upload' : 'Fixed asset'}
      </div>
      {!typed.videoUrl && (
        <div className="mt-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-center text-xs text-zinc-500">
          Upload a reference video or connect one here.
        </div>
      )}
    </NodeShell>
  );
});

const AudioInputNode = memo(function AudioInputNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<AudioInputNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.storagePath
    ? getDisplayMediaUrl(typed.storagePath)
    : typed.audioUrl
      ? getDisplayMediaUrl(typed.audioUrl)
      : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Volume2 className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 108}
      preview={previewUrl ? <AudioPreview url={previewUrl} dragging={dragging} /> : undefined}
    >
      <SourceHandle id="audio" top={92} />
      {!typed.audioUrl && (
        <div className="mt-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-center text-xs text-zinc-500">
          Upload a track or connect future audio outputs here.
        </div>
      )}
    </NodeShell>
  );
});

const ImageGenerateNode = memo(function ImageGenerateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<ImageGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;
  const summaryLines = getImageGenerateNodeSummaryWithCapabilities(typed, runtime?.capabilityValidation);

  return (
    <NodeShell
      dragging={dragging}
      icon={<ImageIcon className="h-4 w-4" />}
      title={typed.title}
      subtitle={getWorkflowModelDisplayName(IMAGE_MODELS, typed.model)}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 132}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open generated image" kind="image" disabled={dragging}>
          <Image
            unoptimized
            src={previewUrl}
            alt=""
            width={640}
            height={224}
            className={`h-28 w-full rounded-xl border border-white/10 object-cover ${dragging ? '' : 'transition group-hover:scale-[1.02]'}`}
          />
        </PreviewMediaLink>
      ) : undefined}
    >
      <InputHandleLabel label="PROMPT" top={38} />
      <InputHandleLabel label="REF" top={98} />
      <TargetHandle id="prompt" top={38} />
      <TargetHandle id="image-reference" top={98} />
      <TargetHandle id="reference-image" top={98} hidden />
      <TargetHandle id="element-image" top={98} hidden />
      <SourceHandle id="image" top={60} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        {summaryLines.map((line) => (
          <div key={`${typed.model}-${line}`}>{line}</div>
        ))}
      </div>
    </NodeShell>
  );
});

export interface VideoGenerateTargetHandle {
  id: string;
  top: number;
  /** Drawn points carry a label; hidden ones only keep an older edge drawn. */
  label: string | null;
  hidden: boolean;
}

const VIDEO_GENERATE_HANDLE_ROW = 34;

/**
 * The connection points a video step draws on its left edge.
 *
 * A point is drawn only where the connection rules (`validateWorkflowConnectionForGraph`)
 * accept its kind on that step, read from the same limits, so no drawn point refuses its
 * own kind. Start and End are drawn as the video creator offers them
 * (`getWorkflowVideoStepInputSides`): Start for every model but Gemini Omni Video, End only
 * where the model takes one and never in multi-shot; image, video and audio references for
 * a model that takes them, and images only in single-shot, as a canvas run refuses them in
 * multi-shot. Until 2026-11-30 the step drew Prompt, Start and End for every model, so a
 * Seedance 2 step could take nothing but its prompt; then, until the frames followed the
 * creator's rule, no frames at all for the Seedance 2 family and an End on seven models
 * whose start refuses one.
 *
 * A kind the step does not take keeps a hidden point on a row below the drawn ones, so an
 * edge left from an earlier model still draws, apart from the points in use, and can be
 * deleted. Hidden points come after the drawn ones: where two sit together, the canvas
 * joins a drop to the first one it measured.
 */
export function getVideoGenerateTargetHandles(
  data: Pick<VideoGenerateNodeData, 'model' | 'mode' | 'isMultiShot'>,
): VideoGenerateTargetHandle[] {
  const { frames } = getWorkflowVideoStepInputSides(data);
  const takesStartFrame = Boolean(frames?.start);
  const takesEndFrame = Boolean(frames?.end);
  const takesImages = !data.isMultiShot && getVideoElementSupport(data.model, {
    mode: data.mode,
    isMultiShot: data.isMultiShot,
  }).enabled;
  const { videos, audios } = getVideoReferenceSupport(data.model);
  // Kling O3's named subjects, in single-shot and across a multi-shot run's shots.
  const takesSubjects = data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL;

  const drawn: Array<{ id: string; label: string }> = [{ id: 'prompt', label: 'PROMPT' }];
  if (takesStartFrame) drawn.push({ id: 'start-frame', label: 'START' });
  if (takesEndFrame) drawn.push({ id: 'end-frame', label: 'END' });
  if (takesImages) drawn.push({ id: 'image-reference', label: 'IMAGES' });
  if (videos > 0) drawn.push({ id: 'reference-video', label: 'VIDEOS' });
  if (audios > 0) drawn.push({ id: 'reference-audio', label: 'AUDIO' });
  if (takesSubjects) drawn.push({ id: 'subject-image', label: 'SUBJECTS' });

  const handles: VideoGenerateTargetHandle[] = drawn.map((handle, index) => ({
    ...handle,
    top: VIDEO_GENERATE_HANDLE_ROW * (index + 1),
    hidden: false,
  }));
  const leftoverTop = VIDEO_GENERATE_HANDLE_ROW * (drawn.length + 1);
  const topOf = (id: string) => handles.find((handle) => handle.id === id)?.top;
  const hidden = (id: string, top: number) => handles.push({ id, top, label: null, hidden: true });

  if (!takesStartFrame) hidden('start-frame', leftoverTop);
  if (!takesEndFrame) hidden('end-frame', leftoverTop);
  // `reference-image` is an image reference to Seedance 2 and the start frame to every other
  // model (getNormalizedIncomingTargetHandle); `element-image` is an image reference to all.
  hidden(
    'reference-image',
    (isSeedance2VideoModel(data.model) ? topOf('image-reference') : topOf('start-frame')) ?? leftoverTop,
  );
  hidden('element-image', topOf('image-reference') ?? leftoverTop);
  if (!takesImages) hidden('image-reference', leftoverTop);
  if (videos === 0) hidden('reference-video', leftoverTop);
  if (audios === 0) hidden('reference-audio', leftoverTop);
  if (!takesSubjects) hidden('subject-image', leftoverTop);

  return handles;
}

const VideoGenerateNode = memo(function VideoGenerateNode({ id, data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;
  const summaryLines = getVideoGenerateNodeSummaryWithCapabilities(typed, runtime?.capabilityValidation);
  // Read as the connection rules read the step: normalized, so a saved step without a mode
  // gets the same default the rules apply.
  const targetHandles = getVideoGenerateTargetHandles(
    normalizeNodeData('video-generate', typed as Partial<WorkflowNodeData>) as VideoGenerateNodeData,
  );
  // Tall enough that the lowest drawn point stays on the card.
  const handleFloor = Math.max(...targetHandles.filter((handle) => !handle.hidden).map((handle) => handle.top)) + 32;
  const handleLayout = targetHandles.map((handle) => `${handle.id}@${handle.top}${handle.hidden ? '-' : '+'}`).join(' ');
  const updateNodeInternals = useUpdateNodeInternals();
  const measuredLayout = useRef(handleLayout);
  // React Flow measures a node's points when the card mounts or resizes. A model switch can
  // move them without resizing the card, and a new edge would then draw to the old spot.
  // Not on mount: the canvas's first measurement is its own, and its first fit waits on it.
  useEffect(() => {
    if (measuredLayout.current === handleLayout) return;
    measuredLayout.current = handleLayout;
    updateNodeInternals(id);
  }, [handleLayout, id, updateNodeInternals]);

  return (
    <NodeShell
      dragging={dragging}
      icon={<Clapperboard className="h-4 w-4" />}
      title={typed.title}
      subtitle={getWorkflowModelDisplayName(VIDEO_MODELS, typed.model)}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? handleFloor : Math.max(156, handleFloor)}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open generated video" kind="video" generationId={typed.runState.generationId} disabled={dragging}>
          <WorkflowOutputThumbnail generationId={typed.runState.generationId} />
        </PreviewMediaLink>
      ) : undefined}
    >
      {targetHandles.map((handle) => (handle.label ? (
        <InputHandleLabel key={`label-${handle.id}`} label={handle.label} top={handle.top} />
      ) : null))}
      {targetHandles.map((handle) => (
        <TargetHandle key={handle.id} id={handle.id} top={handle.top} hidden={handle.hidden} />
      ))}
      <SourceHandle id="video" top={72} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        {summaryLines.map((line) => (
          <div key={`${typed.model}-${line}`}>{line}</div>
        ))}
      </div>
    </NodeShell>
  );
});

const MotionGenerateNode = memo(function MotionGenerateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<MotionGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;
  const summaryLines = getMotionGenerateNodeSummary(typed, runtime?.capabilityValidation);

  return (
    <NodeShell
      dragging={dragging}
      icon={<Wand2 className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.model}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 160}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open motion output" kind="video" generationId={typed.runState.generationId} disabled={dragging}>
          <WorkflowOutputThumbnail generationId={typed.runState.generationId} />
        </PreviewMediaLink>
      ) : undefined}
    >
      <InputHandleLabel label="IMAGE" top={34} width={18} offset={84} />
      <InputHandleLabel label="VIDEO" top={72} width={18} offset={84} />
      <InputHandleLabel label="PROMPT" top={110} width={18} offset={84} />
      <TargetHandle id="reference-image" top={34} />
      <TargetHandle id="reference-video" top={72} />
      <TargetHandle id="prompt" top={110} />
      <SourceHandle id="video" top={146} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        {summaryLines.map((line) => (
          <div key={`${typed.model}-${line}`}>{line}</div>
        ))}
      </div>
    </NodeShell>
  );
});

const VoiceoverGenerateNode = memo(function VoiceoverGenerateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VoiceoverGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const isDialogueModel = typed.model === 'text-to-dialogue-v3';
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Mic className="h-4 w-4" />}
      title={typed.title}
      subtitle={VOICEOVER_MODEL_LABELS[typed.model] || typed.model}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 100}
      preview={previewUrl ? <AudioPreview url={previewUrl} dragging={dragging} /> : undefined}
    >
      <TargetHandle id="prompt" top={38} />
      <SourceHandle id="audio" top={86} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        <div>{isDialogueModel ? `${typed.dialogueTurns.length} dialogue turn${typed.dialogueTurns.length === 1 ? '' : 's'}` : typed.voice}</div>
        <div>Language {typed.languageCode}</div>
      </div>
    </NodeShell>
  );
});

const MusicGenerateNode = memo(function MusicGenerateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<MusicGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Music className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.model}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 100}
      preview={previewUrl ? <AudioPreview url={previewUrl} dragging={dragging} /> : undefined}
    >
      <TargetHandle id="prompt" top={38} />
      <SourceHandle id="audio" top={86} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        <div>{typed.duration}s</div>
        <div>{typed.mood}</div>
      </div>
    </NodeShell>
  );
});

const SoundEffectsGenerateNode = memo(function SoundEffectsGenerateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<SoundEffectsGenerateNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Volume2 className="h-4 w-4" />}
      title={typed.title}
      subtitle={SOUND_EFFECT_MODEL_LABELS[typed.model] || typed.model}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 100}
      preview={previewUrl ? <AudioPreview url={previewUrl} dragging={dragging} /> : undefined}
    >
      <TargetHandle id="prompt" top={38} />
      <SourceHandle id="audio" top={86} />
      <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
        <div>{typed.duration}s • {typed.outputFormat.toUpperCase()}</div>
        <div>{typed.loop ? 'Loop enabled' : 'One-shot'} • Influence {typed.promptInfluence}</div>
      </div>
    </NodeShell>
  );
});

function formatUtilitySeconds(seconds: number): string {
  return `${Math.round(seconds * 10) / 10} s`;
}

/** What a frame step takes, in a line: "Last frame", "First frame", "Frame at 2.5 s". */
export function getVideoFrameNodeSummary(data: Pick<VideoFrameNodeData, 'position' | 'atSeconds'>): string {
  if (data.position === 'first') return 'First frame';
  if (data.position === 'at') return `Frame at ${formatUtilitySeconds(data.atSeconds)}`;
  return 'Last frame';
}

/** What a trim keeps, in a line: "1 s → 4 s (3 s)", "From 1.5 s to the end", "The whole clip". */
export function getVideoTrimNodeSummary(data: Pick<VideoTrimNodeData, 'startSeconds' | 'endSeconds'>): string {
  if (data.endSeconds === null) {
    return data.startSeconds > 0 ? `From ${formatUtilitySeconds(data.startSeconds)} to the end` : 'The whole clip';
  }
  const length = Math.max(0, data.endSeconds - data.startSeconds);
  return `${formatUtilitySeconds(data.startSeconds)} → ${formatUtilitySeconds(data.endSeconds)} (${formatUtilitySeconds(length)})`;
}

/** How a join takes a clip of another shape than its first, in a line. */
export function getVideoJoinNodeSummary(data: Pick<VideoJoinNodeData, 'fit'>): string {
  return data.fit === 'fill' ? 'Other shapes cropped to fill' : 'Other shapes fitted with bars';
}

/** What Add audio does with its track, in a line: "Replaces the clip’s sound • plays once • 100%". */
export function getVideoAudioNodeSummary(data: Pick<VideoAudioNodeData, 'mode' | 'loop' | 'trackVolume'>): string {
  const how = data.mode === 'mix' ? 'Over the clip’s sound' : 'Replaces the clip’s sound';
  return `${how} • ${data.loop ? 'loops' : 'plays once'} • ${Math.round(data.trackVolume * 100)}%`;
}

/** Where a split cuts, in a line: "At the scene change", "At the scene change, or 2.5 s", "At 2.5 s". */
export function getVideoSplitNodeSummary(data: Pick<VideoSplitNodeData, 'cutAt' | 'atSeconds'>): string {
  if (data.cutAt === 'time') {
    return data.atSeconds === null ? 'At a time you set' : `At ${formatUtilitySeconds(data.atSeconds)}`;
  }
  return data.atSeconds === null ? 'At the scene change' : `At the scene change, or ${formatUtilitySeconds(data.atSeconds)}`;
}

/** A utility step's settings and caps in two lines, and the first thing stopping it from running. */
function UtilityStepFacts({ summary, caps, runtime }: { summary: string; caps: string; runtime?: WorkflowNodeRuntimeData }) {
  const issue = runtime?.capabilityValidation?.issues[0]?.message;
  return (
    <div className="mt-3 grid gap-2 text-[11px] text-zinc-400">
      <div>{summary}</div>
      <div>{caps}</div>
      {issue ? <div className="text-rose-300">{issue}</div> : null}
    </div>
  );
}

/** A utility step's clip on its card: its first frame behind an Open video button. */
function UtilityVideoPreview({ previewUrl, label, dragging }: { previewUrl: string; label: string; dragging?: boolean }) {
  return (
    <PreviewMediaLink href={previewUrl} label={label} kind="video" disabled={dragging}>
      <span className="relative flex h-28 w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40 text-zinc-200">
        {dragging ? null : (
          <video src={previewUrl} preload="metadata" muted playsInline className="absolute inset-0 h-full w-full object-cover" />
        )}
        <span className="relative inline-flex items-center gap-2 rounded-full bg-black/70 px-3 py-2 text-xs font-medium">
          <Play aria-hidden="true" className="h-4 w-4" /> Open video
        </span>
      </span>
    </PreviewMediaLink>
  );
}

const UTILITY_CLIP_CAPS = `Free • clips up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s`;

/**
 * A utility step's output, offered for download (owner, 2026-12-01: it stays on the canvas with
 * a download until step 8 puts it in Creations). The file is in the account's own folder, and
 * the media route hands it over as an attachment.
 */
function UtilityOutputDownload({ outputUrl, filename, label, text = 'Download' }: { outputUrl: string; filename: string; label: string; text?: string }) {
  const location = getStoredMediaLocation(outputUrl);
  if (!location) return null;
  return (
    <a
      href={buildMediaProxyUrl(location.bucket, location.filePath, { download: true, filename })}
      download={filename}
      aria-label={label}
      className="nodrag nopan mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Download aria-hidden="true" className="h-3.5 w-3.5" />
      {text}
    </a>
  );
}

const VideoFrameNode = memo(function VideoFrameNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoFrameNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const outputUrl = typed.runState.outputUrl;
  const previewUrl = outputUrl ? getDisplayMediaUrl(outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<ImageDown className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 120}
      preview={previewUrl ? (
        <PreviewMediaLink href={previewUrl} label="Open frame" kind="image" disabled={dragging}>
          <Image
            unoptimized
            src={previewUrl}
            alt=""
            width={640}
            height={224}
            className={`h-28 w-full rounded-xl border border-white/10 object-cover ${dragging ? '' : 'transition group-hover:scale-[1.02]'}`}
          />
        </PreviewMediaLink>
      ) : undefined}
    >
      <InputHandleLabel label="CLIP" top={38} />
      <TargetHandle id="video" top={38} />
      <SourceHandle id="image" top={86} />
      <UtilityStepFacts summary={getVideoFrameNodeSummary(typed)} caps={UTILITY_CLIP_CAPS} runtime={runtime} />
      {outputUrl && !dragging ? <UtilityOutputDownload outputUrl={outputUrl} filename="frame.jpg" label="Download the frame" /> : null}
    </NodeShell>
  );
});

const VideoTrimNode = memo(function VideoTrimNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoTrimNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const outputUrl = typed.runState.outputUrl;
  const previewUrl = outputUrl ? getDisplayMediaUrl(outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Scissors className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 120}
      preview={previewUrl ? <UtilityVideoPreview previewUrl={previewUrl} label="Open trimmed clip" dragging={dragging} /> : undefined}
    >
      <InputHandleLabel label="CLIP" top={38} />
      <TargetHandle id="video" top={38} />
      <SourceHandle id="video" top={86} />
      <UtilityStepFacts summary={getVideoTrimNodeSummary(typed)} caps={UTILITY_CLIP_CAPS} runtime={runtime} />
      {outputUrl && !dragging ? <UtilityOutputDownload outputUrl={outputUrl} filename="trim.mp4" label="Download the trimmed clip" /> : null}
    </NodeShell>
  );
});

/** Where a join's CLIP points sit: one under another, 38 px apart, as the motion step's do. */
const JOIN_HANDLE_TOPS = WORKFLOW_JOIN_CLIP_HANDLES.map((_, index) => 34 + index * 38);
const JOIN_HANDLE_FLOOR = JOIN_HANDLE_TOPS[JOIN_HANDLE_TOPS.length - 1]! + 32;

const VideoJoinNode = memo(function VideoJoinNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoJoinNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const outputUrl = typed.runState.outputUrl;
  const previewUrl = outputUrl ? getDisplayMediaUrl(outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Combine className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={JOIN_HANDLE_FLOOR}
      preview={previewUrl ? <UtilityVideoPreview previewUrl={previewUrl} label="Open joined clip" dragging={dragging} /> : undefined}
    >
      {/* Clear of the point and its ring, which would cover the number a label of this kind ends on. */}
      {WORKFLOW_JOIN_CLIP_HANDLES.map((handle, index) => (
        <InputHandleLabel key={`label-${handle}`} label={`CLIP ${index + 1}`} top={JOIN_HANDLE_TOPS[index]!} width={18} offset={98} />
      ))}
      {WORKFLOW_JOIN_CLIP_HANDLES.map((handle, index) => (
        <TargetHandle key={handle} id={handle} top={JOIN_HANDLE_TOPS[index]!} />
      ))}
      <SourceHandle id="video" top={JOIN_HANDLE_TOPS[1]!} />
      <UtilityStepFacts
        summary={getVideoJoinNodeSummary(typed)}
        caps={`Free • ${WORKFLOW_JOIN_MIN_CLIPS} to ${WORKFLOW_JOIN_MAX_CLIPS} clips, each up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s`}
        runtime={runtime}
      />
      {outputUrl && !dragging ? <UtilityOutputDownload outputUrl={outputUrl} filename="joined.mp4" label="Download the joined clip" /> : null}
    </NodeShell>
  );
});

const VideoAudioNode = memo(function VideoAudioNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoAudioNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const outputUrl = typed.runState.outputUrl;
  const previewUrl = outputUrl ? getDisplayMediaUrl(outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<AudioLines className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={previewUrl ? undefined : 120}
      preview={previewUrl ? <UtilityVideoPreview previewUrl={previewUrl} label="Open clip with its new sound" dragging={dragging} /> : undefined}
    >
      <InputHandleLabel label="CLIP" top={38} />
      <InputHandleLabel label="AUDIO" top={86} width={18} offset={84} />
      <TargetHandle id="video" top={38} />
      <TargetHandle id="audio" top={86} />
      <SourceHandle id="video" top={62} />
      <UtilityStepFacts summary={getVideoAudioNodeSummary(typed)} caps={UTILITY_CLIP_CAPS} runtime={runtime} />
      {outputUrl && !dragging ? <UtilityOutputDownload outputUrl={outputUrl} filename="with-audio.mp4" label="Download the clip with its new sound" /> : null}
    </NodeShell>
  );
});

const ApprovalGateNode = memo(function ApprovalGateNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<ApprovalGateNodeData>;
  const generationId = useWorkflowOutputGenerationId(typed.runState.generationId, typed.runState.outputUrl);
  const runtime = getWorkflowNodeRuntimeData(typed);
  const isImage = typed.mediaKind === 'image';
  const previewUrl = typed.runState.outputUrl ? getDisplayMediaUrl(typed.runState.outputUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<ShieldCheck className="h-4 w-4" />}
      title={typed.title}
      subtitle={isImage ? 'Image review checkpoint' : 'Video review checkpoint'}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={132}
      preview={previewUrl ? (
        <PreviewMediaLink
          href={previewUrl}
          label={`Review ${typed.mediaKind} approval output`}
          kind={typed.mediaKind}
          generationId={generationId}
          disabled={dragging}
        >
          {isImage ? (
            <Image
              unoptimized
              src={previewUrl}
              alt=""
              width={640}
              height={224}
              className="h-28 w-full rounded-xl border border-violet-400/15 object-cover"
            />
          ) : (
            <WorkflowOutputThumbnail generationId={generationId} />
          )}
        </PreviewMediaLink>
      ) : undefined}
    >
      <InputHandleLabel label={isImage ? 'IMAGE' : 'VIDEO'} top={72} width={18} offset={84} />
      <TargetHandle id={typed.mediaKind} top={72} />
      <SourceHandle id={typed.mediaKind} top={72} />
      <div className="mt-3 rounded-xl border border-violet-400/15 bg-violet-500/[0.06] px-3 py-2.5 text-xs leading-relaxed text-zinc-200">
        {typed.label || `Review generated ${typed.mediaKind}`}
      </div>
      <div className="mt-2 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
        {typed.allowRetry ? 'Retry available' : 'Approve only'}
      </div>
      {typed.runState.status === 'awaiting_approval' && runtime?.onApprove ? (
        <button
          type="button"
          disabled={runtime.isApproving}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            runtime.onApprove?.();
          }}
          className="nodrag nopan mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500 px-3 py-2 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {runtime.isApproving ? 'Continuing…' : 'Approve & continue'}
        </button>
      ) : null}
    </NodeShell>
  );
});

const GroupNode = memo(function GroupNode({ data }: NodeProps) {
  const typed = data as RuntimeWorkflowNodeData<WorkflowNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  return (
    <NodeShell
      icon={<Plus className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={96}
    >
      <div className="mt-3 rounded-2xl border border-dashed border-amber-400/25 bg-amber-500/[0.04] px-4 py-3 text-sm text-amber-100">
        {typed.title}
      </div>
    </NodeShell>
  );
});

function WorkflowInsertEdge({
  data,
  id,
  markerEnd,
  selected,
  sourceX,
  sourceY,
  style,
  targetX,
  targetY,
}: EdgeProps<WorkflowCanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
  });
  const runtimeData = (data || {}) as WorkflowEdgeRuntimeData;
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showDeleteControl, setShowDeleteControl] = useState(false);
  const baseStrokeWidth = typeof style?.strokeWidth === 'number' ? style.strokeWidth : 2;
  const edgeStyle = {
    ...style,
    strokeWidth: selected || showDeleteControl ? baseStrokeWidth + 0.8 : baseStrokeWidth,
    filter: selected || showDeleteControl
      ? `drop-shadow(0 0 10px ${style?.stroke || 'rgba(255,255,255,0.28)'})`
      : style?.filter,
  };

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const handleHoverStart = () => {
    clearHideTimer();
    setShowDeleteControl(true);
  };

  const handleHoverEnd = () => {
    clearHideTimer();
    hideTimerRef.current = setTimeout(() => {
      setShowDeleteControl(false);
      hideTimerRef.current = null;
    }, EDGE_DELETE_HIDE_DELAY_MS);
  };

  useEffect(() => () => clearHideTimer(), []);

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={edgeStyle}
      />
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={28}
        data-testid={`workflow-edge-hover-zone-${id}`}
        style={{ pointerEvents: 'stroke' }}
        onMouseEnter={handleHoverStart}
        onMouseMove={handleHoverStart}
        onMouseLeave={handleHoverEnd}
      />
      {runtimeData.onDeleteEdge && showDeleteControl && (
        <EdgeLabelRenderer>
          <div
            className="pointer-events-none absolute left-0 top-0 z-20"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            <button
              type="button"
              aria-label="Delete connection"
              data-testid={`workflow-edge-delete-${id}`}
              className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-[#090909]/95 text-zinc-200 shadow-[0_12px_36px_rgba(0,0,0,0.42)] backdrop-blur transition hover:scale-105 hover:border-rose-400/45 hover:bg-rose-500/12 hover:text-rose-100"
              onMouseEnter={handleHoverStart}
              onMouseLeave={handleHoverEnd}
              onMouseDown={(event) => {
                event.stopPropagation();
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                runtimeData.onDeleteEdge?.(id);
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const VideoSplitNode = memo(function VideoSplitNode({ data, dragging }: NodeProps) {
  const typed = data as unknown as RuntimeWorkflowNodeData<VideoSplitNodeData>;
  const runtime = getWorkflowNodeRuntimeData(typed);
  const beforeUrl = typed.runState.outputUrl;
  const afterUrl = typed.runState.outputs?.['video-after'] ?? null;
  const beforePreview = beforeUrl ? getDisplayMediaUrl(beforeUrl) : null;
  const afterPreview = afterUrl ? getDisplayMediaUrl(afterUrl) : null;

  return (
    <NodeShell
      dragging={dragging}
      icon={<Split className="h-4 w-4" />}
      title={typed.title}
      subtitle={typed.subtitle}
      status={typed.runState.status}
      runtime={runtime}
      minHeight={beforePreview ? undefined : 132}
      preview={beforePreview && afterPreview ? (
        <div className="grid grid-cols-2 gap-2">
          <UtilityVideoPreview previewUrl={beforePreview} label="Open the part before the cut" dragging={dragging} />
          <UtilityVideoPreview previewUrl={afterPreview} label="Open the part after the cut" dragging={dragging} />
        </div>
      ) : undefined}
    >
      <InputHandleLabel label="CLIP" top={38} />
      <TargetHandle id="video" top={38} />
      {/* Clear of each point and its ring. */}
      <OutputHandleLabel label="BEFORE" top={38} width={18} offset={100} />
      <OutputHandleLabel label="AFTER" top={86} width={18} offset={100} />
      <SourceHandle id="video" top={38} />
      <SourceHandle id="video-after" top={86} />
      <UtilityStepFacts summary={getVideoSplitNodeSummary(typed)} caps={UTILITY_CLIP_CAPS} runtime={runtime} />
      {beforeUrl && afterUrl && !dragging ? (
        <div className="flex flex-wrap gap-2">
          <UtilityOutputDownload outputUrl={beforeUrl} filename="before.mp4" label="Download the part before the cut" text="Before" />
          <UtilityOutputDownload outputUrl={afterUrl} filename="after.mp4" label="Download the part after the cut" text="After" />
        </div>
      ) : null}
    </NodeShell>
  );
});

export const workflowCanvasNodeTypes = {
  'text-input': TextInputNode,
  'image-input': ImageInputNode,
  'video-input': VideoInputNode,
  'audio-input': AudioInputNode,
  'image-generate': ImageGenerateNode,
  'video-generate': VideoGenerateNode,
  'motion-generate': MotionGenerateNode,
  'voiceover-generate': VoiceoverGenerateNode,
  'music-generate': MusicGenerateNode,
  'sound-effects-generate': SoundEffectsGenerateNode,
  'approval-gate': ApprovalGateNode,
  note: NoteNode,
  group: GroupNode,
  'video-frame': VideoFrameNode,
  'video-trim': VideoTrimNode,
  'video-join': VideoJoinNode,
  'video-audio': VideoAudioNode,
  'video-split': VideoSplitNode,
};

export const workflowCanvasEdgeTypes = {
  workflow: WorkflowInsertEdge,
};
