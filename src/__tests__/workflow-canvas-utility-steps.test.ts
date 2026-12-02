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
  inspectWorkflowNodeCapabilities,
  inspectWorkflowNodeDependencies,
  isRunnableNode,
  isWorkflowUtilityNode,
  normalizeNodeData,
  normalizeWorkflowGraph,
  serializeWorkflowGraph,
  validateWorkflowConnectionForGraph,
  validateWorkflowTemplateAuthoringGraph,
  WORKFLOW_UTILITY_MAX_INPUT_SECONDS,
  type VideoFrameNodeData,
  type VideoGenerateNodeData,
  type VideoInputNodeData,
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

function stepNode(kind: 'video-frame' | 'video-trim', data: Partial<VideoFrameNodeData & VideoTrimNodeData> = {}, id = kind) {
  const node = createWorkflowNode(kind, { x: 300, y: 0 });
  return { ...node, id, data: { ...node.data, ...data } } as WorkflowCanvasNode;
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
