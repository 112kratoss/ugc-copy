import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import {
  getMediaTemplate,
  listActiveMediaTemplatesPage,
  listOwnedMediaTemplates,
  loadCompiledDraftForTemplate,
  normalizeTemplateInputSlots,
  normalizeTemplateSlug,
  publishMediaTemplate,
  resolveOwnedTemplateAssetSource,
  resolveTemplateCatalogMediaUrl,
} from '@/lib/media-template-service';
import { MediaTemplateError } from '@/lib/media-template-types';
import {
  compileTemplateGraph,
  getTemplateStepDefinitions,
  validateAndCompileTemplateGraph,
} from '@/lib/template-graph-compiler';
import { getVideoCost } from '@/lib/models';
import {
  createCanvasEdge,
  createTemplateReadyStarterGraph,
  createWorkflowNode,
  normalizeWorkflowGraph,
  type ImageInputNodeData,
  type TextInputNodeData,
  type VideoGenerateNodeData,
} from '@/lib/workflow-canvas';

function compileStarter() {
  const graph = createTemplateReadyStarterGraph();
  const output = graph.nodes.find((node) => node.type === 'video-generate');
  if (!output) throw new Error('Starter output is missing.');
  return {
    graph,
    output,
    result: validateAndCompileTemplateGraph({
      graph,
      outputNodeId: output.id,
      canvasRevision: 3,
      catalogRevision: null,
    }),
  };
}

