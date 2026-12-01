import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PresetSummary } from '../../ugc-mobile/lib/preset-policy/preset-policy';

const mocks = vi.hoisted(() => ({
  getPresetForRoute: vi.fn(),
  listPresetsForRoute: vi.fn(),
  readPresetRow: vi.fn(),
  getServerAuthState: vi.fn(),
  logBackendError: vi.fn(),
}));

vi.mock('@/lib/generation-preset-service', () => ({
  getPresetForRoute: mocks.getPresetForRoute,
  listPresetsForRoute: mocks.listPresetsForRoute,
}));
vi.mock('@/lib/generation-preset-store', () => ({ readPresetRow: mocks.readPresetRow }));
vi.mock('@/lib/supabase-server', () => ({ getServerAuthState: mocks.getServerAuthState }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: mocks.logBackendError }));

const PRESET = { slug: 'cosplay-transition', version: 3, staged: false } as PresetSummary;
const ROW = { id: 'preset-1', slug: 'cosplay-transition', status: 'live' };

/**
 * The page read and the refusal class from one fresh copy of the modules: the read keeps its
 * answers for a request (React's `cache`), and a refusal made from another copy is not its class.
 */
async function fresh() {
  vi.resetModules();
  const [{ loadPresetPage, loadLivePresets }, { PresetRequestError }] = await Promise.all([
    import('@/lib/generation-preset-pages'),
    import('@/lib/generation-preset-run'),
  ]);
  return {
    loadPresetPage,
    loadLivePresets,
    notFound: () => new PresetRequestError('This template is not available.', 404, 'PRESET_NOT_FOUND'),
  };
}

async function load(slug: string, version: string | null = null) {
  return (await fresh()).loadPresetPage(slug, version);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getServerAuthState.mockResolvedValue({ session: null });
  mocks.readPresetRow.mockResolvedValue(ROW);
});

describe('a one-tap template\'s page read', () => {
  it('draws a live template for everyone without asking for the session', async () => {
    mocks.getPresetForRoute.mockResolvedValue({ preset: PRESET });
    await expect(load('cosplay-transition')).resolves.toEqual({ kind: 'preset', preset: PRESET });
    expect(mocks.getPresetForRoute).toHaveBeenCalledWith(expect.objectContaining({ viewer: { platform: 'web', userId: null }, requestedVersion: null }));
    expect(mocks.getServerAuthState).not.toHaveBeenCalled();
  });

  // #992's review: every canvas template's page paid a session read and two preset reads.
  it('leaves an address no preset holds to the canvas template after one row read, with no session', async () => {
    mocks.readPresetRow.mockResolvedValue(null);
    await expect(load('some-canvas-template')).resolves.toEqual({ kind: 'none' });
    expect(mocks.getPresetForRoute).not.toHaveBeenCalled();
    expect(mocks.getServerAuthState).not.toHaveBeenCalled();
  });

  it('asks for the session only for a preset with no live version, and draws none for a visitor', async () => {
    const { loadPresetPage, notFound } = await fresh();
    mocks.getPresetForRoute.mockRejectedValue(notFound());
    await expect(loadPresetPage('cosplay-transition', null)).resolves.toEqual({ kind: 'none' });
    expect(mocks.getServerAuthState).toHaveBeenCalledTimes(1);
    expect(mocks.getPresetForRoute).toHaveBeenCalledTimes(1);
  });

  it('shows a tester the staged version they ask for', async () => {
    mocks.getServerAuthState.mockResolvedValue({ session: { user: { id: 'tester-1' } } });
    mocks.getPresetForRoute.mockResolvedValue({ preset: { ...PRESET, version: 4, staged: true } });
    await expect(load('cosplay-transition', '4')).resolves.toMatchObject({ kind: 'preset', preset: { version: 4, staged: true } });
    expect(mocks.getPresetForRoute).toHaveBeenCalledTimes(1);
    expect(mocks.getPresetForRoute).toHaveBeenCalledWith(expect.objectContaining({ viewer: { platform: 'web', userId: 'tester-1' }, requestedVersion: 4 }));
  });

  // #992's review: a shared test link 404'd for a signed-out visitor.
  it('shows a signed-out visitor at a tester\'s address the live version', async () => {
    mocks.getPresetForRoute.mockResolvedValue({ preset: PRESET });
    await expect(load('cosplay-transition', '4')).resolves.toEqual({ kind: 'preset', preset: PRESET });
    expect(mocks.getPresetForRoute).toHaveBeenCalledTimes(1);
    expect(mocks.getPresetForRoute).toHaveBeenCalledWith(expect.objectContaining({ viewer: { platform: 'web', userId: null }, requestedVersion: null }));
  });

  it('says nothing of a template a read could not answer, and never asks for an address that cannot be one', async () => {
    mocks.getPresetForRoute.mockRejectedValue(new Error('connection refused'));
    await expect(load('cosplay-transition')).resolves.toEqual({ kind: 'unread' });
    expect(mocks.logBackendError).toHaveBeenCalledWith('template_page_preset_read_failed', expect.anything());

    mocks.readPresetRow.mockRejectedValue(new Error('connection refused'));
    await expect(load('cosplay-transition')).resolves.toEqual({ kind: 'unread' });

    mocks.readPresetRow.mockClear();
    await expect(load('Not_A_Slug')).resolves.toEqual({ kind: 'none' });
    await expect(load('8a60820c-8d43-4e10-9260-a8331added9f')).resolves.toEqual({ kind: 'none' });
    expect(mocks.readPresetRow).not.toHaveBeenCalled();
  });

  it('lists the live templates for the catalog, and null (not none) when the read fails', async () => {
    mocks.listPresetsForRoute.mockResolvedValueOnce({ presets: [PRESET] });
    await expect((await fresh()).loadLivePresets()).resolves.toEqual([PRESET]);

    mocks.listPresetsForRoute.mockRejectedValueOnce(new Error('down'));
    await expect((await fresh()).loadLivePresets()).resolves.toBeNull();
  });
});
