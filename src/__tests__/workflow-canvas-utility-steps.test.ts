import { describe, expect, it } from 'vitest';

import { formatWorkflowRunPrice, getNodePreviewKind } from '@/app/create-workflow/workflowCanvasUiUtils';
import { planWorkflowStepPrice } from '@/app/create-workflow/useWorkflowRunPrices';
import { createWorkflowCanvasLibrarySummary } from '@/lib/workflow-canvas-preview';
import {
  createCanvasEdge,
  createWorkflowNode,
  createWorkflowShareSnapshotGraph,
  getWorkflowNodeInputHandles,
  getWorkflowNodeOutputHandles,
  getWorkflowTrimOutputSeconds,
  getWorkflowUtilityClipEdges,
  inspectWorkflowNodeCapabilities,
  inspectWorkflowNodeDependencies,
  isRunnableNode,
  isWorkflowUtilityNode,
  normalizeNodeData,
  normalizeWorkflowGraph,
  serializeWorkflowGraph,
  validateWorkflowConnectionForGraph,
  validateWorkflowTemplateAuthoringGraph,
  getNodeOutputUrlForHandle,
  resolveNodeInputs,
  WORKFLOW_JOIN_CLIP_HANDLES,
  WORKFLOW_SPLIT_MIN_PART_SECONDS,
  WORKFLOW_UTILITY_MAX_INPUT_SECONDS,
  workflowSourceMedia,
  type AudioInputNodeData,
  type VideoAudioNodeData,
  type VideoFrameNodeData,
  type VideoGenerateNodeData,
  type VideoInputNodeData,
  type VideoJoinNodeData,
  type VideoSplitNodeData,
  type VideoTrimNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type WorkflowHandleType,
  type WorkflowNodeData,
} from '@/lib/workflow-canvas';

/** An uploaded clip of `seconds` (unknown when null), with its node. */
function clipNode(seconds: number | null, id = 'clip') {
  const node = createWorkflowNode('video-input', { x: 0, y: 0 });
  return {
    ...node,
    id,
    data: {
      ...(node.data as VideoInputNodeData),
      storagePath: `generated_videos/user-1/workflow-input-1-${id}.mp4`,
      videoUrl: `https://project.supabase.co/storage/v1/object/sign/generated_videos/user-1/workflow-input-1-${id}.mp4?token=t`,
      durationSeconds: seconds,
    },
  } as WorkflowCanvasNode;
}

function stepNode(
  kind: 'video-frame' | 'video-trim' | 'video-join' | 'video-audio' | 'video-split',
  // Any kind's settings: a frame's `atSeconds` is a number, a split's may be null.
  data: Partial<VideoFrameNodeData & VideoTrimNodeData & VideoJoinNodeData & VideoAudioNodeData> | Partial<VideoSplitNodeData> = {},
  id: string = kind,
) {
  const node = createWorkflowNode(kind, { x: 300, y: 0 });
  return { ...node, id, data: { ...node.data, ...data } } as WorkflowCanvasNode;
}

/** An uploaded track, with its node. */
function trackNode(id = 'track') {
  const node = createWorkflowNode('audio-input', { x: 0, y: 300 });
  return {
    ...node,
    id,
    data: { ...(node.data as AudioInputNodeData), storagePath: `generated_audio/user-1/workflow-input-1-${id}.mp3`, audioUrl: 'https://x.test/a.mp3' },
  } as WorkflowCanvasNode;
}

function graphOf(nodes: WorkflowCanvasNode[], edges: Array<[string, WorkflowHandleType, string, WorkflowHandleType]>): WorkflowCanvasGraph {
  return normalizeWorkflowGraph({ nodes, edges: edges.map(([s, sh, t, th]) => createCanvasEdge(s, sh, t, th)) });
}

function issuesOf(graph: WorkflowCanvasGraph, nodeId: string) {
  return inspectWorkflowNodeCapabilities(graph, graph.nodes.find((node) => node.id === nodeId)!).issues;
}

