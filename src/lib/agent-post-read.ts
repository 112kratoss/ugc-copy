import type { SupabaseClient } from '@supabase/supabase-js';

import { isGeneratedRecipeSetupText } from '@/lib/post-public-content';
import { isMediaPostWithoutCreation } from '@/lib/post-resource-bundles';

/**
 * A post as an agent may read it (`get_post`, and the checks before `publish_post` and
 * `delete_post`): the caller's own post in any state, or anyone's post while it is live, which is
 * what the post page itself shows. Anything else, a private post of someone else's or one taken
 * down, is answered NOT_FOUND rather than described, as the page answers it.
 */

/**
 * `link_only` is "Anyone with the link" (owner, 2026-12-02): stored `unlisted`, open to whoever
 * holds its address and on no list. It is never read as `private`: its link is live.
 */
export type AgentPostState = 'live' | 'link_only' | 'private' | 'archived' | 'hidden' | 'removed';

/** A post's stored visibility as an agent is told it. */
export type AgentPostVisibility = 'public' | 'unlisted' | 'private';

export function agentPostVisibility(visibility: string | null | undefined): AgentPostVisibility {
  return visibility === 'public' || visibility === 'unlisted' ? visibility : 'private';
}

/**
 * What a post offers beside itself, as three facts and nothing else: whether it carries a
 * resource (a creation's recipe, or the prompts, guides and links of a composed post), its price
 * in tokens, and whether it is on offer. Never what the resource holds: that is read only through
 * the paywall (`hydrateBundleRows` in `post-resource-bundles-server.ts`), which no agent tool calls.
 */
export type AgentPostResource = {
  access: 'none' | 'free' | 'paid';
  /** The price in tokens (100 tokens = $1.00); 0 for none and for free. */
  priceTokens: number;
  /** `published` while on offer, `draft` while its post is not public; null for none. */
  status: 'draft' | 'published' | null;
};

export const AGENT_POST_NO_RESOURCE: AgentPostResource = { access: 'none', priceTokens: 0, status: null };

/** What a post was made from: a creation here (still there or deleted since), files brought from elsewhere, or text alone. */
export type AgentPostSource = 'creation' | 'upload' | 'text';

export type AgentPostView = {
  postId: string;
  ownerUserId: string;
  generationId: string | null;
  source: AgentPostSource;
  /** How the post was composed: `text` for a text post, `media` or `mixed` for one with media. */
  format: string | null;
  title: string | null;
  description: string | null;
  body: string | null;
  category: string | null;
  visibility: AgentPostVisibility;
  state: AgentPostState;
  isNsfw: boolean;
  remixesAllowed: boolean;
  counts: { saves: number; comments: number; remixes: number; shares: number; views: number };
  createdAt: string | null;
  isOwn: boolean;
  resource: AgentPostResource;
};

export type AgentPostReadResult =
  | { ok: true; post: AgentPostView }
  | { ok: false; code: 'NOT_FOUND' | 'UNAVAILABLE' };

type PostRow = {
  id: string;
  user_id: string;
  generation_id: string | null;
  /** The creation whose delete unlinked the post; the database writes it. */
  deleted_generation_id?: string | null;
  source_kind?: string | null;
  post_format?: string | null;
  title: string | null;
  description: string | null;
  body: string | null;
  category: string | null;
  visibility: string | null;
  review_status: string | null;
  archived_at: string | null;
  tombstoned_at: string | null;
  is_nsfw: boolean | null;
  remixes_allowed: boolean | null;
  save_count: number | null;
  view_count?: number | null;
  comment_count: number | null;
  remix_count: number | null;
  share_count: number | null;
  created_at: string | null;
};

const POST_SELECT = 'id, user_id, generation_id, deleted_generation_id, source_kind, post_format, title, description, body, category, visibility, review_status, archived_at, tombstoned_at, is_nsfw, remixes_allowed, save_count, view_count, comment_count, remix_count, share_count, created_at';

/** The resource's row, by these four columns alone: none of them is anything it holds. */
const RESOURCE_SELECT = 'access_mode, price_usd_cents, status, retired_at';

type ResourceRow = {
  access_mode: string | null;
  price_usd_cents: number | null;
  status: string | null;
  retired_at: string | null;
};

/**
 * The three facts of a post's resource. A resource its creator removed while people held it
 * stays as a retired row and is no longer the post's. Anyone but the owner is told of one only
 * while it is on offer from a public post: a draft is the owner's business, and so is a resource
 * on a post shared by link, which is on offer to whoever holds the link (decision D5, 2026-12-04)
 * and told to no agent but its owner's (D7: agents gain nothing from link-only sharing).
 */
export function toAgentPostResource(
  row: ResourceRow | null | undefined,
  isOwn: boolean,
  postIsPublic: boolean,
): AgentPostResource {
  if (!row || row.retired_at || (row.access_mode !== 'free' && row.access_mode !== 'paid')) return AGENT_POST_NO_RESOURCE;
  const status = row.status === 'published' ? 'published' : 'draft';
  if (!isOwn && (status !== 'published' || !postIsPublic)) return AGENT_POST_NO_RESOURCE;
  const price = typeof row.price_usd_cents === 'number' && Number.isFinite(row.price_usd_cents) ? Math.max(0, row.price_usd_cents) : 0;
  return { access: row.access_mode, priceTokens: row.access_mode === 'paid' ? price : 0, status };
}

