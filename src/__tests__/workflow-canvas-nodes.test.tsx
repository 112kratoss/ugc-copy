import type { ComponentType } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { workflowCanvasEdgeTypes, workflowCanvasNodeTypes } from '@/app/create-workflow/WorkflowCanvasNodes';
import { createStarterGraph, createTemplateReadyStarterGraph, createWorkflowNode } from '@/lib/workflow-canvas';

vi.mock('@xyflow/react', async () => {
  const React = await import('react');

  return {
    BaseEdge: ({
      id,
      markerEnd,
      path,
    }: {
      id: string;
      markerEnd?: string;
      path: string;
    }) => <path data-testid={`workflow-base-edge-${id}`} d={path} markerEnd={markerEnd} />,
    EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Handle: ({
      id,
      position,
      style,
      type,
    }: {
      id?: string;
      position?: string;
      style?: React.CSSProperties;
      type?: string;
    }) => (
      <div
        data-testid={`workflow-handle-${type}-${id}`}
        data-position={position}
        style={style}
      />
    ),
    Position: { Left: 'left', Right: 'right' },
    getBezierPath: () => ['M0 0 C 24 0 72 40 120 40', 60, 20],
    useUpdateNodeInternals: () => updateNodeInternals,
  };
});

const updateNodeInternals = vi.hoisted(() => vi.fn());

