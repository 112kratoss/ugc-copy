# Link-only sharing: "Anyone with the link" can view and remix

Status 2026-12-03: built on branch `link-only-sharing`, pushed as PR 1020 on the owner's word ("Push and open PR"),
reviewed once and its findings fixed or answered (section 6); not merged. The owner accepted D1 to D8 as recommended ("Accept all eight") and then said "Start building"; D9 was built
as yes, as said before the start. D5 is not built (section 6). What was built, what differs from this plan and what
is left is section 6; sections 1 to 5 are the plan as it was written.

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

## 6. Build log (2026-12-02)

Branch `link-only-sharing`, worktree `.claude/worktrees/link-only-sharing`. Pushed on the owner's word
(2026-12-02, "Push and open PR") as PR 1020. Not merged, nothing published. The review and its answers are at
the end of this section.

### Built

| Commit | What |
|---|---|
| `b99579780` | Migration `20261202162302_link_only_posts.sql`: the store-as-private trigger is dropped, the remix credit and the remix ledger take a link-only source (D9: counted, creator told). The four normalisers store `unlisted` as asked. pgTAP `link_only_posts.test.sql` replaces `unlisted_posts_stored_private.test.sql`. |
| `452053f52` | The remix gate (`resolveRemixAccess`): a signed-in link holder may remix a link-only post named by its post id; a creation id alone answers not found. `source-generation.ts` and `generation-input-media-import.ts` ask the same gate. |
| `b3fd5c81b` | `link-only-posts-stay-out-of-lists.test.ts`: every read that names `unlisted` names the post by its id. Content-check tests per service. |
| `d4c29a06d` | Web: the visibility menu's third choice, Studio's "Share link", the "Link only" badge and filter, Remix on a link-only post page, the paid-terms rule on the page. |
| `63d9636d2` | E2E `tests/e2e/link-only-sharing.spec.ts` (four tests). `useAnchoredMenu` now opens above its trigger where it would run off the window's bottom. |
| `a4ea91e63` | App: three choices in the menu, the picker, the composer sheet and the lifecycle copy; "Share link" under Creation to post (`lib/creation-share-link.ts`), which publishes link-only and opens the share sheet; a link mark on the rail and the profile card. |
| `4b084e8fa` | `publishGeneration.sharedByLink` in `contracts/mobile-api-v1.json`, read by both suites; the contract rule file. |

### Where the build differs from the plan

- **D5 is not built.** `sync_post_resource_bundle_exposure` publishes a recipe only while its post is public, so a
  link-only post's paid recipe is a draft and cannot be unlocked from the link. Changing that trigger needs proof
  that marketplace listings stay public-only, so it is a phase of its own. Until then a link-only post whose
  creation's remix terms are paid, or that remixes a paid recipe, is view-only for link holders:
  `paidTermsCloseRemix` in `remix-access.ts`, asked by the gate, the web post page and the app's read of one post.
- **The page address follows the post-id rule too.** `getPostReferenceForShowcaseId` resolves a creation id to a
  post only for a public post, so `/showcase/<creation id>` never opens a link-only post.
- **Shown versus listed.** A link-only post is held to the checks of a post on show (content check, safety words)
  and to none of the listing rules (handle and name, public-post quality, recipe title length, the remix-terms
  refusal, the sold-bundle freeze), which wait until it goes public.
- **Step 3's `post-remixes-service.ts:86` was not a leak.** That read is of the parent post; the remixes it lists
  are public-only already. Nothing changed there.
- **The web composer has no third submit button.** Link-only is reached from the visibility menu and from Share
  link; the app composer's visibility sheet offers all three.
- **Share link is not offered for a template's result**, on either client: it is posted from its run.
- **A fault found on the way:** the three-choice menu ran off the bottom of a 720 px window, and scrolling closes
  it, so choices two and three could not be reached. Fixed in `useAnchoredMenu` (`anchoredMenuTop`), pinned by a
  unit test and by `toBeInViewport` in the E2E spec.

### Known limits