describe('canvas utility steps: the kinds', () => {
  it('makes a frame step that takes a clip’s last frame and a trim that keeps the whole clip', () => {
    const frame = createWorkflowNode('video-frame', { x: 0, y: 0 });
    const trim = createWorkflowNode('video-trim', { x: 0, y: 0 });
    expect(frame.data).toMatchObject({ title: 'Take a frame', position: 'last', atSeconds: 0 });
    expect(trim.data).toMatchObject({ title: 'Trim', startSeconds: 0, endSeconds: null });
    expect([frame, trim].every((node) => isRunnableNode(node) && isWorkflowUtilityNode(node))).toBe(true);
    expect(isWorkflowUtilityNode(createWorkflowNode('video-generate', { x: 0, y: 0 }))).toBe(false);
  });

  it('takes a clip in, and puts out a picture or a clip', () => {
    expect(getWorkflowNodeInputHandles('video-frame')).toEqual(['video']);
    expect(getWorkflowNodeOutputHandles('video-frame')).toEqual(['image']);
    expect(getWorkflowNodeInputHandles('video-trim')).toEqual(['video']);
    expect(getWorkflowNodeOutputHandles('video-trim')).toEqual(['video']);
    expect(getNodePreviewKind('video-frame')).toBe('image');
    expect(getNodePreviewKind('video-trim')).toBe('video');
  });

  it('keeps only settings it can run with', () => {
    const frame = normalizeNodeData('video-frame', { position: 'sideways', atSeconds: -2 } as unknown as Partial<WorkflowNodeData>) as VideoFrameNodeData;
    expect(frame).toMatchObject({ position: 'last', atSeconds: 0 });
    expect(normalizeNodeData('video-frame', { position: 'at', atSeconds: 2.34567 } as Partial<WorkflowNodeData>)).toMatchObject({ position: 'at', atSeconds: 2.346 });

    const trim = normalizeNodeData('video-trim', { startSeconds: Number.NaN, endSeconds: 0 } as unknown as Partial<WorkflowNodeData>) as VideoTrimNodeData;
    expect(trim).toMatchObject({ startSeconds: 0, endSeconds: null });
    expect(normalizeNodeData('video-trim', { startSeconds: 1.5, endSeconds: '4' } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ startSeconds: 1.5, endSeconds: null });
  });

  it('survives a save, a share and a reload with its settings and without its output', () => {
    const graph = graphOf([clipNode(8), stepNode('video-trim', {
      startSeconds: 1,
      endSeconds: 4,
      runState: { status: 'succeeded', generationId: null, outputUrl: 'generated_videos/user-1/workflow-output-run-1-video-trim.mp4', error: null, cost: null, updatedAt: null },
    })], [['clip', 'video', 'video-trim', 'video']]);
    for (const serialized of [serializeWorkflowGraph(graph, { mode: 'client-save' }), createWorkflowShareSnapshotGraph(graph)]) {
      const trim = serialized.nodes.find((node) => node.id === 'video-trim')!;
      expect(trim.data).toMatchObject({ startSeconds: 1, endSeconds: 4 });
      expect(trim.data).not.toHaveProperty('runState');
    }
    expect(normalizeWorkflowGraph(serializeWorkflowGraph(graph) as unknown as Partial<WorkflowCanvasGraph>).nodes.find((node) => node.id === 'video-trim')?.type).toBe('video-trim');
  });

  it('counts in the canvas library as a canvas that makes pictures or clips', () => {
    const summary = createWorkflowCanvasLibrarySummary(graphOf([clipNode(8), stepNode('video-frame')], [['clip', 'video', 'video-frame', 'video']]));
    expect(summary.output_kinds).toEqual(['image']);
  });

  it('is refused by a published template', () => {
    const graph = graphOf([clipNode(8), stepNode('video-trim')], [['clip', 'video', 'video-trim', 'video']]);
    const validation = validateWorkflowTemplateAuthoringGraph({ graph, outputNodeId: 'video-trim' });
    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual(expect.objectContaining({ code: 'unsupported-node', nodeId: 'video-trim' }));
  });
});

describe('canvas utility steps: connections', () => {
  const base = () => graphOf(
    [clipNode(8), clipNode(5, 'clip-2'), stepNode('video-frame'), stepNode('video-trim'), createWorkflowNode('video-generate', { x: 600, y: 0 })],
    [],
  );
  const connect = (graph: WorkflowCanvasGraph, sourceNodeId: string, sourceHandle: WorkflowHandleType, targetNodeId: string, targetHandle: WorkflowHandleType) => (
    validateWorkflowConnectionForGraph({ graph, sourceNodeId, sourceHandle, targetNodeId, targetHandle })
  );

  it('takes a clip, from an upload or another utility step', () => {
    const graph = base();
    expect(connect(graph, 'clip', 'video', 'video-trim', 'video')).toEqual({ valid: true, message: null });
    expect(connect(graph, 'video-trim', 'video', 'video-frame', 'video').valid).toBe(true);
  });

  it('takes one clip, and only a clip', () => {
    const graph = graphOf(base().nodes, [['clip', 'video', 'video-trim', 'video']]);
    expect(connect(graph, 'clip-2', 'video', 'video-trim', 'video')).toEqual({
      valid: false,
      message: 'Trim takes one clip. Remove the one it has to connect another.',
    });
    const picture = createWorkflowNode('image-input', { x: 0, y: 400 });
    const withPicture = graphOf([...base().nodes, picture], []);
    expect(connect(withPicture, picture.id, 'image', 'video-frame', 'image' as WorkflowHandleType).valid).toBe(false);
  });

  it('hands its frame to a video step as a start frame, and its clip to a step that takes clips', () => {
    const graph = graphOf(base().nodes, [['clip', 'video', 'video-frame', 'video'], ['clip-2', 'video', 'video-trim', 'video']]);
    const video = graph.nodes.find((node) => node.type === 'video-generate')!;
    expect(connect(graph, 'video-frame', 'image', video.id, 'start-frame').valid).toBe(true);
    const motion = createWorkflowNode('motion-generate', { x: 900, y: 0 });
    expect(connect(graphOf([...graph.nodes, motion], graph.edges.map((edge) => [edge.source, edge.sourceHandle as WorkflowHandleType, edge.target, edge.targetHandle as WorkflowHandleType])), 'video-trim', 'video', motion.id, 'reference-video').valid).toBe(true);
  });
});