describe('WorkflowCanvasNodes edge controls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the centered delete button on hover and keeps it visible while moving onto the button', () => {
    const onDeleteEdge = vi.fn();
    const WorkflowEdge = workflowCanvasEdgeTypes.workflow as unknown as ComponentType<Record<string, unknown>>;

    render(
      <div className="relative">
        <svg>
          <g>
            <WorkflowEdge
              id="edge-1"
              sourceX={0}
              sourceY={0}
              targetX={120}
              targetY={40}
              markerEnd="url(#marker)"
              style={{ stroke: '#22c55e', strokeWidth: 2 }}
              data={{ onDeleteEdge }}
            />
          </g>
        </svg>
      </div>
    );

    const hoverZone = screen.getByTestId('workflow-edge-hover-zone-edge-1');
    expect(screen.queryByTestId('workflow-edge-delete-edge-1')).not.toBeInTheDocument();

    fireEvent.mouseEnter(hoverZone);
    const deleteButton = screen.getByTestId('workflow-edge-delete-edge-1');
    expect(deleteButton).toBeInTheDocument();

    fireEvent.mouseLeave(hoverZone);
    fireEvent.mouseEnter(deleteButton);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(screen.getByTestId('workflow-edge-delete-edge-1')).toBeInTheDocument();

    fireEvent.click(deleteButton);
    expect(onDeleteEdge).toHaveBeenCalledWith('edge-1');

    fireEvent.mouseLeave(deleteButton);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(screen.queryByTestId('workflow-edge-delete-edge-1')).not.toBeInTheDocument();
  });

  it('shows hover play and delete actions for run-capable nodes', () => {
    const graph = createStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(node).toBeTruthy();

    const onDeleteNode = vi.fn();
    const onOpenRunMenu = vi.fn();
    const WorkflowNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;

    render(
      <WorkflowNode
        id={node?.id}
        data={{
          ...node?.data,
          __runtime: {
            showPlayControl: true,
            onDeleteNode,
            onOpenRunMenu,
          },
        }}
        dragging={false}
      />
    );

    const nodeShell = screen.getByText(node?.data.title || '').closest('.workflow-canvas-node-shell');
    expect(nodeShell).toBeTruthy();
    expect(screen.queryByTestId('workflow-node-action-play')).not.toBeInTheDocument();

    fireEvent.mouseEnter(nodeShell!);
    expect(screen.getByTestId('workflow-node-action-play')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-node-action-delete')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workflow-node-action-play'));
    expect(onOpenRunMenu).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('workflow-node-action-delete'));
    expect(onDeleteNode).toHaveBeenCalledTimes(1);
  });

  // The menu opens upward from its button; with a message and a note it ran under the canvas's
  // sticky header, where its buttons could not be pressed. jsdom lays nothing out, so the rects
  // are given: the header's bottom edge, the button's top, the menu's height.
  it('opens the run menu below its button when the room above ends at the canvas header', () => {
    const header = document.createElement('div');
    header.setAttribute('data-testid', 'workflow-canvas-header');
    document.body.appendChild(header);
    let buttonTop = 90;
    const rect = (top: number, height: number): DOMRect => ({
      x: 0, y: top, width: 240, height, top, left: 0, right: 240, bottom: top + height, toJSON: () => ({}),
    });
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === header) return rect(0, 64);
      if (this.getAttribute('data-testid') === 'workflow-node-run-menu') return rect(buttonTop - 150, 150);
      return rect(buttonTop, 32);
    });
    const graph = createStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    const WorkflowNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;
    const runtime = {
      showPlayControl: true,
      isRunMenuOpen: true,
      onRunNode: vi.fn(),
      onRunBranch: vi.fn(),
      runNodePriceLabel: 'Cost unavailable',
      runBranchPriceLabel: 'Cost unavailable',
      runMessage: 'Ready to run with the current inputs.',
      runPriceNote: 'Unauthorized',
    };

    try {
      const { rerender } = render(<WorkflowNode id={node?.id} data={{ ...node?.data, __runtime: runtime }} dragging={false} />);
      // 90 above the button, a 150 menu: it would end 60 above the page, under the 64 header.
      expect(screen.getByTestId('workflow-node-run-menu')).toHaveAttribute('data-placement', 'below');

      // Lower on the canvas there is room, and a note no longer sends it under the header.
      buttonTop = 400;
      rerender(<WorkflowNode id={node?.id} data={{ ...node?.data, __runtime: { ...runtime, runPriceNote: null } }} dragging={false} />);
      expect(screen.getByTestId('workflow-node-run-menu')).toHaveAttribute('data-placement', 'above');
    } finally {
      rects.mockRestore();
      header.remove();
    }
  });

  it('prices both run choices in the open run menu and says why one has no price', () => {
    const graph = createStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(node).toBeTruthy();
    const onRunNode = vi.fn();
    const WorkflowNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;

    render(
      <WorkflowNode
        id={node?.id}
        data={{
          ...node?.data,
          __runtime: {
            showPlayControl: true,
            isRunMenuOpen: true,
            onRunNode,
            onRunBranch: vi.fn(),
            runNodePriceLabel: '30 credits',
            runBranchPriceLabel: 'Cost unavailable',
            runPriceNote: 'Audio steps are priced when they start.',
          },
        }}
        dragging={false}
      />
    );

    const runNode = screen.getByTestId('workflow-node-run-node');
    expect(runNode).toHaveTextContent('Run this step · 30 credits');
    expect(runNode).toHaveAccessibleName('Run this step · 30 credits');
    expect(screen.getByTestId('workflow-node-run-branch')).toHaveAccessibleName('Run from here · Cost unavailable');
    expect(screen.getByText('Audio steps are priced when they start.')).toBeInTheDocument();

    fireEvent.click(runNode);
    expect(onRunNode).toHaveBeenCalledTimes(1);
  });

  it('shows only delete for note-style nodes', () => {
    const graph = createStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'note');
    expect(node).toBeTruthy();

    const WorkflowNode = workflowCanvasNodeTypes.note as unknown as ComponentType<Record<string, unknown>>;

    render(
      <WorkflowNode
        id={node?.id}
        data={{
          ...node?.data,
          __runtime: {
            showPlayControl: false,
            onDeleteNode: vi.fn(),
          },
        }}
        dragging={false}
      />
    );

    const nodeShell = screen.getByText(node?.data.title || '').closest('.workflow-canvas-node-shell');
    expect(nodeShell).toBeTruthy();

    fireEvent.mouseEnter(nodeShell!);
    expect(screen.queryByTestId('workflow-node-action-play')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflow-node-action-delete')).toBeInTheDocument();
  });

  it('shows assistant preview badges for assistant-managed nodes', () => {
    const graph = createStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(node).toBeTruthy();

    const WorkflowNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;

    render(
      <WorkflowNode
        id={node?.id}
        data={{
          ...node?.data,
          __runtime: {
            assistantManaged: true,
            assistantPreviewState: 'changed',
          },
        }}
        dragging={false}
      />
    );

    expect(screen.getByText('Changed')).toBeInTheDocument();
  });

  it('keeps image and video generator output handles vertically centered on compact cards', () => {
    const graph = createStarterGraph();
    const imageNode = graph.nodes.find((candidate) => candidate.type === 'image-generate');
    const videoNode = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(imageNode).toBeTruthy();
    expect(videoNode).toBeTruthy();

    const ImageGenerateNode = workflowCanvasNodeTypes['image-generate'] as unknown as ComponentType<Record<string, unknown>>;
    const VideoGenerateNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;

    const { rerender } = render(
      <ImageGenerateNode
        id={imageNode?.id}
        data={imageNode?.data}
        dragging={false}
      />
    );

    expect(screen.getByTestId('workflow-handle-source-image')).toHaveStyle({ top: '60px' });

    rerender(
      <VideoGenerateNode
        id={videoNode?.id}
        data={videoNode?.data}
        dragging={false}
      />
    );

    expect(screen.getByTestId('workflow-handle-source-video')).toHaveStyle({ top: '72px' });
  });

  it('shows inline labels for multi-input workflow nodes only', () => {
    const graph = createStarterGraph();
    const imageNode = graph.nodes.find((candidate) => candidate.type === 'image-generate');
    const videoNode = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    const motionNode = graph.nodes.find((candidate) => candidate.type === 'motion-generate');
    expect(imageNode).toBeTruthy();
    expect(videoNode).toBeTruthy();
    expect(motionNode).toBeTruthy();

    const ImageGenerateNode = workflowCanvasNodeTypes['image-generate'] as unknown as ComponentType<Record<string, unknown>>;
    const VideoGenerateNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;
    const MotionGenerateNode = workflowCanvasNodeTypes['motion-generate'] as unknown as ComponentType<Record<string, unknown>>;

    const { rerender } = render(
      <ImageGenerateNode
        id={imageNode?.id}
        data={imageNode?.data}
        dragging={false}
      />
    );

    expect(screen.getByText('PROMPT')).toBeInTheDocument();
    expect(screen.getByText('REF')).toBeInTheDocument();

    rerender(
      <VideoGenerateNode
        id={videoNode?.id}
        data={videoNode?.data}
        dragging={false}
      />
    );

    expect(screen.getByText('PROMPT')).toBeInTheDocument();
    expect(screen.getByText('START')).toBeInTheDocument();
    expect(screen.getByText('END')).toBeInTheDocument();
    expect(screen.queryByText(/^REF$/)).not.toBeInTheDocument();

    rerender(
      <MotionGenerateNode
        id={motionNode?.id}
        data={motionNode?.data}
        dragging={false}
      />
    );

    expect(screen.getByText('IMAGE')).toBeInTheDocument();
    expect(screen.getByText('VIDEO')).toBeInTheDocument();
    expect(screen.getByText('PROMPT')).toBeInTheDocument();
    expect(screen.queryByText('START')).not.toBeInTheDocument();
  });

  it('draws a Seedance 2 step its frame pair and its image, video and audio reference points, and keeps them on the card', () => {
    const graph = createStarterGraph();
    const videoNode = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(videoNode).toBeTruthy();

    const VideoGenerateNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;

    const { rerender } = render(
      <VideoGenerateNode
        id={videoNode?.id}
        data={{ ...videoNode?.data, model: 'seedance-2' }}
        dragging={false}
      />
    );

    expect(screen.getByText('IMAGES')).toBeInTheDocument();
    expect(screen.getByText('VIDEOS')).toBeInTheDocument();
    expect(screen.getByText('AUDIO')).toBeInTheDocument();
    // Seedance 2 takes a frame pair or references, as the video creator offers it.
    expect(screen.getByText('START')).toBeInTheDocument();
    expect(screen.getByText('END')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-start-frame')).toHaveStyle({ top: '68px', opacity: '1' });
    expect(screen.getByTestId('workflow-handle-target-end-frame')).toHaveStyle({ top: '102px', opacity: '1' });
    expect(screen.getByTestId('workflow-handle-target-image-reference')).toHaveStyle({ top: '136px', opacity: '1' });
    expect(screen.getByTestId('workflow-handle-target-reference-video')).toHaveStyle({ top: '170px', opacity: '1' });
    expect(screen.getByTestId('workflow-handle-target-reference-audio')).toHaveStyle({ top: '204px', opacity: '1' });
    expect(screen.getByTestId('workflow-handle-target-reference-image')).toHaveStyle({ opacity: '0' });
    expect(screen.getByText('IMAGES').closest('.workflow-canvas-node-shell')).toHaveStyle({ minHeight: '236px' });

    // A model that takes no references keeps its points hidden, so an older edge still draws.
    rerender(
      <VideoGenerateNode
        id={videoNode?.id}
        data={{ ...videoNode?.data, model: 'hailuo-2.3' }}
        dragging={false}
      />
    );

    expect(screen.queryByText('IMAGES')).not.toBeInTheDocument();
    expect(screen.queryByText('VIDEOS')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-reference-video')).toHaveStyle({ opacity: '0' });
    // Hailuo 2.3 takes a start image only, so its End point is hidden too.
    expect(screen.getByText('START')).toBeInTheDocument();
    expect(screen.queryByText('END')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-end-frame')).toHaveStyle({ opacity: '0' });
  });

  it('has the canvas measure the points again when a model switch moves them, and only then', () => {
    const graph = createStarterGraph();
    const videoNode = graph.nodes.find((candidate) => candidate.type === 'video-generate');
    expect(videoNode).toBeTruthy();
    updateNodeInternals.mockClear();

    const VideoGenerateNode = workflowCanvasNodeTypes['video-generate'] as unknown as ComponentType<Record<string, unknown>>;
    const renderWith = (model: string, title = videoNode?.data.title) => (
      <VideoGenerateNode id={videoNode?.id} data={{ ...videoNode?.data, model, title }} dragging={false} />
    );

    // Not on mount: the canvas measures a new card itself, and its first fit waits on that.
    const { rerender } = render(renderWith('kling-3.0-video'));
    expect(updateNodeInternals).not.toHaveBeenCalled();

    rerender(renderWith('kling-3.0-video', 'Renamed step'));
    expect(updateNodeInternals).not.toHaveBeenCalled();

    rerender(renderWith('seedance-2'));
    expect(updateNodeInternals).toHaveBeenCalledTimes(1);
    expect(updateNodeInternals).toHaveBeenLastCalledWith(videoNode?.id);

    rerender(renderWith('seedance-2', 'Renamed again'));
    expect(updateNodeInternals).toHaveBeenCalledTimes(1);
  });

  it('draws a frame step and a trim with a clip in, a picture or a clip out, and what each keeps', () => {
    const FrameNode = workflowCanvasNodeTypes['video-frame'] as unknown as ComponentType<Record<string, unknown>>;
    const TrimNode = workflowCanvasNodeTypes['video-trim'] as unknown as ComponentType<Record<string, unknown>>;
    const frame = createWorkflowNode('video-frame', { x: 0, y: 0 });
    const trim = createWorkflowNode('video-trim', { x: 0, y: 0 });

    const { rerender } = render(<FrameNode id={frame.id} data={frame.data} dragging={false} />);
    expect(screen.getByText('CLIP')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-video')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-image')).toBeInTheDocument();
    expect(screen.getByText('Last frame')).toBeInTheDocument();
    expect(screen.getByText('Free • clips up to 60 s')).toBeInTheDocument();
    // Nothing to download before a run.
    expect(screen.queryByRole('link', { name: 'Download the frame' })).not.toBeInTheDocument();

    rerender(<FrameNode id={frame.id} data={{ ...frame.data, position: 'at', atSeconds: 2.5 }} dragging={false} />);
    expect(screen.getByText('Frame at 2.5 s')).toBeInTheDocument();

    rerender(<TrimNode id={trim.id} data={{ ...trim.data, startSeconds: 1, endSeconds: 4 }} dragging={false} />);
    expect(screen.getByTestId('workflow-handle-target-video')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-video')).toBeInTheDocument();
    expect(screen.getByText('1 s → 4 s (3 s)')).toBeInTheDocument();
    rerender(<TrimNode id={trim.id} data={{ ...trim.data, startSeconds: 1.5, endSeconds: null }} dragging={false} />);
    expect(screen.getByText('From 1.5 s to the end')).toBeInTheDocument();

    // What would stop its run is said on the card, as the run check says it.
    rerender(
      <TrimNode
        id={trim.id}
        data={{
          ...trim.data,
          startSeconds: 1,
          endSeconds: 9,
          __runtime: { capabilityValidation: { issues: [{ code: 'trim-past-clip-end', message: 'The clip is 6 s long. End the trim inside it, or leave the end empty to keep the rest.' }] } },
        }}
        dragging={false}
      />,
    );
    expect(screen.getByText('The clip is 6 s long. End the trim inside it, or leave the end empty to keep the rest.')).toBeInTheDocument();
  });

  it('offers a utility step’s output for download from the account’s folder', () => {
    const FrameNode = workflowCanvasNodeTypes['video-frame'] as unknown as ComponentType<Record<string, unknown>>;
    const TrimNode = workflowCanvasNodeTypes['video-trim'] as unknown as ComponentType<Record<string, unknown>>;
    const frame = createWorkflowNode('video-frame', { x: 0, y: 0 });
    const trim = createWorkflowNode('video-trim', { x: 0, y: 0 });
    const ran = (data: Record<string, unknown>, outputUrl: string) => ({
      ...data,
      runState: { status: 'succeeded', generationId: null, outputUrl, error: null, cost: null, updatedAt: '2026-12-02T10:00:00.000Z' },
    });

    const { rerender } = render(
      <FrameNode id={frame.id} data={ran(frame.data, 'generated_images/user-1/workflow-output-run-1-frame.jpg')} dragging={false} />,
    );
    const frameLink = screen.getByRole('link', { name: 'Download the frame' });
    expect(frameLink).toHaveAttribute('href', '/api/media?bucket=generated_images&path=user-1%2Fworkflow-output-run-1-frame.jpg&download=1&filename=frame.jpg');
    expect(frameLink).toHaveAttribute('download', 'frame.jpg');
    expect(screen.getByRole('button', { name: 'Open frame' })).toBeInTheDocument();

    rerender(<TrimNode id={trim.id} data={ran(trim.data, 'generated_videos/user-1/workflow-output-run-1-trim.mp4')} dragging={false} />);
    expect(screen.getByRole('link', { name: 'Download the trimmed clip' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=user-1%2Fworkflow-output-run-1-trim.mp4&download=1&filename=trim.mp4',
    );

    // While a card is dragged nothing on it takes a click.
    rerender(<TrimNode id={trim.id} data={ran(trim.data, 'generated_videos/user-1/workflow-output-run-1-trim.mp4')} dragging />);
    expect(screen.queryByRole('link', { name: 'Download the trimmed clip' })).not.toBeInTheDocument();
  });

  it('draws a join with its four CLIP points in play order and an Add audio with a clip and a track in', () => {
    const JoinNode = workflowCanvasNodeTypes['video-join'] as unknown as ComponentType<Record<string, unknown>>;
    const AudioNode = workflowCanvasNodeTypes['video-audio'] as unknown as ComponentType<Record<string, unknown>>;
    const join = createWorkflowNode('video-join', { x: 0, y: 0 });
    const audio = createWorkflowNode('video-audio', { x: 0, y: 0 });

    const { rerender } = render(<JoinNode id={join.id} data={join.data} dragging={false} />);
    for (const point of [1, 2, 3, 4]) {
      expect(screen.getByText(`CLIP ${point}`)).toBeInTheDocument();
      expect(screen.getByTestId(`workflow-handle-target-clip-${point}`)).toBeInTheDocument();
    }
    // Top to bottom in the order they play.
    const tops = [1, 2, 3, 4].map((point) => parseFloat((screen.getByTestId(`workflow-handle-target-clip-${point}`) as HTMLElement).style.top));
    expect([...tops].sort((left, right) => left - right)).toEqual(tops);
    expect(screen.getByTestId('workflow-handle-source-video')).toBeInTheDocument();
    expect(screen.getByText('Other shapes fitted with bars')).toBeInTheDocument();
    expect(screen.getByText('Free • 2 to 4 clips, each up to 60 s')).toBeInTheDocument();
    rerender(<JoinNode id={join.id} data={{ ...join.data, fit: 'fill' }} dragging={false} />);
    expect(screen.getByText('Other shapes cropped to fill')).toBeInTheDocument();

    rerender(<AudioNode id={audio.id} data={audio.data} dragging={false} />);
    expect(screen.getByText('CLIP')).toBeInTheDocument();
    expect(screen.getByText('AUDIO')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-video')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-audio')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-video')).toBeInTheDocument();
    expect(screen.getByText('Replaces the clip’s sound • plays once • 100%')).toBeInTheDocument();
    rerender(<AudioNode id={audio.id} data={{ ...audio.data, mode: 'mix', loop: true, trackVolume: 0.6 }} dragging={false} />);
    expect(screen.getByText('Over the clip’s sound • loops • 60%')).toBeInTheDocument();

    rerender(
      <AudioNode
        id={audio.id}
        data={{ ...audio.data, __runtime: { capabilityValidation: { issues: [{ code: 'track-required', message: 'Add audio needs a track. Connect an audio output to its AUDIO point.' }] } } }}
        dragging={false}
      />,
    );
    expect(screen.getByText('Add audio needs a track. Connect an audio output to its AUDIO point.')).toBeInTheDocument();

    const ran = (data: Record<string, unknown>, outputUrl: string) => ({
      ...data,
      runState: { status: 'succeeded', generationId: null, outputUrl, error: null, cost: null, updatedAt: '2026-12-02T10:00:00.000Z' },
    });
    rerender(<JoinNode id={join.id} data={ran(join.data, 'generated_videos/user-1/workflow-output-run-1-join.mp4')} dragging={false} />);
    expect(screen.getByRole('link', { name: 'Download the joined clip' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=user-1%2Fworkflow-output-run-1-join.mp4&download=1&filename=joined.mp4',
    );
    expect(screen.getByRole('button', { name: 'Open joined clip' })).toBeInTheDocument();
    rerender(<AudioNode id={audio.id} data={ran(audio.data, 'generated_videos/user-1/workflow-output-run-1-audio.mp4')} dragging={false} />);
    expect(screen.getByRole('link', { name: 'Download the clip with its new sound' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=user-1%2Fworkflow-output-run-1-audio.mp4&download=1&filename=with-audio.mp4',
    );
  });

  it('draws a split with a clip in, BEFORE and AFTER out, where it cuts, and both parts to download', () => {
    const SplitNode = workflowCanvasNodeTypes['video-split'] as unknown as ComponentType<Record<string, unknown>>;
    const split = createWorkflowNode('video-split', { x: 0, y: 0 });

    const { rerender } = render(<SplitNode id={split.id} data={split.data} dragging={false} />);
    for (const label of ['CLIP', 'BEFORE', 'AFTER']) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-target-video')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-video')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-video-after')).toBeInTheDocument();
    expect(screen.getByText('At the scene change')).toBeInTheDocument();
    expect(screen.getByText('Free • clips up to 60 s')).toBeInTheDocument();
    rerender(<SplitNode id={split.id} data={{ ...split.data, atSeconds: 2.5 }} dragging={false} />);
    expect(screen.getByText('At the scene change, or 2.5 s')).toBeInTheDocument();
    rerender(<SplitNode id={split.id} data={{ ...split.data, cutAt: 'time', atSeconds: 2.5 }} dragging={false} />);
    expect(screen.getByText('At 2.5 s')).toBeInTheDocument();

    const ran = {
      ...split.data,
      runState: {
        status: 'succeeded', generationId: null, error: null, cost: null, updatedAt: '2026-12-02T10:00:00.000Z',
        outputUrl: 'generated_videos/user-1/workflow-output-run-1-split.mp4',
        outputs: { 'video-after': 'generated_videos/user-1/workflow-output-run-1-split-after.mp4' },
      },
    };
    rerender(<SplitNode id={split.id} data={ran} dragging={false} />);
    expect(screen.getByRole('link', { name: 'Download the part before the cut' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=user-1%2Fworkflow-output-run-1-split.mp4&download=1&filename=before.mp4',
    );
    expect(screen.getByRole('link', { name: 'Download the part after the cut' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=user-1%2Fworkflow-output-run-1-split-after.mp4&download=1&filename=after.mp4',
    );
    expect(screen.getByRole('button', { name: 'Open the part before the cut' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the part after the cut' })).toBeInTheDocument();
  });

  it('renders a typed approval checkpoint and resumes an awaiting run from the node', () => {
    const graph = createTemplateReadyStarterGraph();
    const node = graph.nodes.find((candidate) => candidate.type === 'approval-gate');
    expect(node).toBeTruthy();
    const onApprove = vi.fn();
    const ApprovalNode = workflowCanvasNodeTypes['approval-gate'] as unknown as ComponentType<Record<string, unknown>>;

    render(
      <ApprovalNode
        id={node?.id}
        data={{
          ...node?.data,
          runState: {
            ...node?.data.runState,
            status: 'awaiting_approval',
            outputUrl: 'https://example.com/pending.jpg',
          },
          __runtime: { onApprove },
        }}
        dragging={false}
      />
    );

    expect(screen.getByTestId('workflow-handle-target-image')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-handle-source-image')).toBeInTheDocument();
    expect(screen.getByText('review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /approve & continue/i }));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });
});