- The web post page is rendered for no viewer, so the creator of a link-only post whose remix is closed by paid
  terms sees no Remix on their own post page. They can still restore it from Studio.
- Agents' `publish_post` makes no link-only post (D7). Since the review an agent reads one as `link_only` and can
  make it public or private.
- **A run start is asked by the creation, not the post.** The remix entry points (`/api/remix-source`,
  `/api/showcase/remix`) and the page address answer a link-only post only to its post id, as planned. A start
  request carries only `sourceGenerationId`, so the start gate and the two imports it runs ask by the creation
  (`linkOnlyAccess: 'creation-id'`). The creation's id is told only by the post, to whoever holds the link, and no
  public payload carries it (the owner library strips `source_generation_id`, and a remix handed a creator's
  inputs is told an input's creation only while that creation is public), so it is the link at one remove.
  What it does not follow is a link the creator ended by deleting the post and sharing the creation again: an
  earlier holder who kept the creation id could still start a credited run from it. Closing that means a
  `sourcePostId` on the three start routes, both creators and the contract; not built.
- **Installed apps before the OTA read a link-only post as private.** Their visibility menu shows Private ticked
  with the link live, and an edit saved from their composer sends `private` and ends the link. The app's half
  ships as an OTA straight after the web release, which is when this ends for every 0.1.9 and 0.1.10 install.
- **Share link on a one-tap template's result** says "anyone can open and remix". The link opens, and the post
  offers the template; it offers no Remix of the result, as on a public post. Neither client's library says a
  creation is such a result, so the words are not narrowed.

### Local gate (2026-12-02 22:50 to 23:49, at `4b084e8fa`)

`.agents/skills/local-checks/scripts/run.sh --e2e`: web test, lint, typecheck, typecheck:scripts, typecheck:tests
and the perf self-tests passed; mobile test and typecheck passed. The E2E suite ended 511 passed, 2 failed,
2 skipped in 52.6 minutes. Both failures were the dev server going away mid-run, not an assertion:
`link-only-sharing.spec.ts:272` (`net::ERR_CONNECTION_REFUSED` on its `page.goto`) and
`public-pages-polish.spec.ts:217` (a 45 s `page.goto` timeout on `/models/wan-2-7`). Both passed when run alone
straight after (2 passed, 57.9 s). The branch was then rebased onto `origin/main` `cb346c5c3` (#1018, app only, no
file in common), and the app's suite and typecheck passed on the combined tree (563 files, 8,827 tests).

### CI and review (PR 1020, 2026-12-03)

First CI run: the migration replay and `link_only_posts.test.sql` passed; two older pgTAP files still pinned
"unlisted is stored private" (`generation_exposure_follows_post.test.sql` test 8, `owner_profile_counts.test.sql`
tests 10, 18, 19 and 52 to 54) and were brought to the stored-as-asked rule.

A fresh-context review (one reviewer, the owner's standing word of 2026-11-04) found no list or paywall leak and
seven gaps:

| # | Finding | Outcome |
|---|---|---|
| 1 | The agent tools read a link-only post as private: `publish_post` with `visibility: private` answered "already published (private) … Nothing was changed" with the link open. | Fixed. `agent-post-read.ts` has the state `link_only` and the visibility `unlisted`; a repeat that asks for private or public changes it, and the unchanged answer says how to end the link. |
| 2 | Installed apps from before the OTA show Private for a link-only post, and their composer's save ends the link. | Answered: a known limit above, closed by the OTA that follows the web release. |
| 3 | A run start accepts a creation id alone, against this plan's step 2. | Answered: a known limit above. The plan's sentence holds for the remix entry points and the page address, not for a start. |
| 4 | A refused link-only source failed the run (400) where a public source's refusal starts an ordinary run. | Fixed in `source-generation.ts`: a creation with a link-only post is a source as a public one is. Only a creation with no link-only post answers 400. |
| 5 | The list guard matched one spelling of a filter. | Fixed: `link-only-posts-stay-out-of-lists.test.ts` reads every filter on `visibility` and names the three files whose filter is not `public` or `private` alone. |
| 6 | pgTAP never moved a public post to link-only, nor read one as a client role. | Answered: both are proven in `generation_exposure_follows_post.test.sql` (section 3) and `client_rls_boundaries.test.sql` (no client grant on either table); the link-only file now says so. |
| 7 | A stale comment in `post-update-service.ts` ("moved to private by any save"). | Fixed. |

The reviewer's two open questions: `getShowcaseFeedItemById` has no `review_status` filter in its query, and the
row is dropped by `resolvePostRowsToFeedItems` (`visibleRows`), as before this branch; and Share link on a one-tap
template's result is the last known limit above.

The same reviewer read the fixes (`8c09a24d1..389d1bb4e`): findings 1, 4, 5 and 7 hold, nothing new broken in the
start gate or the agent paths, and one more way a link-only creation's id was told, which finding 3's answer had
missed. A remix handed a creator's inputs (shared for remix, or through a bought recipe) was given the id of the
creation an input came from, and that creation can be one shared by link; a run started from the id is counted on
its post and its creator is told, with nothing of the post handed over. Fixed: `toRemixerInputMedia` drops the id
wherever the input has its kept copy (the remix reads the copy by its path), and for a run from before inputs were
kept, whose input has only that id, `remix-source-server.ts` tells it only while that creation is public, which is
also the only time a start can read it. So the id of a creation that is not public reaches nobody but its owner
and whoever holds its post's link.

Local gate on the fixes (2026-12-03 01:18 to 01:23, the working tree that became `72f973a60`): web test, lint,
typecheck, typecheck:scripts, typecheck:tests, the perf self-tests, mobile test and mobile typecheck all passed.
The gate passed again on the re-review's fix (01:33 to 01:38, every step). E2E was not run again locally; CI's two
shards run it.

### Max review (2026-12-03, on the owner's "Start max review")

`/code-review max 1020` in a fresh session: ten finders, a verify and a sweep. Its report is kept whole in
`archive/link-only-sharing-2026-12/pr-1020-max-review-2026-12-03.md`. No leak into any list was found. The 15
findings, each fixed or answered (tests first):

| # | Finding | Outcome |
|---|---|---|
| 1 | A mature link-only post could be remixed past the adult reveal. | Fixed: `resolveRemixAccess` refuses a mature link-only post for every purpose, and the post read says its Remix is closed (`isLinkOnlyPostRemixClosed`). |
| 2 | A creation archived by its creator or removed by an operator stayed remixable behind its link-only post. | Fixed: the gate reads the creation (`archived_at`, `moderation_removed_at`) and refuses both; a read that fails throws. |
| 3 | "Share link" rewrote a post the creation already had. | Fixed: the request carries `onlyIfUnposted`; an existing post is answered 409 `CREATION_ALREADY_POSTED` with its id, its stored visibility and its link where it is on show, and nothing is written. Both clients hand out that link. |
| 4 | Save was offered on a link-only post and always refused (404). | Fixed: the web page, the web reel and the app offer no Save on one, except to take back a save made while the post was public. |
| 5 | A link-only creation's shared input files can be copied with the creation id and owner id. | Answered: the accepted limit of the run start (asked by the creation, not the post) reaches the input import too. Make private closes it; it stays open only to a former link holder after the post is deleted and the same creation shared by link again. Closing it is `sourcePostId` on the start routes, both creators and the contract: the owner's open decision. |
| 6 | The Saved list kept a post that went link-only. | Fixed: Saved reads public posts only. The save stays and shows again when the post is public. |
| 7 | Recipe copies a Remix hands over were refused at Generate. | Fixed: `generation-reference-copy-import.ts` asks the gate as a reuse by creation id. |
| 8 | Android: Share link put an untitled creation's whole prompt in the share message. | Fixed: the sheet is given the link alone (`creationShareLinkSheetContent`). |
| 9 | An agent's repeat `publish_post` that changes visibility turned input sharing off. | Fixed: a visibility-only republish keeps the creation's stored `share_input_media_for_remix`; a composer's request still says. |
| 10 | The migration drops a live trigger on `posts` under ACCESS EXCLUSIVE with no note. | Answered: the migration now carries "Deployment:" and "Locks:" notes (5 s lock timeout; it fails with nothing applied). A pass-through function would take no table lock and leave a trigger named for a rule that is gone; the drop was kept. |
| 11 | A retried create answers a request for public with a link-only post, as success. | Answered and pinned: a replay never changes the stored post and answers the visibility the post has, which both composers report and open the post by (`createPost.sharedByLink` in the contract). |
| 12 | (older) A signed-out reader's post JSON stays edge-cached about 6 minutes after Make private. | Fixed for link-only posts: `/api/showcase/posts/<id>` answers one `private, no-store` to every reader. Public to private keeps the 6 minutes. |
| 13 | (older) "Posted a remix of your post" is sent about a post made private since. | Answered, unchanged: it tells the post's own creator of a public post made from theirs. |
| 14 | Raw or wrong visibility words. | Fixed: the app's profile tiles ("Link-only post", "Link only", a link mark where the lock was), the web profile cards, the composer's published banner and the seller page. `/admin` keeps the stored word. |
| 15 | The mobile contract pinned no link-only answers. | Fixed: `getShowcasePost.responseVariants.sharedByLink`, `createPost.sharedByLink`, `updatePost.sharedByLink` and `visibilityValues` on `getOwnerPost` and `listOwnerPosts`, each held by both suites. |

Lower findings. Fixed: the app's Share link held its double-press guard only until the request ended; the app
composer reached by Share and saved as link only opened no share sheet; stale words in two comments, the design
guide, `get_post`'s description, `AGENTS.md` and `.claude/rules/e2e.md` (the applied migration `20261123153250`
is not edited); the database checks the deleted test had (the NSFW revision on a visibility change, the create
RPC over an existing post) and a media read of a link-only post (`private_post_media.test.sql`), which only CI
runs. Answered, unchanged: every Share link expires the cached pages, as any save of a post that is not listed
does (cost only); a free recipe's prompt on a link-only post is read as a free draft's on a public post is;
`/marketplace/<recipe id>` redirects to the post and carries no more than its link; a transient gate error fails
the input import before the bought-recipe path (retryable; the rule for public creations already); and the
sweep's one candidate, a save that names no visibility on a stored link-only post being checked as public (the
race rule of 2026-11-17; both composers and the agent layer always name one).

