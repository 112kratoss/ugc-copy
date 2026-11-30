import { describe, expect, it } from 'vitest';

import {
  getImageGenerateNodeSummary,
  getImageGenerateNodeSummaryWithCapabilities,
  getMotionGenerateNodeSummary,
  getVideoGenerateNodeSummary,
  getVideoGenerateNodeSummaryWithCapabilities,
  getVideoGenerateTargetHandles,
} from '@/app/create-workflow/WorkflowCanvasNodes';
import { VIDEO_MODELS } from '@/lib/client-generation-models';
import type {
  ImageGenerateNodeData,
  MotionGenerateNodeData,
  VideoGenerateNodeData,
} from '@/lib/workflow-canvas';
import {
  createStarterGraph,
  createWorkflowNode,
  normalizeNodeData,
  validateWorkflowConnectionForGraph,
} from '@/lib/workflow-canvas';

describe('workflow canvas node summaries', () => {
  it('shows only active image-generator settings for the selected model', () => {
    const image = normalizeNodeData('image-generate', {
      model: 'nano-banana-2',
      aspectRatio: '16:9',
      resolution: '2K',
      outputFormat: 'png',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;
    const proImage = normalizeNodeData('image-generate', {
      model: 'nano-banana-pro',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;
    const gptImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '4:5',
      resolution: '4K',
      outputFormat: 'png',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;

    // A saved node may still carry googleSearch: true; no model takes it since the
    // 2026-10-20 re-check, so the summary no longer names it.
    expect(getImageGenerateNodeSummary(image)).toEqual([
      'Aspect 16:9',
      '2K • PNG',
    ]);
    expect(getImageGenerateNodeSummary(proImage)[1]).toBe('1K • JPG');
    // Kie renders 5:4 and 4:5 at 1K only, so normalization clamps the requested 4K.
    expect(getImageGenerateNodeSummary(gptImage)).toEqual([
      'Aspect 4:5',
      '1K',
    ]);
  });

  it('shows only model-relevant video-generator settings', () => {
    const kling = normalizeNodeData('video-generate', {
      model: 'kling-3.0-video',
      aspectRatio: '16:9',
      duration: 10,
      mode: 'pro',
      sound: false,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;
    const seedance = normalizeNodeData('video-generate', {
      model: 'seedance-1.5-pro',
      aspectRatio: '9:16',
      duration: 8,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;
    const veo = normalizeNodeData('video-generate', {
      model: 'veo-3.1',
      aspectRatio: '16:9',
      mode: 'veo3',
      duration: 8,
    } as never) as VideoGenerateNodeData;

    expect(getVideoGenerateNodeSummary(kling)).toEqual([
      '16:9 • 10s',
      'Pro (1080p, High Quality) • Silent',
      'Frames mode',
    ]);
    expect(getVideoGenerateNodeSummary(seedance)).toEqual([
      '9:16 • 8s',
      '1080p • Native audio on • Fixed lens',
      'Frames mode',
    ]);
    expect(getVideoGenerateNodeSummary(veo)).toEqual([
      '16:9 • 8s fixed',
      'Quality • 720p',
      'Frames mode',
    ]);
  });

  it('adds capability counts to image and video summaries when runtime validation is available', () => {
    const image = normalizeNodeData('image-generate', {
      model: 'nano-banana-2',
      aspectRatio: '16:9',
      resolution: '2K',
      outputFormat: 'png',
    } as never) as ImageGenerateNodeData;
    const video = normalizeNodeData('video-generate', {
      model: 'seedance-1.5-pro',
      aspectRatio: '9:16',
      duration: 8,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;

    expect(getImageGenerateNodeSummaryWithCapabilities(image, {
      isValid: true,
      issues: [],
      referenceImageCount: 3,
      referenceImageLimit: 14,
      totalReferenceImageCount: 3,
      referenceVideoCount: 0,
      referenceAudioCount: 0,
      referenceVideoLimit: null,
      referenceVideoDurationLimitSeconds: null,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: 14,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: null,
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      'Aspect 16:9',
      '2K • PNG',
      'Refs 3/14',
    ]);

    expect(getVideoGenerateNodeSummaryWithCapabilities(video, {
      isValid: true,
      issues: [],
      referenceImageCount: 1,
      referenceImageLimit: 1,
      totalReferenceImageCount: 0,
      referenceVideoCount: 0,
      referenceAudioCount: 0,
      referenceVideoLimit: null,
      referenceVideoDurationLimitSeconds: null,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: 0,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: 'frames',
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      '9:16 • 8s',
      '1080p • Native audio on • Fixed lens',
      'Frames mode',
      'Frames: none',
    ]);
  });

  it('shows motion summary limits for current workflow-supported references', () => {
    const motion = normalizeNodeData('motion-generate', {
      model: 'kling-3.0',
      mode: '1080p',
      characterOrientation: 'image',
    } as never) as MotionGenerateNodeData;

    expect(getMotionGenerateNodeSummary(motion, {
      isValid: true,
      issues: [],
      referenceImageCount: 1,
      referenceImageLimit: 1,
      totalReferenceImageCount: 1,
      referenceVideoCount: 1,
      referenceAudioCount: 0,
      referenceVideoLimit: 1,
      referenceVideoDurationLimitSeconds: 30,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: null,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: null,
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      '1080p • image',
      'Image refs 1/1 • Video refs 1/1',
      '30s ref max',
    ]);
  });
});

describe('a Seedance 2 step summary', () => {
  const seedance = normalizeNodeData('video-generate', {
    model: 'seedance-2',
    aspectRatio: '9:16',
    duration: 5,
    sound: false,
    resolution: '480p',
  } as never) as VideoGenerateNodeData;
  const capabilities = (counts: { images: number; videos: number; audios: number }) => ({
    isValid: true,
    issues: [],
    referenceImageCount: counts.images,
    referenceImageLimit: 5,
    totalReferenceImageCount: counts.images,
    referenceVideoCount: counts.videos,
    referenceAudioCount: counts.audios,
    referenceVideoLimit: 3,
    referenceVideoDurationLimitSeconds: 15,
    connectedElementCount: 0,
    legacyElementCount: 0,
    namedElementCount: 0,
    namedElementLimit: 5,
    startFrameCount: 0,
    endFrameCount: 0,
    activeReferenceMode: counts.images + counts.videos + counts.audios > 0 ? 'references' as const : null,
    isMultiShot: false,
    multiPromptCount: 0,
    unsupportedFeatureNotes: [],
  });

  it('reads as references, never frames, which Seedance 2 refuses', () => {
    expect(getVideoGenerateNodeSummary(seedance).at(-1)).toBe('References mode');
    expect(getVideoGenerateNodeSummaryWithCapabilities(seedance, capabilities({ images: 0, videos: 0, audios: 0 })))
      .toEqual(['9:16 • 5s', '480p • Silent', 'References mode', 'Image refs 0/5 • Video refs 0/3']);
  });

  it('counts the picture, the video and the audio it was given', () => {
    expect(getVideoGenerateNodeSummaryWithCapabilities(seedance, capabilities({ images: 1, videos: 1, audios: 0 })).at(-1))
      .toBe('Image refs 1/5 • Video refs 1/3');
    expect(getVideoGenerateNodeSummaryWithCapabilities(seedance, capabilities({ images: 1, videos: 1, audios: 2 })).at(-1))
      .toBe('Image refs 1/5 • Video refs 1/3 • Audio refs 2');
  });
});

describe('video step connection points', () => {
  const REFERENCE_KINDS = [
    { handle: 'image-reference', source: 'image-input', sourceHandle: 'image' },
    { handle: 'reference-video', source: 'video-input', sourceHandle: 'video' },
    { handle: 'reference-audio', source: 'audio-input', sourceHandle: 'audio' },
  ] as const;

  function videoStep(model: string) {
    const node = createWorkflowNode('video-generate', { x: 480, y: 0 });
    node.data = normalizeNodeData('video-generate', { ...node.data, model } as never);
    return node;
  }

  function drawnRows(model: string) {
    return getVideoGenerateTargetHandles(videoStep(model).data as VideoGenerateNodeData)
      .filter((handle) => !handle.hidden)
      .map(({ id, label, top }) => ({ id, label, top }));
  }

  // The point the canvas draws and the rule it checks a drop with read the same limits, so
  // no drawn point refuses its own kind and no kind is accepted where nothing is drawn.
  it.each(Object.keys(VIDEO_MODELS))('draws %s a reference point exactly where a drop of that kind is accepted', (model) => {
    const target = videoStep(model);
    const handles = getVideoGenerateTargetHandles(target.data as VideoGenerateNodeData);

    for (const kind of REFERENCE_KINDS) {
      const source = createWorkflowNode(kind.source, { x: 0, y: 0 });
      const graph = { ...createStarterGraph(), nodes: [source, target], edges: [] };
      const accepted = validateWorkflowConnectionForGraph({
        graph,
        sourceNodeId: source.id,
        sourceHandle: kind.sourceHandle,
        targetNodeId: target.id,
        targetHandle: kind.handle,
      }).valid;
      const drawn = handles.some((handle) => handle.id === kind.handle && !handle.hidden);
      expect({ model, handle: kind.handle, drawn }).toEqual({ model, handle: kind.handle, drawn: accepted });
    }
  });

  it.each(Object.keys(VIDEO_MODELS))('gives %s one point per handle id, so an existing edge always has somewhere to draw', (model) => {
    const ids = getVideoGenerateTargetHandles(videoStep(model).data as VideoGenerateNodeData).map((handle) => handle.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['prompt', 'start-frame', 'end-frame', 'reference-image', 'image-reference', 'element-image', 'reference-video', 'reference-audio']) {
      expect(ids).toContain(id);
    }
  });

  it('draws Seedance 2 its image, video and audio references below the frames', () => {
    expect(drawnRows('seedance-2')).toEqual([
      { id: 'prompt', label: 'PROMPT', top: 34 },
      { id: 'start-frame', label: 'START', top: 68 },
      { id: 'end-frame', label: 'END', top: 102 },
      { id: 'image-reference', label: 'IMAGES', top: 136 },
      { id: 'reference-video', label: 'VIDEOS', top: 170 },
      { id: 'reference-audio', label: 'AUDIO', top: 204 },
    ]);
    // Seedance reads `reference-image` as an image reference, so its edge draws on IMAGES.
    const referenceImage = getVideoGenerateTargetHandles(videoStep('seedance-2').data as VideoGenerateNodeData)
      .find((handle) => handle.id === 'reference-image');
    expect(referenceImage).toMatchObject({ hidden: true, top: 136 });
  });

  it('draws Kling 3.0 its video references only, and Hailuo 2.3 no references', () => {
    expect(drawnRows('kling-3.0-video').map((row) => row.label)).toEqual(['PROMPT', 'START', 'END', 'VIDEOS']);
    expect(drawnRows('kling-3.0-video').at(-1)).toEqual({ id: 'reference-video', label: 'VIDEOS', top: 136 });
    expect(drawnRows('hailuo-2.3').map((row) => row.label)).toEqual(['PROMPT', 'START', 'END']);
    // Every other model reads `reference-image` as its start frame.
    const referenceImage = getVideoGenerateTargetHandles(videoStep('hailuo-2.3').data as VideoGenerateNodeData)
      .find((handle) => handle.id === 'reference-image');
    expect(referenceImage).toMatchObject({ hidden: true, top: 68 });
  });

  it('puts every hidden point after the drawn ones', () => {
    for (const model of Object.keys(VIDEO_MODELS)) {
      const hiddenFlags = getVideoGenerateTargetHandles(videoStep(model).data as VideoGenerateNodeData).map((handle) => handle.hidden);
      expect(hiddenFlags.indexOf(true)).toBeGreaterThan(hiddenFlags.lastIndexOf(false));
    }
  });
});