describe('canvas utility steps: the run check', () => {
  it('asks for a clip', () => {
    const graph = graphOf([stepNode('video-frame')], []);
    expect(issuesOf(graph, 'video-frame')).toEqual([{ code: 'clip-required', message: 'Take a frame needs a clip. Connect a video to it.' }]);
    expect(inspectWorkflowNodeDependencies(graph, graph.nodes[0]!)).toEqual({ kind: 'blocked', message: 'Take a frame needs a clip. Connect a video to it.' });
  });

  it('refuses a clip longer than the cap when the canvas knows its length, and waits for the run when it does not', () => {
    const long = graphOf([clipNode(WORKFLOW_UTILITY_MAX_INPUT_SECONDS + 15), stepNode('video-trim')], [['clip', 'video', 'video-trim', 'video']]);
    expect(issuesOf(long, 'video-trim')).toEqual([{
      code: 'clip-too-long',
      message: `Clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s can be edited; Video input is 75 s.`,
    }]);
    const unknown = graphOf([clipNode(null), stepNode('video-trim', { startSeconds: 40, endSeconds: 50 })], [['clip', 'video', 'video-trim', 'video']]);
    expect(issuesOf(unknown, 'video-trim')).toEqual([]);
  });

  it('keeps a frame’s time and a trim’s range inside a clip of known length', () => {
    const at = (seconds: number) => issuesOf(graphOf([clipNode(8), stepNode('video-frame', { position: 'at', atSeconds: seconds })], [['clip', 'video', 'video-frame', 'video']]), 'video-frame');
    expect(at(7.9)).toEqual([]);
    expect(at(8)).toEqual([{ code: 'frame-past-clip-end', message: 'The clip is 8 s long. Pick a time inside it.' }]);

    const trim = (data: Partial<VideoTrimNodeData>) => issuesOf(graphOf([clipNode(8), stepNode('video-trim', data)], [['clip', 'video', 'video-trim', 'video']]), 'video-trim');
    expect(trim({ startSeconds: 1, endSeconds: 8 })).toEqual([]);
    expect(trim({ startSeconds: 4, endSeconds: 4 })).toEqual([{ code: 'trim-ends-before-start', message: 'The trim has to end after it starts.' }]);
    expect(trim({ startSeconds: 8, endSeconds: null })).toEqual([{ code: 'trim-past-clip-end', message: 'The clip is 8 s long. Start the trim inside it.' }]);
    expect(trim({ startSeconds: 1, endSeconds: 9 })).toEqual([{
      code: 'trim-past-clip-end',
      message: 'The clip is 8 s long. End the trim inside it, or leave the end empty to keep the rest.',
    }]);
  });

  it('knows a video step’s clip by the length it is set to make, and a trim’s by its range', () => {
    const video = createWorkflowNode('video-generate', { x: 0, y: 0 });
    const fiveSeconds = { ...video, id: 'render', data: { ...(video.data as VideoGenerateNodeData), duration: 5 } } as WorkflowCanvasNode;
    const graph = graphOf(
      [fiveSeconds, stepNode('video-trim', { startSeconds: 1, endSeconds: null }), stepNode('video-frame', { position: 'at', atSeconds: 4 })],
      [['render', 'video', 'video-trim', 'video'], ['video-trim', 'video', 'video-frame', 'video']],
    );
    // The trim keeps 4 s of the 5, so 4 s is past the end of what it makes.
    expect(issuesOf(graph, 'video-frame')).toEqual([{ code: 'frame-past-clip-end', message: 'The clip is 4 s long. Pick a time inside it.' }]);
    expect(getWorkflowTrimOutputSeconds({ startSeconds: 1, endSeconds: null }, 5)).toBe(4);
    expect(getWorkflowTrimOutputSeconds({ startSeconds: 1, endSeconds: 9 }, 5)).toBe(4);
    expect(getWorkflowTrimOutputSeconds({ startSeconds: 1, endSeconds: 3 }, null)).toBe(2);
    expect(getWorkflowTrimOutputSeconds({ startSeconds: 1, endSeconds: null }, null)).toBeNull();
  });

  it('lets the step after a trim check the trimmed clip by its length', () => {
    const seedance = createWorkflowNode('video-generate', { x: 600, y: 0 });
    const prompt = createWorkflowNode('text-input', { x: 300, y: 300 });
    const graphFor = (endSeconds: number) => graphOf(
      [
        clipNode(40),
        stepNode('video-trim', { startSeconds: 0, endSeconds }),
        { ...seedance, id: 'seedance', data: { ...(seedance.data as VideoGenerateNodeData), model: 'seedance-2' } } as WorkflowCanvasNode,
        prompt,
      ],
      [['clip', 'video', 'video-trim', 'video'], ['video-trim', 'video', 'seedance', 'reference-video'], [prompt.id, 'text', 'seedance', 'prompt']],
    );
    expect(issuesOf(graphFor(10), 'seedance').map((issue) => issue.code)).not.toContain('reference-video-too-long');
    expect(issuesOf(graphFor(20), 'seedance').map((issue) => issue.code)).toContain('reference-video-too-long');
  });
});

