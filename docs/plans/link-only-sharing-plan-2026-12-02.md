# Link-only sharing: "Anyone with the link" can view and remix

Status 2026-12-02: plan only, nothing is built. The owner accepted D1 to D8 as recommended ("Accept all eight",
2026-12-02). D9 is open. The build has not been asked for.

## 1. What this is

A creator shares a creation without publishing it to Explore or the feed. Anyone holding the link can open
the post page, and a signed-in person can remix it.

The stored value is the existing `unlisted` visibility. It was dropped on 2026-10-17 (decision 12, PR #469,
production held 0 unlisted posts). Only writing it was removed: the CHECK constraint still allows it and every
read still handles it. This plan brings the write back and opens remix to it.

### What already works for an `unlisted` post (read from the code, not yet re-proven)

| Area | Where | State |
|---|---|---|
| Post page by id, web and app | `public-posts.ts:160`, `showcase-feed.ts:2085` | reads `public` or `unlisted` |
| Media files (private buckets, signed URLs) | the access function in migration `20261030151942`, line 504 | allows `unlisted` |
| Feeds, creator profile, sitemap | `.eq('visibility','public')` readers, `sitemap-entries.ts:114` | leave it out |
| Comments | `ShowcaseReelViewer.tsx:1085`, `immersive-preview-view-model.ts:690` | off |
| Content check on a post that is shown | `showcase-publish-service.ts:717`, `post-publish-service.ts:582`, `post-update-service.ts:1834` | runs for anything not `private` |
| Creation's `is_public` flag | `sync_generation_exposure_with_post` | stays `false` for `unlisted` |
| App share action | `immersive-preview-view-model.ts:845` | already accepts `unlisted` |
| Studio filter and counts | `creation-workspace.ts:648`, `contracts/mobile-api-v1.json:104` | already carry `unlisted` |

Correction to the feasibility answer: the content check does not need building. It already runs for every
post that is not private. It needs tests that hold it there.

### What blocks it today

1. A database trigger and four server functions rewrite `unlisted` to `private`.
2. The remix gate refuses any post that is not `public`, and three places refuse on `generations.is_public`.
3. Neither composer offers the option, and an unposted creation has no share action.

## 2. Decisions for the owner

| # | Question | Recommendation |
|---|---|---|
| D1 | Name in the product | "Anyone with the link" (the stored value stays `unlisted`) |
| D2 | May link holders remix? | Yes, under the post's existing "Allow remixes" switch |
| D3 | One-tap "Share link" on an unposted creation | Yes: it makes a link-only post with the suggested title from `post-publish-policy` |
| D4 | Comments on a link-only post | Stay off, as today |
| D5 | A paid recipe on a link-only post | Unlockable from the link, never listed in the marketplace (what `seller-recipes.ts` already calls `unlisted`) |
| D6 | What a remix's credit says of a link-only original | The existing rule: no link, no title, "Original by @A" stays |
| D7 | Agents (`publish_post`) | Out of scope: stays `public` or `private` |
| D8 | View and share-visit counts | Stay public-only, as today |
| D9 (open) | Does a remix of a link-only post count on it and alert its creator? | Yes: the creator shared the link and wants to know. Needs the ledger trigger changed (section 5) |

D1 to D8: accepted by the owner as recommended, 2026-12-02.

## 3. Build steps

### Step 1. Store `unlisted` again (server)

- New migration: drop trigger `a_posts_store_unlisted_as_private` and its function. The old migration is not edited.
  A `*-migration.test.ts` for it, and the pgTAP file that pins the trigger is rewritten.
- Stop rewriting in the four normalisers: `post-creation-submission-service.ts:311`, `post-create-route-service.ts:203`,
  `showcase-publish-service.ts:302`, `post-update-service.ts:430`.
- Installed builds that still send `unlisted` get a real link-only post from then on. That is what they asked for.

### Step 2. Open remix to a link-only post (the security-sensitive step)

- `resolveRemixAccess` (`remix-access.ts`): a non-owner is allowed when the post is `public` **or** `unlisted`,
  not archived, visible to moderation and the creator's own. For `public` the `is_public` flag is still required.
- For a link-only post the caller must name the post id (`requestedPostId`), so a creation id alone is never enough:
  the link is the secret.