describe('graph media template MVP', () => {
  it('compiles the starter graph into a dynamic public manifest and private step plan', () => {
    const { result } = compileStarter();
    expect(result.validation.issues).toEqual([]);
    expect(result.validation).toMatchObject({
      valid: true,
      outputKind: 'video',
      canvasRevision: 3,
      inputSlots: [
        { key: 'person', kind: 'image', label: 'Your photo', required: true },
        { key: 'vehicle', kind: 'image', label: 'Your vehicle', required: true },
      ],
    });
    expect(result.validation.graphHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.validation.estimatedTotalCredits).toBeGreaterThan(0);
    expect(result.compiled).not.toBeNull();

    const steps = getTemplateStepDefinitions(result.compiled!);
    expect(steps.filter((step) => step.kind === 'generation')).toHaveLength(3);
    expect(steps.filter((step) => step.kind === 'approval')).toHaveLength(2);
    expect(steps.every((step) => step.nodeId && step.label)).toBe(true);
  });

  it('strips consumer media while retaining only fixed durable paths in the private snapshot', () => {
    const { graph, output } = compileStarter();
    const inputs = graph.nodes.filter((node) => node.type === 'image-input');
    const nextGraph = {
      ...graph,
      nodes: graph.nodes.map((node) => {
        if (node.id === inputs[0]?.id) {
          return {
            ...node,
            data: {
              ...(node.data as ImageInputNodeData),
              imageUrl: 'https://signed.example/person.png',
              storagePath: 'generated_images/user-1/person.png',
            },
          };
        }
        if (node.id === inputs[1]?.id) {
          return {
            ...node,
            data: {
              ...(node.data as ImageInputNodeData),
              imageUrl: 'https://signed.example/vehicle.png',
              storagePath: 'generated_images/user-1/vehicle.png',
              templateInput: {
                ...(node.data as ImageInputNodeData).templateInput,
                mode: 'fixed' as const,
              },
            },
          };
        }
        return node;
      }),
    };
    const result = validateAndCompileTemplateGraph({
      graph: nextGraph,
      outputNodeId: output.id,
      canvasRevision: 4,
    });
    expect(result.validation.issues).toEqual([]);
    expect(result.validation.valid).toBe(true);
    expect(result.validation.inputSlots.map((slot) => slot.key)).toEqual(['person']);
    const snapshotNodes = (result.compiled!.graph as unknown as {
      nodes: Array<{ id: string; data: ImageInputNodeData }>;
    }).nodes;
    expect(snapshotNodes.find((node) => node.id === inputs[0]?.id)?.data).toMatchObject({
      imageUrl: null,
      storagePath: null,
    });
    expect(snapshotNodes.find((node) => node.id === inputs[1]?.id)?.data).toMatchObject({
      imageUrl: null,
      storagePath: 'generated_images/user-1/vehicle.png',
    });
  });

  // A template run starts each step through `start_template_generation`, which
  // ties the generation to its step row. The motion and audio starts do not go
  // through it, and a template run is never given one of them to start: such a
  // node in the way of the output stops the graph compiling, and no step row is
  // planned for one either.
  it.each([
    ['motion-generate', 'video', 'reference-video'],
    ['voiceover-generate', 'audio', 'reference-audio'],
    ['sound-effects-generate', 'audio', 'reference-audio'],
  ] as const)('never plans a %s step for a template run', (kind, sourceHandle, targetHandle) => {
    const { graph, output, result: starter } = compileStarter();
    const extra = createWorkflowNode(kind, { x: 1800, y: 800 });
    const graphWithExtra = normalizeWorkflowGraph({
      ...graph,
      nodes: [...graph.nodes, extra],
      edges: [...graph.edges, createCanvasEdge(extra.id, sourceHandle, output.id, targetHandle)],
    });
    expect(graphWithExtra.edges.some((edge) => edge.source === extra.id && edge.target === output.id)).toBe(true);

    const result = validateAndCompileTemplateGraph({
      graph: graphWithExtra,
      outputNodeId: output.id,
      canvasRevision: 5,
      catalogRevision: null,
    });

    expect(result.validation.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unsupported-node', nodeId: extra.id }),
    ]));
    expect(result.validation.valid).toBe(false);
    expect(result.compiled).toBeNull();

    const planned = getTemplateStepDefinitions({
      ...starter.compiled!,
      graph: graphWithExtra as unknown as Record<string, unknown>,
    });
    expect(planned.map((step) => step.nodeId)).not.toContain(extra.id);
    expect(planned).toHaveLength(getTemplateStepDefinitions(starter.compiled!).length);
  });

  // A step's price is the hold its run takes, which the runner quotes from the pictures the
  // start sends, frames included. Vidu Q4 and Hailuo 2.3 have no run without a picture, so a
  // step given a start frame alone was refused its price and the template could not publish.
  it.each(['vidu-q4', 'hailuo-2.3'] as const)('prices a %s step given a start frame alone', (model) => {
    const photo = createWorkflowNode('image-input', { x: 0, y: 0 });
    const prompt = createWorkflowNode('text-input', { x: 0, y: 220 });
    const video = createWorkflowNode('video-generate', { x: 420, y: 100 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...photo,
          data: {
            ...(photo.data as ImageInputNodeData),
            title: 'Photo',
            templateInput: {
              mode: 'consumer',
              key: 'photo',
              label: 'Your photo',
              guidance: 'A clear, well-lit photo.',
              required: true,
            },
          },
        },
        { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'The camera pushes in slowly.' } },
        { ...video, data: { ...(video.data as VideoGenerateNodeData), model } },
      ],
      edges: [
        createCanvasEdge(prompt.id, 'text', video.id, 'prompt'),
        createCanvasEdge(photo.id, 'image', video.id, 'start-frame'),
      ],
    });
    const step = graph.nodes.find((node) => node.id === video.id)!.data as VideoGenerateNodeData;

    const result = validateAndCompileTemplateGraph({
      graph,
      outputNodeId: video.id,
      canvasRevision: 1,
      catalogRevision: null,
    });

    expect(result.validation.issues).toEqual([]);
    // The video start's own price for the run: a picture, so an image-to-video run.
    const price = getVideoCost(model, {
      mode: step.mode,
      sound: step.sound,
      durationSeconds: step.duration,
      resolution: step.resolution,
      hasReferenceImage: true,
    });
    expect(price).toBeGreaterThan(0);
    expect(result.compiled?.nodeCosts).toEqual({ [video.id]: price });
    expect(result.validation.estimatedTotalCredits).toBe(price);
  });

  it('normalizes public slots and stable listing slugs', () => {
    expect(normalizeTemplateInputSlots([
      { key: 'person', kind: 'image', label: 'Your photo', description: 'Face visible.' },
      { key: 'clip', kind: 'video', label: 'Your clip' },
      { key: 'person', kind: 'image', label: 'Duplicate' },
      { key: 'bad key', kind: 'image', label: 'Invalid' },
    ])).toEqual([
      { key: 'person', kind: 'image', label: 'Your photo', description: 'Face visible.', required: true },
      { key: 'clip', kind: 'video', label: 'Your clip', required: true },
    ]);
    expect(normalizeTemplateSlug('  My Viral Format!  ')).toBe('my-viral-format');
  });

  it('canonicalizes fixed template sources and rejects traversal, separators, and owner changes', () => {
    expect(resolveOwnedTemplateAssetSource(
      'generated_images/user-1/fixed/reference.png',
      'user-1',
      'image',
    )).toEqual({
      bucket: 'generated_images',
      objectPath: 'user-1/fixed/reference.png',
    });

    for (const maliciousPath of [
      'generated_images/user-1/../user-2/private.png',
      'generated_images/user-1/%252fuser-2/private.png',
      'generated_images/user-1/%255cuser-2/private.png',
      'generated_images/user-2/private.png',
      'generated_videos/user-1/private.mp4',
    ]) {
      expect(resolveOwnedTemplateAssetSource(maliciousPath, 'user-1', 'image')).toBeNull();
    }
  });

  it('signs catalog media only within the creator or active template-version boundary', async () => {
    const createSignedUrl = vi.fn(async (objectPath: string) => ({
      data: { signedUrl: `https://signed.example.test/${objectPath}` },
      error: null,
    }));
    const from = vi.fn(() => ({ createSignedUrl }));
    const client = { storage: { from } } as never;
    const options = {
      creatorUserId: 'creator-1',
      templateId: 'template-1',
      activeVersionId: 'version-1',
    };

    await expect(resolveTemplateCatalogMediaUrl(
      client,
      'template_assets/template-1/version-1/demo/output.mp4',
      options,
    )).resolves.toBe('https://signed.example.test/template-1/version-1/demo/output.mp4');
    expect(from).toHaveBeenCalledWith('template_assets');
    expect(createSignedUrl).toHaveBeenCalledWith(
      'template-1/version-1/demo/output.mp4',
      3600,
    );

    for (const storagePath of [
      'template_assets/template-2/version-1/private.mp4',
      'template_assets/template-1/version-2/private.mp4',
      'template_assets/template-1/version-1/%252fprivate.mp4',
      'generated_images/creator-2/private.png',
      // An outside URL saved before writes were limited to template assets.
      'https://cdn.example.com/swapped-poster.png',
    ]) {
      from.mockClear();
      createSignedUrl.mockClear();
      await expect(resolveTemplateCatalogMediaUrl(client, storagePath, options)).resolves.toBeNull();
      expect(from).not.toHaveBeenCalled();
      expect(createSignedUrl).not.toHaveBeenCalled();
    }
  });

  it('still signs the creator\'s own stored media, as a storage path and never as a link', async () => {
    const createSignedUrl = vi.fn(async (objectPath: string) => ({
      data: { signedUrl: `https://signed.example.test/${objectPath}` },
      error: null,
    }));
    const from = vi.fn(() => ({ createSignedUrl }));
    const client = { storage: { from } } as never;

    await expect(resolveTemplateCatalogMediaUrl(client, 'generated_images/creator-1/poster.png', {
      creatorUserId: 'creator-1',
      templateId: 'template-1',
      activeVersionId: 'version-1',
    })).resolves.toBe('https://signed.example.test/creator-1/poster.png');
    expect(from).toHaveBeenCalledWith('generated_images');
  });

  describe('catalog media signing', () => {
    const DAY_IN_SECONDS = 24 * 60 * 60;
    const demo = 'template-1/version-1/demo/playback.mp4';
    const poster = 'template-1/version-1/demo/poster.webp';
    const liveVideoTemplate = {
      id: 'template-1',
      slug: 'product-reveal',
      name: 'Product reveal',
      description: null,
      category: 'general',
      is_active: true,
      created_at: '2026-10-01T00:00:00.000Z',
      creator_user_id: 'creator-1',
      source_canvas_id: 'canvas-1',
      input_slots: [],
      output_kind: 'video',
      status: 'active',
      use_count: 3,
      active_version_id: 'version-1',
      draft_output_node_id: null,
      draft_catalog_revision: null,
      updated_at: '2026-10-01T00:00:00.000Z',
      video_url: `template_assets/${demo}`,
      thumbnail_url: `template_assets/${poster}`,
    };

    /** Every template read answers the one row; profiles and versions answer none. */
    function catalogClient() {
      const createSignedUrl = vi.fn(async (objectPath: string, expiresIn: number) => ({
        data: { signedUrl: `https://signed.example.test/${objectPath}?expires=${expiresIn}` },
        error: null,
      }));
      const from = (table: string) => {
        const data = table === 'templates' ? [liveVideoTemplate] : [];
        const query: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'not', 'order', 'limit', 'or', 'in']) query[method] = () => query;
        query.maybeSingle = async () => ({ data: data[0] ?? null, error: null });
        query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
        return query;
      };
      return { client: { from, storage: { from: () => ({ createSignedUrl }) } } as never, createSignedUrl };
    }

    it('lists posters only, signed for a day', async () => {
      const { client, createSignedUrl } = catalogClient();

      const page = await listActiveMediaTemplatesPage(client);

      expect(page.templates[0]).toMatchObject({
        videoUrl: null,
        thumbnailUrl: `https://signed.example.test/${poster}?expires=${DAY_IN_SECONDS}`,
      });
      expect(createSignedUrl.mock.calls).toEqual([[poster, DAY_IN_SECONDS]]);
    });

    it('lists the creator\'s own templates the same way', async () => {
      const { client, createSignedUrl } = catalogClient();

      const [template] = await listOwnedMediaTemplates(client, 'creator-1');

      expect(template).toMatchObject({ videoUrl: null, authoring: { activeVersionId: 'version-1' } });
      expect(createSignedUrl.mock.calls).toEqual([[poster, DAY_IN_SECONDS]]);
    });

    it('signs the demo and its poster for a day on the template page', async () => {
      const { client, createSignedUrl } = catalogClient();

      const template = await getMediaTemplate(client, 'product-reveal', null);

      expect(template).toMatchObject({
        videoUrl: `https://signed.example.test/${demo}?expires=${DAY_IN_SECONDS}`,
        thumbnailUrl: `https://signed.example.test/${poster}?expires=${DAY_IN_SECONDS}`,
      });
      expect(createSignedUrl).toHaveBeenCalledTimes(2);
      expect(createSignedUrl.mock.calls).toEqual(expect.arrayContaining([
        [demo, DAY_IN_SECONDS],
        [poster, DAY_IN_SECONDS],
      ]));
    });
  });

  it('ships immutable versions, atomic activation, private inputs, and private template generations', () => {
    const graphMigration = fs.readFileSync(path.join(
      process.cwd(),
      'supabase/migrations/20260711131023_graph_media_templates.sql',
    ), 'utf8');
    const privacyMigration = fs.readFileSync(path.join(
      process.cwd(),
      'supabase/migrations/20260711154500_private_template_generations.sql',
    ), 'utf8');
    const hardeningMigration = fs.readFileSync(path.join(
      process.cwd(),
      'supabase/migrations/20260711193246_harden_template_function_permissions.sql',
    ), 'utf8');

    expect(graphMigration).toContain('CREATE TABLE public.template_versions');
    expect(graphMigration).toContain('Published template versions are immutable');
    expect(graphMigration).toContain('created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL');
    expect(graphMigration).toContain("to_jsonb(NEW) - 'created_by'");
    expect(graphMigration).toContain('NEW.created_by IS NULL');
    expect(graphMigration).toContain('activate_template_version');
    expect(graphMigration).toContain('snapshot_hash');
    expect(graphMigration).toContain('template_runs_version_belongs_to_template_fkey');
    expect(graphMigration).toContain('DROP POLICY IF EXISTS "Users can upload own template inputs"');
    expect(graphMigration).not.toContain('CREATE POLICY "Users can upload own template inputs"');
    expect(graphMigration).toContain('REVOKE ALL ON TABLE public.template_runs FROM anon, authenticated');

    expect(privacyMigration).toContain('start_template_generation');
    expect(privacyMigration).toContain('prompt,');
    expect(privacyMigration).toContain("'{}'::jsonb");
    expect(privacyMigration).toContain('template_run_id IS NULL');
    expect(privacyMigration).toContain('template_run_step_id IS NULL');
    expect(privacyMigration).toContain('FROM PUBLIC');

    expect(hardeningMigration).toContain('ALTER FUNCTION public.record_template_run_success');
    expect(hardeningMigration).toContain('SECURITY INVOKER');
    expect(hardeningMigration).toContain('FROM PUBLIC, anon, authenticated');
    expect(hardeningMigration).toContain('templates_active_version_fk_idx');
    expect(hardeningMigration).toContain('template_runs_template_version_fk_idx');
  });

  it('exposes only the canonical dynamic run routes', () => {
    const root = path.join(process.cwd(), 'src/app/api/template-runs/[id]');
    expect(fs.existsSync(path.join(root, 'start/route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'steps/[stepId]/retry/route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'approval-steps/[stepId]/approve/route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'frames/route.ts'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'approve/route.ts'))).toBe(false);
  });
});

describe('moderation take-down hold', () => {
  const heldAt = '2026-10-15T09:30:00+00:00';
  const takenDown = {
    status: 409,
    code: 'TEMPLATE_TAKEN_DOWN',
    message: 'This template was taken down by moderation and cannot be republished.',
  };

  /**
   * A creator's template with its workflow and a successful test run of it.
   * Reads are recorded by table; Storage keeps what the publish copies.
   */
  function templateFixture(options: {
    heldAt?: string | null;
    live?: boolean;
    activationError?: Record<string, unknown>;
  } = {}) {
    const userId = randomUUID();
    const templateId = randomUUID();
    const canvasId = randomUUID();
    const runId = randomUUID();
    const graph = createTemplateReadyStarterGraph();
    const output = graph.nodes.find((node) => node.type === 'image-generate');
    if (!output) throw new Error('Starter output is missing.');
    const compiled = compileTemplateGraph({ graph, outputNodeId: output.id, canvasRevision: 3, catalogRevision: null });
    const rows: Record<string, unknown> = {
      templates: {
        id: templateId,
        name: 'Neon portrait',
        description: null,
        video_url: null,
        thumbnail_url: null,
        category: 'general',
        is_active: Boolean(options.live),
        created_at: '2026-10-01T00:00:00.000Z',
        creator_user_id: userId,
        slug: 'neon-portrait',
        source_canvas_id: canvasId,
        input_slots: [],
        output_kind: 'image',
        status: options.live ? 'active' : 'disabled',
        use_count: 4,
        active_version_id: options.live ? randomUUID() : null,
        draft_output_node_id: output.id,
        draft_catalog_revision: null,
        updated_at: '2026-10-15T09:30:00.000Z',
        moderation_disabled_at: options.heldAt ?? null,
      },
      workflow_canvases: { id: canvasId, user_id: userId, title: 'Neon portrait', graph, revision: 3 },
      template_runs: {
        id: runId,
        template_id: templateId,
        user_id: userId,
        status: 'succeeded',
        is_test: true,
        graph_hash: compiled.graphHash,
        source_canvas_revision: 3,
        catalog_revision: null,
        result_url: `generated_images/${userId}/demo.png`,
      },
    };
    const reads: string[] = [];
    const objects = new Map<string, Blob>();
    const rpc = vi.fn(async () => (options.activationError
      ? { data: null, error: options.activationError, status: 400 }
      : { data: { version_id: randomUUID(), inserted: true }, error: null, status: 200 }));
    const client = {
      from(table: string) {
        reads.push(table);
        const row = rows[table] ?? null;
        const query: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'not', 'order', 'limit', 'or', 'update']) query[method] = () => query;
        query.maybeSingle = async () => ({ data: row, error: null });
        query.single = async () => ({ data: row, error: null });
        query.then = (resolve: (value: unknown) => unknown) => (
          Promise.resolve({ data: row ? [row] : [], error: null }).then(resolve)
        );
        return query;
      },
      rpc,
      storage: {
        from: (bucket: string) => ({
          download: async () => ({ data: new Blob(['fixture-image'], { type: 'image/png' }), error: null }),
          upload: async (key: string, blob: Blob) => {
            objects.set(`${bucket}/${key}`, blob);
            return { error: null };
          },
          remove: async (keys: string[]) => {
            keys.forEach((key) => objects.delete(`${bucket}/${key}`));
            return { error: null };
          },
          createSignedUrl: async (objectPath: string) => ({
            data: { signedUrl: `https://signed.example.test/${objectPath}` },
            error: null,
          }),
        }),
      },
    } as unknown as SupabaseClient;
    const publishBody = {
      rightsConfirmed: true,
      expectedRevision: 3,
      graphHash: compiled.graphHash,
      testRunId: runId,
      outputNodeId: output.id,
    };
    return { client, userId, templateId, reads, objects, rpc, publishBody };
  }

  it('refuses to publish a template moderation took down, before it reads the workflow or copies anything', async () => {
    const fixture = templateFixture({ heldAt });

    const publish = publishMediaTemplate(fixture.client, fixture.userId, fixture.templateId, fixture.publishBody);

    await expect(publish).rejects.toBeInstanceOf(MediaTemplateError);
    await expect(publish).rejects.toMatchObject(takenDown);
    expect(fixture.reads).toEqual(['templates']);
    expect(fixture.rpc).not.toHaveBeenCalled();
    expect(fixture.objects.size).toBe(0);
  });

  it('answers a take-down that lands mid-publish with the same 409, and removes what the publish copied', async () => {
    const fixture = templateFixture({
      activationError: {
        message: takenDown.message,
        code: 'P0001',
        details: null,
        hint: 'TEMPLATE_TAKEN_DOWN',
      },
    });

    await expect(publishMediaTemplate(fixture.client, fixture.userId, fixture.templateId, fixture.publishBody))
      .rejects.toMatchObject(takenDown);
    // The check before the copy let this one through: the hold arrived later.
    expect(fixture.reads).toEqual(expect.arrayContaining(['workflow_canvases', 'template_runs']));
    expect(fixture.rpc).toHaveBeenCalledWith('activate_template_version', expect.objectContaining({
      p_template_id: fixture.templateId,
      p_creator_id: fixture.userId,
    }));
    expect(fixture.objects.size).toBe(0);
  });

  // Owner, 2026-11-30 (`post-content-moderation`): a template shows to everyone. Its words are
  // what is read; its example is not screened (owner, 2026-12-04).
  it('refuses a template whose name or description OpenAI rates sexual, or could not check, before anything is copied', async () => {
    for (const [verdict, status] of [
      [{ sexual: true, minors: false, checked: true, configured: true }, 400],
      [{ sexual: false, minors: false, checked: false, configured: true }, 503],
    ] as const) {
      const fixture = templateFixture();
      const checkContent = vi.fn(async () => verdict);
      await expect(publishMediaTemplate(fixture.client, fixture.userId, fixture.templateId, fixture.publishBody, { checkContent }))
        .rejects.toMatchObject({ status });
      expect(checkContent).toHaveBeenCalledWith(expect.objectContaining({ texts: expect.any(Array) }));
      expect(checkContent).not.toHaveBeenCalledWith(expect.objectContaining({ media: expect.anything() }));
      expect(fixture.rpc).not.toHaveBeenCalled();
      expect(fixture.objects.size).toBe(0);
    }
  });

  it('passes any other activation refusal through unchanged', async () => {
    const fixture = templateFixture({
      activationError: { message: 'Template not found', code: 'P0001', details: null, hint: null },
    });

    const publish = publishMediaTemplate(fixture.client, fixture.userId, fixture.templateId, fixture.publishBody);

    await expect(publish).rejects.not.toBeInstanceOf(MediaTemplateError);
    await expect(publish).rejects.toMatchObject({ message: 'Template not found', code: 'P0001' });
    expect(fixture.objects.size).toBe(0);
  });

  it('refuses a test run of a template moderation took down, and still prepares one for a template it left alone', async () => {
    const held = templateFixture({ heldAt });
    const disabledByItsCreator = templateFixture();

    await expect(loadCompiledDraftForTemplate({
      client: held.client,
      templateId: held.templateId,
      userId: held.userId,
      body: {},
    })).rejects.toMatchObject(takenDown);
    expect(held.reads).toEqual(['templates']);

    const draft = await loadCompiledDraftForTemplate({
      client: disabledByItsCreator.client,
      templateId: disabledByItsCreator.templateId,
      userId: disabledByItsCreator.userId,
      body: {},
    });
    expect(draft.template.id).toBe(disabledByItsCreator.templateId);
    expect(disabledByItsCreator.reads).toContain('workflow_canvases');
  });

  it('tells the creator when moderation took their template down; a visitor reads no hold', async () => {
    const held = templateFixture({ heldAt });
    const live = templateFixture({ live: true });

    await expect(getMediaTemplate(held.client, held.templateId, held.userId))
      .resolves.toMatchObject({ status: 'disabled', moderationDisabledAt: heldAt });
    const [owned] = await listOwnedMediaTemplates(held.client, held.userId);
    expect(owned).toMatchObject({ status: 'disabled', moderationDisabledAt: heldAt });

    await expect(getMediaTemplate(live.client, live.templateId, null))
      .resolves.toMatchObject({ status: 'active', moderationDisabledAt: null });
  });
});