describe('canvas utility steps: price', () => {
  it('is free, and a run of free steps says so', () => {
    const graph = graphOf([clipNode(8), stepNode('video-trim')], [['clip', 'video', 'video-trim', 'video']]);
    expect(planWorkflowStepPrice(graph, graph.nodes.find((node) => node.id === 'video-trim')!)).toEqual({ kind: 'free' });
    expect(formatWorkflowRunPrice({ status: 'ready', costCredits: 0, approximate: false })).toEqual({ label: 'Free', note: null });
    expect(formatWorkflowRunPrice({ status: 'ready', costCredits: 30, approximate: false })).toEqual({ label: '30 credits', note: null });
  });

  it('prices a motion step after a trim by the trimmed clip’s length', () => {
    const motion = createWorkflowNode('motion-generate', { x: 600, y: 0 });
    const character = createWorkflowNode('image-input', { x: 0, y: 300 });
    const graph = graphOf(
      [clipNode(20), stepNode('video-trim', { startSeconds: 2, endSeconds: 9 }), { ...motion, id: 'motion' } as WorkflowCanvasNode, { ...character, id: 'character' } as WorkflowCanvasNode],
      [['clip', 'video', 'video-trim', 'video'], ['video-trim', 'video', 'motion', 'reference-video'], ['character', 'image', 'motion', 'reference-image']],
    );
    // The trim keeps 2 s to 9 s of the 20 s clip: the motion step is quoted for 7 s.
    expect(planWorkflowStepPrice(graph, graph.nodes.find((node) => node.id === 'motion')!)).toMatchObject({
      kind: 'quote',
      input: { kind: 'motion', settings: { duration: 7 } },
    });
    // Without a known length the step is not priced, as before.
    const unknown = graphOf(
      [clipNode(null), stepNode('video-trim', { startSeconds: 2, endSeconds: null }), { ...motion, id: 'motion' } as WorkflowCanvasNode, { ...character, id: 'character' } as WorkflowCanvasNode],
      [['clip', 'video', 'video-trim', 'video'], ['video-trim', 'video', 'motion', 'reference-video'], ['character', 'image', 'motion', 'reference-image']],
    );
    expect(planWorkflowStepPrice(unknown, unknown.nodes.find((node) => node.id === 'motion')!)).toMatchObject({ kind: 'unavailable' });
  });
});