/** The state the post page's own rules give a row: removed, then archived, then hidden, then its visibility. */
export function agentPostState(row: Pick<PostRow, 'visibility' | 'review_status' | 'archived_at' | 'tombstoned_at'>): AgentPostState {
  if (row.tombstoned_at) return 'removed';
  if (row.archived_at) return 'archived';
  if (row.review_status && row.review_status !== 'visible') return 'hidden';
  const visibility = agentPostVisibility(row.visibility);
  return visibility === 'public' ? 'live' : visibility === 'unlisted' ? 'link_only' : 'private';
}

/**
 * A creation's post is one with a creation behind it, or one whose creation was deleted since
 * (the database keeps its id, and the post keeps the app as its source). Any other is text, or
 * media brought from elsewhere.
 */
export function agentPostSource(row: Pick<PostRow, 'generation_id' | 'deleted_generation_id' | 'source_kind' | 'post_format'>): AgentPostSource {
  if (row.generation_id || row.deleted_generation_id || row.source_kind === 'magicbooklet') return 'creation';
  return row.post_format === 'text' ? 'text' : 'upload';
}

function count(value: number | null): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * A caption as anyone but the post's owner may read it. A recipe published before 2026-11-03
 * keeps its settings as a caption that begins "Saved generation setup"; under a paid recipe every
 * page and feed blanks that caption (`sanitizePublicPostContent`), and so does this read. A paid
 * recipe still in draft counts: what it will sell is not told ahead of it.
 */
function captionForViewer(value: string | null, isOwn: boolean, resource: ResourceRow | null): string | null {
  const underPaidRecipe = Boolean(resource && !resource.retired_at && resource.access_mode === 'paid');
  return !isOwn && underPaidRecipe && isGeneratedRecipeSetupText(value) ? '' : value;
}

export function toAgentPostView(row: PostRow, viewerUserId: string, resource: ResourceRow | null = null): AgentPostView {
  const isOwn = row.user_id === viewerUserId;
  return {
    postId: row.id,
    ownerUserId: row.user_id,
    generationId: row.generation_id,
    source: agentPostSource(row),
    format: row.post_format ?? null,
    title: row.title,
    description: captionForViewer(row.description, isOwn, resource),
    body: captionForViewer(row.body, isOwn, resource),
    category: row.category,
    visibility: agentPostVisibility(row.visibility),
    state: agentPostState(row),
    isNsfw: row.is_nsfw === true,
    // A post with media and no creation has nothing to remix, whatever its stored switch says
    // (owner, 2026-11-17): its answer says so, as every page and the app do.
    remixesAllowed: row.remixes_allowed !== false && !isMediaPostWithoutCreation({
      generationId: row.generation_id,
      postFormat: row.post_format,
      category: row.category,
    }),
    counts: {
      saves: count(row.save_count),
      comments: count(row.comment_count),
      remixes: count(row.remix_count),
      shares: count(row.share_count),
      views: count(row.view_count ?? null),
    },
    createdAt: row.created_at,
    isOwn: row.user_id === viewerUserId,
    resource: toAgentPostResource(resource, row.user_id === viewerUserId, agentPostVisibility(row.visibility) === 'public'),
  };
}

/**
 * How many media items a post holds, for a repeat of an upload publish to hold against the files
 * it names; null where the count could not be read.
 */
export async function countPostMediaForAgent(admin: SupabaseClient, postId: string): Promise<number | null> {
  const { count, error } = await admin.from('post_media').select('id', { count: 'exact', head: true }).eq('post_id', postId);
  return error || typeof count !== 'number' ? null : count;
}

/**
 * Reads one post for an agent. The service client reads it (the authenticated Data API shows a
 * viewer only live posts), and this decides what the agent may see of it. The post's resource is
 * read as its access, price and status only.
 */
export async function readPostForAgent(
  admin: SupabaseClient,
  { postId, viewerUserId, withResource = true }: { postId: string; viewerUserId: string; withResource?: boolean },
): Promise<AgentPostReadResult> {
  const { data, error } = await admin.from('posts').select(POST_SELECT).eq('id', postId).maybeSingle();
  if (error) return { ok: false, code: 'UNAVAILABLE' };
  if (!data) return { ok: false, code: 'NOT_FOUND' };
  const row = data as PostRow;
  // Decided on the post alone, before anything of its resource is read.
  if (row.user_id !== viewerUserId && agentPostState(row) !== 'live') return { ok: false, code: 'NOT_FOUND' };
  // A caller that uses nothing of the resource (a delete) does not read it, so that read cannot fail it.
  if (!withResource) return { ok: true, post: toAgentPostView(row, viewerUserId, null) };
  const resource = await admin.from('post_resource_bundles').select(RESOURCE_SELECT).eq('post_id', postId).maybeSingle();
  if (resource.error) return { ok: false, code: 'UNAVAILABLE' };
  return { ok: true, post: toAgentPostView(row, viewerUserId, resource.data as ResourceRow | null) };
}