- The same predicate replaces the bare `is_public` checks in `source-generation.ts:65,81` and
  `generation-input-media-import.ts:163`. One exported function, three callers.
- `generations.is_public` stays `false` for link-only posts. The Data API policy `USING (is_public = true)` and the
  public lists depend on it.
- Unchanged: guests cannot remix someone else's creation, a block refuses, a paid recipe needs its unlock,
  template and preset results are not remixed.

### Step 3. Hold the leaks shut (tests first, fixes where one fails)

- Not in: feeds, Home shelves, search and typeahead, related posts, creator profile, sitemap, the marketplace.
- `post-remixes-service.ts:86` lists a post's remixes with `public` or `unlisted`. A link-only remix must not show on
  a public original's page: narrow it to `public`.
- The post page of a link-only post carries `noindex`.
- The content check: one test per service that a post going link-only is read, covered when sexual, refused for minors.
- Uploaded media on a link-only post reads through the private path (public copies sync only for `public`,
  `post-lifecycle-service.ts:354`): confirm in E2E.

### Step 4. Web

- `PostVisibilityMenu.tsx`: a third option, "Anyone with the link", hint "Not in Explore or the feed. People with
  the link can view and remix."
- `NewPostClient.tsx` `getComposerVisibility`, `post-lifecycle-policy.ts:83` (confirm label), the "Unlisted" badge
  in `ShowcaseDetailBody.tsx:538`.
- Studio (`creations/page.tsx`): "Share link" on an unposted creation (D3), then copy the link.
- The Remix button on a link-only post page for a signed-in viewer.

### Step 5. App (OTA, after the web release is live)

- `post-new-view-model.ts` (`PostComposerVisibility`) and `app/post/new.tsx`: the third option.
- `immersive-preview-view-model.ts`: "Share link" for an unposted creation (D3).
- `app/post/[id].tsx` and the reel: Remix on a link-only post.
- Android first on the S24, iPhone batched.

### Step 6. Contracts and tests

- `contracts/mobile-api-v1.json` and the operations contract: `unlisted` as a stored and answered value again.
- About 14 web tests pin "unlisted is stored as private" and flip (`posts-route`, `showcase-publish-service`,
  `post-creation-submission-service`, `new-post-client`, `remix-source-route` and others), plus the app's.
- New E2E spec: owner makes a link-only post; a second account opens the link and remixes; signed out, the page
  opens and Remix asks for sign-in; the post is in no feed, search or profile.

### Step 7. Review and ship

- Local gate, then a `max` review: the diff touches route admission and a migration.
- Web merge and release, a live check on production with two accounts, then the OTA on the owner's word.
- Record in `archive/` and this plan moves to `docs/archive/` with a status line.

## 4. Limits the feature keeps

- Anyone holding the link can forward it. Revoking is setting the post to private; the link then answers not found.
- Viewing works signed out. Remixing needs an account.
- A link-only post is user content shown to others, so the report control and moderation apply as on a public post.

## 5. Checked after the plan was written (2026-12-02, read from the code)

- **Post id on the remix routes: the rule in step 2 holds.** Both clients send `postId` to `/api/remix-source`
  when they came from a post (`remix-source-client.ts:176`, `ugc-mobile/lib/api-client.ts:1884`), and
  `POST /api/showcase/remix` takes a post id or a creation id (`showcase-remix-route-adapter-service.ts:62`).
  A link-only post answers only to its post id; a bare creation id answers not found.
- **Remix count and the creator's alert are public-only today.** The ledger row behind "@B remixed your post" exists
  only once a trigger has attributed the output to a public source post (`completed-remix-notification.ts:79`), and
  "posted a remix" is sent only for a public remix post (`isPostOpenToEveryone`, `post-remix-credit.ts:61`). So a
  remix of a link-only post counts nowhere and alerts nobody unless the trigger changes: decision D9. If yes, step 2
  gains a second migration for that trigger.
- **Link previews work and the page is not indexed.** `generateMetadata` in `src/app/showcase/[id]/page.tsx` sets
  `noIndex` through `isShowcaseDetailIndexable` and still resolves the Open Graph image, so a pasted link shows its
  picture. Step 3's `noindex` item is a test, not a build.