describe('canvas utility steps: join and add audio', () => {
  const connect = (graph: WorkflowCanvasGraph, sourceNodeId: string, sourceHandle: WorkflowHandleType, targetNodeId: string, targetHandle: WorkflowHandleType) => (
    validateWorkflowConnectionForGraph({ graph, sourceNodeId, sourceHandle, targetNodeId, targetHandle })
  );

  it('makes a join of two to four clips and an Add audio that replaces the clip’s sound once, at full volume', () => {
    const join = createWorkflowNode('video-join', { x: 0, y: 0 });
    const audio = createWorkflowNode('video-audio', { x: 0, y: 0 });
    expect(join.data).toMatchObject({ title: 'Join clips', fit: 'fit' });
    expect(audio.data).toMatchObject({ title: 'Add audio', mode: 'replace', loop: false, trackVolume: 1 });
    expect([join, audio].every((node) => isRunnableNode(node) && isWorkflowUtilityNode(node))).toBe(true);
    expect(getWorkflowNodeInputHandles('video-join')).toEqual([...WORKFLOW_JOIN_CLIP_HANDLES]);
    expect(getWorkflowNodeOutputHandles('video-join')).toEqual(['video']);
    expect(getWorkflowNodeInputHandles('video-audio')).toEqual(['video', 'audio']);
    expect(getWorkflowNodeOutputHandles('video-audio')).toEqual(['video']);
    expect(getNodePreviewKind('video-join')).toBe('video');
    expect(getNodePreviewKind('video-audio')).toBe('video');
  });

  it('keeps only settings it can run with', () => {
    expect(normalizeNodeData('video-join', { fit: 'stretch' } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ fit: 'fit' });
    expect(normalizeNodeData('video-join', { fit: 'fill' } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ fit: 'fill' });
    const odd = normalizeNodeData('video-audio', { mode: 'duck', loop: 'yes', trackVolume: 5 } as unknown as Partial<WorkflowNodeData>);
    expect(odd).toMatchObject({ mode: 'replace', loop: false, trackVolume: 2 });
    expect(normalizeNodeData('video-audio', { mode: 'mix', loop: true, trackVolume: -1 } as unknown as Partial<WorkflowNodeData>))
      .toMatchObject({ mode: 'mix', loop: true, trackVolume: 0 });
    expect(normalizeNodeData('video-audio', { trackVolume: Number.NaN } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ trackVolume: 1 });
  });

  it('survives a save and a share with its settings, counts as a canvas that makes clips, and is refused by a published template', () => {
    const graph = graphOf(
      [clipNode(8), clipNode(5, 'clip-2'), trackNode(), stepNode('video-join', { fit: 'fill' }), stepNode('video-audio', { mode: 'mix', loop: true, trackVolume: 0.6 })],
      [['clip', 'video', 'video-join', 'clip-1'], ['clip-2', 'video', 'video-join', 'clip-2'], ['video-join', 'video', 'video-audio', 'video'], ['track', 'audio', 'video-audio', 'audio']],
    );
    for (const serialized of [serializeWorkflowGraph(graph, { mode: 'client-save' }), createWorkflowShareSnapshotGraph(graph)]) {
      expect(serialized.nodes.find((node) => node.id === 'video-join')!.data).toMatchObject({ fit: 'fill' });
      expect(serialized.nodes.find((node) => node.id === 'video-audio')!.data).toMatchObject({ mode: 'mix', loop: true, trackVolume: 0.6 });
      // The join keeps which clip goes on which point.
      expect(serialized.edges.filter((edge) => edge.target === 'video-join').map((edge) => edge.targetHandle).sort()).toEqual(['clip-1', 'clip-2']);
    }
    expect(createWorkflowCanvasLibrarySummary(graph).output_kinds).toEqual(['video']);
    for (const outputNodeId of ['video-join', 'video-audio']) {
      const validation = validateWorkflowTemplateAuthoringGraph({ graph, outputNodeId });
      expect(validation.valid, outputNodeId).toBe(false);
      expect(validation.issues, outputNodeId).toContainEqual(expect.objectContaining({ code: 'unsupported-node', nodeId: outputNodeId }));
    }
  });

  it('takes one clip on each CLIP point of a join, and only clips', () => {
    const picture = createWorkflowNode('image-input', { x: 0, y: 400 });
    const graph = graphOf(
      [clipNode(8), clipNode(5, 'clip-2'), trackNode(), { ...picture, id: 'picture' } as WorkflowCanvasNode, stepNode('video-join')],
      [['clip', 'video', 'video-join', 'clip-1']],
    );
    expect(connect(graph, 'clip-2', 'video', 'video-join', 'clip-2')).toEqual({ valid: true, message: null });
    // Any free point, in any order: CLIP 4 before CLIP 2 is a join of CLIP 1 then CLIP 4.
    expect(connect(graph, 'clip-2', 'video', 'video-join', 'clip-4').valid).toBe(true);
    expect(connect(graph, 'clip-2', 'video', 'video-join', 'clip-1')).toEqual({
      valid: false,
      message: 'That point of Join clips has a clip. Connect this one to an empty point.',
    });
    for (const [source, handle] of [['picture', 'image'], ['track', 'audio']] as const) {
      expect(connect(graph, source, handle, 'video-join', 'clip-2')).toEqual({
        valid: false,
        message: 'Join clips joins clips. Connect a video output to one of its CLIP points.',
      });
    }
  });

  it('takes one clip and one track on Add audio, each on its own point', () => {
    const graph = graphOf(
      [clipNode(8), clipNode(5, 'clip-2'), trackNode(), trackNode('track-2'), stepNode('video-audio')],
      [['clip', 'video', 'video-audio', 'video'], ['track', 'audio', 'video-audio', 'audio']],
    );
    expect(connect(graph, 'track-2', 'audio', 'video-audio', 'audio')).toEqual({
      valid: false,
      message: 'Add audio takes one track. Remove the one it has to connect another.',
    });
    expect(connect(graph, 'clip-2', 'video', 'video-audio', 'video')).toEqual({
      valid: false,
      message: 'Add audio takes one clip. Remove the one it has to connect another.',
    });
    const empty = graphOf([clipNode(8), trackNode(), stepNode('video-audio')], []);
    expect(connect(empty, 'clip', 'video', 'video-audio', 'audio')).toEqual({
      valid: false,
      message: 'Add audio takes a track on its AUDIO point. Connect an audio output to it.',
    });
    expect(connect(empty, 'track', 'audio', 'video-audio', 'video')).toEqual({
      valid: false,
      message: 'Add audio works on a clip. Connect a video output to it.',
    });
    expect(connect(empty, 'track', 'audio', 'video-audio', 'audio')).toEqual({ valid: true, message: null });
    expect(connect(empty, 'clip', 'video', 'video-audio', 'video')).toEqual({ valid: true, message: null });
  });

  it('asks a join for two clips, each within the cap, and Add audio for a clip and a track', () => {
    const one = graphOf([clipNode(8), stepNode('video-join')], [['clip', 'video', 'video-join', 'clip-1']]);
    expect(issuesOf(one, 'video-join')).toEqual([{
      code: 'clip-required',
      message: 'Join clips needs at least 2 clips. Connect them to its CLIP points in the order they play.',
    }]);
    const long = graphOf(
      [clipNode(8), clipNode(WORKFLOW_UTILITY_MAX_INPUT_SECONDS + 5, 'clip-2'), stepNode('video-join')],
      [['clip', 'video', 'video-join', 'clip-1'], ['clip-2', 'video', 'video-join', 'clip-2']],
    );
    expect(issuesOf(long, 'video-join')).toEqual([{
      code: 'clip-too-long',
      message: `Clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s can be joined; Video input is 65 s.`,
    }]);
    // Four clips of the cap each are a join of 240 s, which the owner allowed.
    const four = graphOf(
      [...['a', 'b', 'c', 'd'].map((id) => clipNode(WORKFLOW_UTILITY_MAX_INPUT_SECONDS, id)), stepNode('video-join')],
      WORKFLOW_JOIN_CLIP_HANDLES.map((handle, index) => [['a', 'b', 'c', 'd'][index]!, 'video', 'video-join', handle] as [string, WorkflowHandleType, string, WorkflowHandleType]),
    );
    expect(issuesOf(four, 'video-join')).toEqual([]);

    const noTrack = graphOf([clipNode(8), stepNode('video-audio')], [['clip', 'video', 'video-audio', 'video']]);
    expect(issuesOf(noTrack, 'video-audio')).toEqual([{ code: 'track-required', message: 'Add audio needs a track. Connect an audio output to its AUDIO point.' }]);
    expect(inspectWorkflowNodeDependencies(noTrack, noTrack.nodes.find((node) => node.id === 'video-audio')!).kind).toBe('blocked');
    const noClip = graphOf([trackNode(), stepNode('video-audio')], [['track', 'audio', 'video-audio', 'audio']]);
    expect(issuesOf(noClip, 'video-audio')).toEqual([{ code: 'clip-required', message: 'Add audio needs a clip. Connect a video to it.' }]);
    const longClip = graphOf([clipNode(75), trackNode(), stepNode('video-audio')], [['clip', 'video', 'video-audio', 'video'], ['track', 'audio', 'video-audio', 'audio']]);
    expect(issuesOf(longClip, 'video-audio').map((issue) => issue.code)).toEqual(['clip-too-long']);
  });

  it('knows a join’s length as its clips’ together, and an Add audio’s as its clip’s', () => {
    const graph = graphOf(
      [
        clipNode(8),
        clipNode(5, 'clip-2'),
        trackNode(),
        stepNode('video-join'),
        stepNode('video-audio'),
        stepNode('video-frame', { position: 'at', atSeconds: 12.5 }, 'frame-of-join'),
        stepNode('video-frame', { position: 'at', atSeconds: 13 }, 'frame-of-audio'),
      ],
      [
        ['clip', 'video', 'video-join', 'clip-1'],
        ['clip-2', 'video', 'video-join', 'clip-2'],
        ['video-join', 'video', 'video-audio', 'video'],
        ['track', 'audio', 'video-audio', 'audio'],
        ['video-join', 'video', 'frame-of-join', 'video'],
        ['video-audio', 'video', 'frame-of-audio', 'video'],
      ],
    );
    expect(issuesOf(graph, 'frame-of-join')).toEqual([]);
    expect(issuesOf(graph, 'frame-of-audio')).toEqual([{ code: 'frame-past-clip-end', message: 'The clip is 13 s long. Pick a time inside it.' }]);
  });

  it('is free, and prices the motion step after it by the length it makes', () => {
    const motion = createWorkflowNode('motion-generate', { x: 900, y: 0 });
    const character = createWorkflowNode('image-input', { x: 0, y: 600 });
    const graph = graphOf(
      [
        clipNode(4),
        clipNode(3, 'clip-2'),
        trackNode(),
        stepNode('video-join'),
        stepNode('video-audio'),
        { ...motion, id: 'motion' } as WorkflowCanvasNode,
        { ...character, id: 'character' } as WorkflowCanvasNode,
      ],
      [
        ['clip', 'video', 'video-join', 'clip-1'],
        ['clip-2', 'video', 'video-join', 'clip-2'],
        ['video-join', 'video', 'video-audio', 'video'],
        ['track', 'audio', 'video-audio', 'audio'],
        ['video-audio', 'video', 'motion', 'reference-video'],
        ['character', 'image', 'motion', 'reference-image'],
      ],
    );
    for (const id of ['video-join', 'video-audio']) {
      expect(planWorkflowStepPrice(graph, graph.nodes.find((node) => node.id === id)!), id).toEqual({ kind: 'free' });
    }
    // 4 s and 3 s joined, with a track on them: the motion step is quoted for 7 s.
    expect(planWorkflowStepPrice(graph, graph.nodes.find((node) => node.id === 'motion')!)).toMatchObject({
      kind: 'quote',
      input: { kind: 'motion', settings: { duration: 7 } },
    });
  });
});

