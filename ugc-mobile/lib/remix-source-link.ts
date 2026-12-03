/**
 * A post id as a link carries one. Any app or page can open the app's link, and
 * the id goes into a path (the post's read, the post route), where '..' would
 * still climb a level.
 */
const POST_ID = /^[\w-]+$/;

/** The remix source's post id, when it is one the row may read or open; null otherwise. */
export function remixSourcePostId(postId: string | null | undefined): string | null {
  const id = postId?.trim();
  return id && POST_ID.test(id) ? id : null;
}

/**
 * What a run started from a remix adds to its start request: the post the remix was opened
 * from, as `sourcePostId`, beside the creation it names (`sourceGenerationId`). The server asks
 * for it when the original is shared by link only ("Anyone with the link"), where the post id is
 * what the link holds; for a public original it changes nothing. A remix draft is kept under its
 * route's post and creation (`remixDraftScope`), so a draft reopened later is read back under the
 * same post id and sends it again. Nothing is added for a run that is not a remix, or for a
 * creator's own unposted creation, which has no post. The website's creators apply the same rule
 * (`remixSourcePostField` in `src/lib/remix-source-client.ts`).
 */
export function remixSourcePostField(
  generationId: string | null | undefined,
  postId: string | null | undefined,
): { sourcePostId?: string } {
  const id = remixSourcePostId(postId);
  return generationId?.trim() && id ? { sourcePostId: id } : {};
}

/**
 * Where a tap on a remix's source row goes: the source post, through the post route, which
 * opens a picture or a clip in the reel and keeps a text post on its own page, as every other
 * post link in the app does. The web's creators open the original in their preview from the
 * same notice (`StudioRemixOriginalThumb`). Null for a remix with no post behind it, a
 * creator's own unposted creation, which has nowhere to open.
 */
export function remixSourcePostHref(postId: string | null | undefined): string | null {
  const id = remixSourcePostId(postId);
  return id ? `/post/${encodeURIComponent(id)}` : null;
}