Local gate on the fixes, after merging `origin/main` `90c38d784` (2026-12-03 09:09 to 09:21, at `b6af7df65`): lint,
typecheck, typecheck:scripts, typecheck:tests, the perf self-tests and mobile typecheck passed; web test failed one
test of 21,260 and mobile test two of 8,950, all three tests that had not been told of this round's changes (two
pinned the Share link request without `onlyIfUnposted`; the share-sheet guard asks every `Share.share` for
`shareLinkContent` at the call site). Fixed, and run again: those files, the whole app suite (569 files, 8,950
tests) and `tsc` pass. E2E: `link-only-sharing.spec.ts` and `post-visibility-public-identity.spec.ts`, 8 of 8 on
Playwright's own server (the first now expects `onlyIfUnposted`). The whole E2E suite and the database tests
(three new assertions) are CI's.

Choices made in these fixes that the owner has not decided in words: no Save on a link-only post; the Saved list
public-only; a mature link-only post closed to remix; Share link answering the link of a post already on show.

### Not yet done

- No device check of the app half (Android first, then iPhone): it needs this server change live. It now also
  covers the max review's app changes: no Save on a link-only post, the link mark on profile tiles, the share
  sheet from the composer for a post saved as link only, and Share link on a creation that already has a post.
- The owner's open decision: `sourcePostId` at the run start and the input import (finding 5 above).
- Merge, the live check with two accounts, the OTA (after the web release), each on the owner's word, and this
  file's move to `docs/archive/`.
- D5 as a phase of its own.

Evidence: `archive/link-only-sharing-2026-12/` beside the repository (screenshots and the local gate's logs).