describe('canvas utility steps: a saved graph past the connection rules', () => {
  it('reads one clip per join point, the first, however many edges a saved graph has', () => {
    const extra = Array.from({ length: 40 }, (_, index) => clipNode(5, `extra-${index}`));
    const graph = graphOf(
      [clipNode(8), clipNode(5, 'clip-2'), ...extra, stepNode('video-join')],
      [
        ['clip', 'video', 'video-join', 'clip-1'],
        ...extra.map((node) => [node.id, 'video', 'video-join', 'clip-1'] as [string, WorkflowHandleType, string, WorkflowHandleType]),
        ['clip-2', 'video', 'video-join', 'clip-2'],
        ...extra.map((node) => [node.id, 'video', 'video-join', 'clip-2'] as [string, WorkflowHandleType, string, WorkflowHandleType]),
      ],
    );
    const join = graph.nodes.find((node) => node.id === 'video-join')!;
    expect(resolveJoinSources(graph)).toEqual(['clip', 'clip-2']);
    // Its length is its two clips', and its run check passes as a join of two.
    const frame = stepNode('video-frame', { position: 'at', atSeconds: 12.5 }, 'frame');
    const withFrame = graphOf([...graph.nodes, frame], [
      ...graph.edges.map((edge) => [edge.source, edge.sourceHandle as WorkflowHandleType, edge.target, edge.targetHandle as WorkflowHandleType] as [string, WorkflowHandleType, string, WorkflowHandleType]),
      ['video-join', 'video', 'frame', 'video'],
    ]);
    expect(issuesOf(withFrame, 'frame')).toEqual([]);
    expect(issuesOf(graph, join.id)).toEqual([]);

    function resolveJoinSources(source: WorkflowCanvasGraph) {
      return getWorkflowUtilityClipEdges(source, 'video-join').map((edge) => edge.source);
    }
  });

  it('follows a chain of joins with many edges once per step, not once per path', () => {
    // Eight joins, each fed the one before it on all four points, and the first fed one clip.
    const joins = Array.from({ length: 8 }, (_, index) => stepNode('video-join', {}, `join-${index}`));
    const edges: Array<[string, WorkflowHandleType, string, WorkflowHandleType]> = [];
    for (const [index, join] of joins.entries()) {
      for (const handle of WORKFLOW_JOIN_CLIP_HANDLES) {
        edges.push([index === 0 ? 'clip' : joins[index - 1]!.id, 'video', join.id, handle]);
      }
    }
    const frame = stepNode('video-frame', { position: 'at', atSeconds: 1 }, 'frame');
    edges.push(['join-7', 'video', 'frame', 'video']);
    const graph = graphOf([clipNode(1), ...joins, frame], edges);
    // Counted by how often the walk reads the graph's edges, one read per step it takes.
    let reads = 0;
    const counted = new Proxy(graph, {
      get(target, property, receiver) {
        if (property === 'edges') reads += 1;
        return Reflect.get(target, property, receiver);
      },
    });
    // Its clip is the eighth join, of 240 s: past the cap, which the walk had to reach to say.
    expect(inspectWorkflowNodeCapabilities(counted, graph.nodes.find((node) => node.id === 'frame')!).issues.map((issue) => issue.code))
      .toEqual(['clip-too-long']);
    // Path by path it is 4^8 = 65,536 walks of the first join; once per step and depth, a few hundred reads.
    expect(reads).toBeLessThan(2_000);
  });
});

describe('canvas utility steps: split at the cut', () => {
  const connect = (graph: WorkflowCanvasGraph, sourceNodeId: string, sourceHandle: WorkflowHandleType, targetNodeId: string, targetHandle: WorkflowHandleType) => (
    validateWorkflowConnectionForGraph({ graph, sourceNodeId, sourceHandle, targetNodeId, targetHandle })
  );
  const ran = (after: string | null) => ({
    status: 'succeeded' as const,
    generationId: null,
    outputUrl: 'generated_videos/user-1/workflow-output-run-1-video-split.mp4',
    outputs: after ? { 'video-after': after } : undefined,
    error: null,
    cost: null,
    updatedAt: null,
  });

  it('cuts at the scene change by default, and puts out the part before on BEFORE and the rest on AFTER', () => {
    const split = createWorkflowNode('video-split', { x: 0, y: 0 });
    expect(split.data).toMatchObject({ title: 'Split at the cut', cutAt: 'scene', atSeconds: null });
    expect(isRunnableNode(split) && isWorkflowUtilityNode(split)).toBe(true);
    expect(getWorkflowNodeInputHandles('video-split')).toEqual(['video']);
    expect(getWorkflowNodeOutputHandles('video-split')).toEqual(['video', 'video-after']);
    expect(workflowSourceMedia('video-after')).toBe('video');
    expect(getNodePreviewKind('video-split')).toBe('video');
    expect(normalizeNodeData('video-split', { cutAt: 'middle', atSeconds: -1 } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ cutAt: 'scene', atSeconds: null });
    expect(normalizeNodeData('video-split', { cutAt: 'time', atSeconds: 2.34567 } as unknown as Partial<WorkflowNodeData>)).toMatchObject({ cutAt: 'time', atSeconds: 2.346 });
    expect(WORKFLOW_SPLIT_MIN_PART_SECONDS).toBe(0.5);
  });

  it('hands its AFTER part on as a clip to any step that takes one, and its BEFORE part as before', () => {
    const video = createWorkflowNode('video-generate', { x: 900, y: 0 });
    const approval = createWorkflowNode('approval-gate', { x: 900, y: 300 });
    const graph = graphOf(
      [clipNode(8), stepNode('video-split'), stepNode('video-trim'), stepNode('video-join'), { ...video, id: 'render' } as WorkflowCanvasNode, { ...approval, id: 'check', data: { ...approval.data, mediaKind: 'video' } } as WorkflowCanvasNode],
      [['clip', 'video', 'video-split', 'video']],
    );
    expect(connect(graph, 'video-split', 'video-after', 'video-trim', 'video')).toEqual({ valid: true, message: null });
    expect(connect(graph, 'video-split', 'video-after', 'video-join', 'clip-2')).toEqual({ valid: true, message: null });
    expect(connect(graph, 'video-split', 'video', 'video-join', 'clip-1')).toEqual({ valid: true, message: null });
    expect(connect(graph, 'video-split', 'video-after', 'render', 'reference-video').valid).toBe(true);
    expect(connect(graph, 'video-split', 'video-after', 'check', 'video').valid).toBe(true);
    // Never as a picture.
    expect(connect(graph, 'video-split', 'video-after', 'render', 'start-frame').valid).toBe(false);
  });

  it('reads each point’s own part when the step after it runs', () => {
    const graph = graphOf(
      [clipNode(8), { ...stepNode('video-split'), data: { ...stepNode('video-split').data, runState: ran('generated_videos/user-1/workflow-output-run-1-video-split-after.mp4') } } as WorkflowCanvasNode, stepNode('video-trim', {}, 'trim-after'), stepNode('video-trim', {}, 'trim-before')],
      [['clip', 'video', 'video-split', 'video'], ['video-split', 'video-after', 'trim-after', 'video'], ['video-split', 'video', 'trim-before', 'video']],
    );
    const split = graph.nodes.find((node) => node.id === 'video-split')!;
    expect(getNodeOutputUrlForHandle(split, 'video-after')).toBe('generated_videos/user-1/workflow-output-run-1-video-split-after.mp4');
    expect(getNodeOutputUrlForHandle(split, 'video')).toBe('generated_videos/user-1/workflow-output-run-1-video-split.mp4');
    expect(resolveNodeInputs(graph, 'trim-after').videoUrls).toEqual(['generated_videos/user-1/workflow-output-run-1-video-split-after.mp4']);
    expect(resolveNodeInputs(graph, 'trim-before').videoUrls).toEqual(['generated_videos/user-1/workflow-output-run-1-video-split.mp4']);
    // A step after AFTER waits for the part, not for the step's first output alone.
    const noAfter = graphOf(
      [clipNode(8), { ...stepNode('video-split'), data: { ...stepNode('video-split').data, runState: ran(null) } } as WorkflowCanvasNode, stepNode('video-trim', {}, 'trim-after')],
      [['clip', 'video', 'video-split', 'video'], ['video-split', 'video-after', 'trim-after', 'video']],
    );
    expect(inspectWorkflowNodeDependencies(noAfter, noAfter.nodes.find((node) => node.id === 'trim-after')!).kind).toBe('blocked');
  });

  it('asks for a time when it cuts at one, and keeps it half a second inside a clip of known length', () => {
    const issues = (data: Partial<VideoSplitNodeData>, seconds: number | null = 8) => issuesOf(
      graphOf([clipNode(seconds), stepNode('video-split', data)], [['clip', 'video', 'video-split', 'video']]),
      'video-split',
    );
    expect(issues({})).toEqual([]);
    expect(issues({ cutAt: 'time' })).toEqual([{ code: 'split-time-required', message: 'Set the time to split the clip at.' }]);
    expect(issues({ cutAt: 'time', atSeconds: 3 })).toEqual([]);
    expect(issues({ cutAt: 'time', atSeconds: 7.8 })).toEqual([{ code: 'split-outside-clip', message: 'The clip is 8 s long. Split it at least 0.5 s from either end.' }]);
    // A fallback time is held to the clip too.
    expect(issues({ cutAt: 'scene', atSeconds: 0.2 }).map((issue) => issue.code)).toEqual(['split-outside-clip']);
    // A clip of unknown length waits for the run.
    expect(issues({ cutAt: 'time', atSeconds: 40 }, null)).toEqual([]);
    expect(issues({}, WORKFLOW_UTILITY_MAX_INPUT_SECONDS + 5).map((issue) => issue.code)).toEqual(['clip-too-long']);
  });

  it('knows each part’s length when the creator set the cut, and prices the step after AFTER by it', () => {
    const motion = createWorkflowNode('motion-generate', { x: 900, y: 0 });
    const character = createWorkflowNode('image-input', { x: 0, y: 600 });
    const graph = (cutAt: 'time' | 'scene') => graphOf(
      [
        clipNode(8),
        stepNode('video-split', { cutAt, atSeconds: 3 }),
        stepNode('video-frame', { position: 'at', atSeconds: 4 }, 'frame-before'),
        stepNode('video-frame', { position: 'at', atSeconds: 4 }, 'frame-after'),
        { ...motion, id: 'motion' } as WorkflowCanvasNode,
        { ...character, id: 'character' } as WorkflowCanvasNode,
      ],
      [
        ['clip', 'video', 'video-split', 'video'],
        ['video-split', 'video', 'frame-before', 'video'],
        ['video-split', 'video-after', 'frame-after', 'video'],
        ['video-split', 'video-after', 'motion', 'reference-video'],
        ['character', 'image', 'motion', 'reference-image'],
      ],
    );
    // Before is 3 s, so 4 s is past it; after is 5 s, so 4 s is inside it.
    expect(issuesOf(graph('time'), 'frame-before')).toEqual([{ code: 'frame-past-clip-end', message: 'The clip is 3 s long. Pick a time inside it.' }]);
    expect(issuesOf(graph('time'), 'frame-after')).toEqual([]);
    expect(planWorkflowStepPrice(graph('time'), graph('time').nodes.find((node) => node.id === 'motion')!)).toMatchObject({
      kind: 'quote',
      input: { kind: 'motion', settings: { duration: 5 } },
    });
    // Where it cuts at the scene change, neither part's length is known before the run.
    expect(issuesOf(graph('scene'), 'frame-before')).toEqual([]);
    expect(planWorkflowStepPrice(graph('scene'), graph('scene').nodes.find((node) => node.id === 'motion')!)).toMatchObject({ kind: 'unavailable' });
    expect(planWorkflowStepPrice(graph('time'), graph('time').nodes.find((node) => node.id === 'video-split')!)).toEqual({ kind: 'free' });
  });

  it('survives a save and a share, counts as a canvas that makes clips, and is refused by a published template', () => {
    const graph = graphOf([clipNode(8), stepNode('video-split', { cutAt: 'time', atSeconds: 2.5 }), stepNode('video-trim')], [['clip', 'video', 'video-split', 'video'], ['video-split', 'video-after', 'video-trim', 'video']]);
    for (const serialized of [serializeWorkflowGraph(graph, { mode: 'client-save' }), createWorkflowShareSnapshotGraph(graph)]) {
      expect(serialized.nodes.find((node) => node.id === 'video-split')!.data).toMatchObject({ cutAt: 'time', atSeconds: 2.5 });
      expect(serialized.edges.find((edge) => edge.target === 'video-trim')).toMatchObject({ sourceHandle: 'video-after' });
    }
    expect(createWorkflowCanvasLibrarySummary(graph).output_kinds).toEqual(['video']);
    const validation = validateWorkflowTemplateAuthoringGraph({ graph, outputNodeId: 'video-split' });
    expect(validation.issues).toContainEqual(expect.objectContaining({ code: 'unsupported-node', nodeId: 'video-split' }));
  });
});
