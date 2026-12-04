# Link-only sharing: "Anyone with the link" can view and remix

Status 2026-12-03: built on branch `link-only-sharing`, pushed as PR 1020 on the owner's word ("Push and open PR"),
reviewed twice and its findings fixed or answered (section 6); merged 2026-12-03 on the owner's word ("Merge PR
1020") as squash commit `16f3d76a5`. The owner accepted D1 to D8 as recommended ("Accept all eight") and then said "Start building"; D9 was built
as yes, as said before the start. D5 was left unbuilt then and was built on 2026-12-04 on branch
`link-only-paid-recipe`, committed locally and not pushed (section 6, "D5: a recipe on a link-only post"). What was built, what differs from this plan and what
is left is section 6; sections 1 to 5 are the plan as it was written. A follow-up of 2026-12-03, on branch
`link-only-source-post-id`, has a run start name its post (section 6, "Follow-up: a run start names its post").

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

- **D5 is not built.** (Built on 2026-12-04; the section "D5: a recipe on a link-only post" below replaces this
  bullet.) `sync_post_resource_bundle_exposure` publishes a recipe only while its post is public, so a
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
- **A run start was asked by the creation, not the post** (closed by the follow-up of 2026-12-03, below: a start
  now names its post). As PR 1020 shipped it: the remix entry points (`/api/remix-source`,
  `/api/showcase/remix`) and the page address answer a link-only post only to its post id, as planned. A start
  request carried only `sourceGenerationId`, so the start gate and the two imports it runs asked by the creation
  (`linkOnlyAccess: 'creation-id'`). The creation's id is told only by the post, to whoever holds the link, and no
  public payload carries it (the owner library strips `source_generation_id`, and a remix handed a creator's
  inputs is told an input's creation only while that creation is public), so it is the link at one remove.
  What it did not follow is a link the creator ended by deleting the post and sharing the creation again.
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
| 3 | A run start accepts a creation id alone, against this plan's step 2. | Answered: a known limit above. The plan's sentence holds for the remix entry points and the page address, not for a start. Closed by the follow-up of 2026-12-03 (below): a start names its post. |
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
| 5 | A link-only creation's shared input files can be copied with the creation id and owner id. | Answered: the accepted limit of the run start (asked by the creation, not the post) reaches the input import too. Make private closes it; it stays open only to a former link holder after the post is deleted and the same creation shared by link again. Closing it is `sourcePostId` on the start routes, both creators and the contract: the owner's open decision. **Closed in the follow-up of 2026-12-03 (below):** the start and both input imports ask by the post id the request names. |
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
- ~~The owner's open decision: `sourcePostId` at the run start and the input import (finding 5 above).~~ Decided
  and built on 2026-12-03 as a follow-up PR (section below); it lands before the app's OTA.
- Merge, the live check with two accounts, the OTA (after the web release), each on the owner's word, and this
  file's move to `docs/archive/`.
- ~~D5 as a phase of its own.~~ Built on 2026-12-04, not pushed (the D5 section below).

### Follow-up: a run start names its post (2026-12-03)

The owner's open decision from the max review (finding 5, and the "asked by the creation" limit above), decided
the same day: "i dont want to keep the work waiting .so i think we can proceed", and "you can start new session if
need". Built on branch `link-only-source-post-id`, cut from `link-only-sharing` at `d2516c66a`, as a small PR of
its own that lands before the app's OTA. PR 1020 merged as it was (squash commit `16f3d76a5`, 2026-12-03), and
the branch was then rebased onto `origin/main` at that commit, so it carries this follow-up's commits alone and
its PR is based on `main`.

**Rule.** A run started from a remix sends `sourcePostId`, the post the remix was opened from, beside
`sourceGenerationId`. For an original shared by link the start, its remix credit and both input imports (the
shared inputs and the original's own result) ask by that post id: it must be the post the creation is shared by
now. No post id, another post's id, or the id of a link its creator has ended all answer 400 in the one sentence
a private or missing original gets (`SOURCE_NOT_FOUND`), so the answer does not say whether the creation exists.
A public original is unchanged with or without the field, the owner is never refused, and a guest is treated as
before.

**Built.**

- Server: `readSourcePostId` (a uuid or nothing) on the unified start and the three per-kind start services;
  `resolveSourceGenerationId` compares it with the creation's link-only post before the gate is asked;
  `resolveRemixAccess` takes `sourcePostId`, which opens only a link-only post it names and says nothing of a
  public one. The imports run inside the start request, so the one body field serves all three and no stored
  record was needed. `linkOnlyAccess: 'creation-id'` is gone from the start and both input imports. One caller
  keeps asking by the creation, renamed `'purchase'`: the recipe-copy reuse (`generation-reference-copy-import.ts`),
  which hands nothing over without the viewer's purchase row and may have no post to name (max review finding 7).
- Website: the three creators add it from their URL's `remixPost` (`remixSourcePostField` in
  `remix-source-client.ts`). Every way into a remix of someone else's post already carried `remixPost`: the post
  page and the reel through `POST /api/showcase/remix`'s redirect, Home's shelf and "Start from a post", the
  sign-in return, and the top-up's way back. Studio's Remix of the creator's own creation has no post and needs
  none.
- App: the creator adds it from the route its remix session is opened by (`remixSourcePostField` in
  `ugc-mobile/lib/remix-source-link.ts`, at Generate in `media-creation-screen.tsx`). Every app entry builds that
  route through `getNativeRemixCreateHref`, which carries `remixPost`: the reel and Home (`showcaseRemixCreateHref`,
  `launchShowcaseRemix`), the profile grid, Home's shelf, a deep link (`app/create/[tool].tsx`) and the way back
  from sign-in (`creatorReturnPath`). A saved remix draft is stored under its post and creation
  (`remixDraftScope`), so a reopened one is read back under the same route and sends the same post id; a start
  kept for a retry replays its stored request, post id included.
- Contract: `startGeneration.sharedByLink` (the request with `sourcePostId`, and the refusal), read by both
  suites. The three per-kind entries say only that a start there is retired (410) and reads nothing.

**An installed app from before this change** sends no `sourcePostId`, so its remix of a post shared by link is
refused at Generate. It shows the server's sentence as sent: "We can’t start from this original. It may be
private or deleted. If it was shared with you by link, open the link at magicbooklet.com to remix it." (Until
the review of PR 1024 it ended "or update the app and try again"; that clause went, see the review below.)
Nothing is held or charged. Its remixes of public posts are unchanged. This lasts from
the web release of this change until the OTA that carries the app's half.

**Where it differs from the brief, and choices the owner has not decided in words.**

- A link holder who names the right post but whose remix the gate refuses (remixes switched off, a block, the
  post archived or held, a mature post, a creation withdrawn) still gets an ordinary run with no credit and no
  files, as for a public original (finding 4 of PR 1020's first review, kept); a paid recipe's buyer still
  gets 409. Only a start that does not name the current post answers 400.
- One sentence for every original that cannot be started from, written for the old app's case as well.
- A run carrying a file of a second link-only original (a different post than the one it names) is refused that
  file. Runs of workflows, templates and agents send no `sourcePostId`, so they take no credit and no files from
  a link-only original; public originals are unchanged for them.

**Tests** (each new case failed before its change): the gate, the start and both imports for a former link
holder (refused), the current one (passes), a public original with and without the field, the owner and a guest
(`remix-access`, `source-generation`, `generation-input-media-import`, `generation-services`, the four start
services, the unified route); the website's helper and its three creators; the app's helper, a rendered Generate
from a fresh remix and from a reopened saved remix; both contract suites; and an E2E case in
`link-only-sharing.spec.ts`: Remix on the link-only post page, then Generate in the image creator, whose start
names the creation and the post.

**Local gate** (2026-12-03 12:19 to 12:35, on `e24de8146` plus this section's commit): lint, typecheck,
typecheck:scripts, typecheck:tests, the perf self-tests, the app suite (569 files, 8,954 tests) and the app's
typecheck passed. The web suite failed one test of 21,286, `generate-image-route.test.ts`, which pinned the old
refusal's words ("Source generation"); brought to the new sentence and the whole web suite run again: 1,485
files, 21,286 tests passed, none failed. E2E `link-only-sharing.spec.ts`: 5 of 5 on Playwright's own server.

**Local gate after the rebase onto main** (2026-12-03, on `16f3d76a5` plus this follow-up's four commits; main
also holds #1022, an app-only change): every step passed. Web suite 1,485 files, 21,286 tests; lint; typecheck,
typecheck:scripts and typecheck:tests; the perf self-tests; the app suite 569 files, 8,991 tests; the app's
typecheck. E2E `link-only-sharing.spec.ts`: 5 of 5.

**Not verified.** The app's half on a device: what it changes is the body of a Generate request, and the dev
clients hold a real account on production, where a Generate spends credits, so it is proven by the app's
rendered screen tests only and joins the device check above once the server change is live. pgTAP and the
migration replay were not run (Docker is down on this Mac); this change has no migration. The whole E2E suite
is CI's.

**Pushed and reviewed.** Pushed 2026-12-03 on the owner's word ("Push and open PR") as PR 1024, based on `main`,
head `405b3ff35`; CI passed there. Reviewed the same day by one reviewer in a fresh session (`/code-review high
1024`, the owner's standing single-reviewer rule): no security gap, five gaps that do not block. Its report is
`pr-1024-review-2026-12-03.md` in the archive folder. Outcomes:

| # | Finding | Outcome |
|---|---|---|
| 1 | The refusal ended "or update the app and try again": the server is live at merge and the app's half ships later by OTA, so an installed app was pointed at an update that does not exist yet, and an app takes an OTA by itself | Fixed: the sentence ends at the website (`SOURCE_NOT_FOUND`, the contract's literal, the words above). `source-generation.test.ts` pins the sentence and that it names no app and no update |
| 2 | The main start path's pass-through of `sourcePostId` was held by no test at `generation-services.ts:4825` (the catalog start) and `unified-generation-start-service.ts:756`, `:879`, `:928` (the image, video and motion starts) | Fixed with tests, each seen to fail with its line removed: `generation-services.test.ts` "copies a catalog run’s remixed input under the post the start names", and `unified-generation-start-service.test.ts` "hands the catalog / image / video / motion start the post the run names". Checked the same way and already held: `generation-services.ts:1663`, `:1669`, `:2431`, `:2958`, `:4530` (the remix-input tests of the image, video and motion starts and of `resolveGenerationMediaSource`), the unified start's `:721`, `:985`, `:1045`, and both lines of `generation-input-media-import.ts`. Found by the same check and fixed: the pricing resolve (`:995`) was held only against a missing field, now against a wrong value too ("measures a motion run’s clip under the post the run names"); and the source check of the three per-kind start services (retired routes) was held by nothing, so their "validates source access" tests now start from a creation shared by link |
| 3 | `linkOnlyAccess: 'purchase'` was kept to its one caller by a comment | Fixed: `link-only-purchase-access-guard.test.ts` fails when any file under `src/` but the gate and `generation-reference-copy-import.ts` names the option (so none can pass it by a variable either), when `'purchase'` is passed anywhere else or more than once, when the gate's default stops being `'post-id'`, and when the one caller answers "entitled" ahead of its purchase read. Seen to fail for each of the four |
| 4 | An agent's `create_media` has no field for the post, so an agent's remix of a link-only original is refused | Answered, no code: agents are out of scope for link-only sharing (the owner's D7) and the start fails closed. With fix 1 the sentence an agent is told no longer mentions the app. Workflow and template steps name no post either and are lent no link-only file |
| 5 | A holder of the current link whose remix the gate refuses (a mature, archived or held post, remixes off, a block, or a guest) starts an ordinary run with no credit and no files, where a start that names no post answers 400 | Answered, no code: it is the standing rule for public originals too (a refused remix starts as an ordinary run, except for a holder of the paid recipe), so link-only posts follow it, and nothing of the original is handed over. **A choice the owner has not been asked about for link-only posts** |

**Local gate after the review's fixes** (2026-12-03 16:10 to 16:16): every step passed. Web suite 1,486 files,
21,297 tests; lint; typecheck, typecheck:scripts and typecheck:tests; the perf self-tests; the app suite 569
files, 8,991 tests; the app's typecheck. E2E `link-only-sharing.spec.ts`: 5 of 5. The fixes are one commit after
`405b3ff35`; the app's half is still unchecked on a device, as above.

Evidence: `archive/link-only-sharing-2026-12/` beside the repository (screenshots and the local gate's logs).

### D5: a recipe on a link-only post (2026-12-04)

D5 was accepted on 2026-12-02 ("Accept all eight") and left unbuilt; on 2026-12-04 the owner said of it "build it
in new session then". Branch `link-only-paid-recipe`, cut from `origin/main` `d2dc5d3cc`. This note was written
before the code; "Built" below it is the record.

#### Design

**How the recipe becomes purchasable without becoming listed.** A recipe has one switch, `status`: `published`
is "on offer from its post". Until now the database allowed `published` only on a public post. D5 allows it on a
link-only post too, and nothing else about selling changes: the seven functions that take money or record a sale
(`unlock_post_resource_bundle_with_credits`, `unlock_free_post_resource_bundle`,
`get_post_resource_bundle_cash_quote`, `record_post_resource_bundle_cash_order`, `create_mobile_purchase_intent`,
`complete_mobile_post_resource_purchase`, `complete_mobile_purchase`) ask only for `published` and are not
touched. A new status ("link only") was the other way; it would have meant editing all seven and every reader of
the status, for no rule the post's own visibility does not already carry.

"Listed" was never the status alone. Every list asks for a public post as well, each in its own query (the table
below), so a recipe published on a link-only post is on offer and in no list. The work is to prove that for each
read, and to open the one read a link holder needs.

- Migration (new): `validate_post_resource_bundle_write` takes `published` on a `public` or `unlisted` post;
  `sync_post_resource_bundle_exposure` keeps a recipe on offer while its post is public or link-only and not
  archived, applies the listing check only on the way to public, and keeps the marketplace asset unlisted off a
  public post; `apply_post_resource_bundle_mutation` (the small locking wrapper, not the long function under it)
  puts a recipe saved on a link-only post on offer. No stored row is rewritten.
- The paywall stays app code. `getPostResourceBundleDetailByPostId` reads a recipe's post with the public scope
  for anyone who neither owns nor bought it, so a link-only recipe answers nothing. It gains one option, off by
  default, that a caller sets only when its own request named the post id: the post page, `/api/posts/<id>/
  resource-bundle`, and the three buy paths (through `isPostResourceBundleBuyWithheld`). The marketplace's detail
  route reaches the same read by a recipe id and does not set it, so a link-only recipe answers only to its post
  id, as the post does. What an unpurchased reader gets is `hydrateBundleRows`'s allowlist, unchanged.
- The remix gate needs no new rule: `resolveRemixAccess` already reaches a link-only post by its post id and asks
  for the unlock of a `published` recipe. The creation's inputs a bought recipe hands over are held back by the
  creation's `is_public`, which a link-only post never has; that third gate learns the link-only case (post on
  show by link, not mature, creation not archived or removed), as the remix gate did in PR 1020.

**Every read of published recipes, and why each stays public-only.**

| Read | Why a link-only recipe is not in it |
|---|---|
| `refresh_marketplace_bundle_listings` (the marketplace's table) | `listable` asks `posts.visibility = 'public'` |
| `list_marketplace_resource_bundles`, `search_recipes_corrected_query` | read `listings.listable` only |
| `refresh_marketplace_bundle_search_documents`, `rebuild_search_terms` | a document is searched, and its words suggested, only through `listable` |
| `search_public_posts`, `search_blended_posts` ("has a recipe") | over `post_search_documents`, written for public posts only (`refresh_post_search_documents`) |
| `list_showcase_top_sales_post_ids` | `posts.visibility = 'public'` |
| `get_creator_profile_stats` (a profile's recipe count) | its `visible_posts` are public |
| `get_public_post_resource_bundle_summaries` (a card's recipe chip) | answers for post ids the caller already chose; every feed, grid and search chooses public posts. The read of one post by id (`getShowcasePostById`) is the link itself |
| `getMarketplaceResourceListFallback`, `loadSellerRecipeCandidates` | hydrate with the public post scope and drop a recipe with no post |
| `/api/marketplace/resources/<id>` (detail by recipe id) | does not set the by-post-id option, so the public scope answers nothing |
| `posts-server.ts` summaries, `countGenerationRecipeReferenceItemsByPostId` | keyed by the page's own post ids |
| Sitemap, profile grids, Saved, feeds | list posts, public only (PR 1020's `link-only-posts-stay-out-of-lists.test.ts`) |
| The Data API | `post_resource_bundles` grants nothing to `anon` or `authenticated` |
| Agent tools (`get_post`, `publish_post`) | `toAgentPostResource` tells another account of a recipe only on a public post; no tool makes a link-only post or buys anything |
| Seller views (`getSellerPostResourceBundleDashboard`, Studio) | the creator's own rows only; marked "Link only" |
| `list_mobile_store_product_provisioning_gaps` | an operator's report of paid recipes on offer; a link-only one belongs in it |

**What happens on each visibility change.**

| Move | Recipe | Buyers |
|---|---|---|
| Private → link-only, or a recipe saved on a link-only post | on offer from the link; not listed; no listing check | none yet |
| Public → link-only | stays on offer; leaves the marketplace and search at once | keep it |
| Link-only → public | the listing rules apply now. Passes: listed. Fails: the save is refused with the listing's message, whether or not anyone holds the recipe, so the post stays link-only and keeps selling until fixed (review of PR 1031, finding 1; before it a failing recipe nobody held went to a draft without a word). A recipe that is already a draft is not graded, as on a private post. The trigger's demotion to a draft is the backstop for a write that reaches the table past both services | keep it |
| Link-only → Private, or the post archived (the link deleted) | draft: new sales stop | keep what they bought, as buyers of a retired recipe do |
| Private → public | as today | as today |
| Moderation hides the post | as today: the recipe is drafted, and the reads ask `review_status = 'visible'` | as today |

#### Choices made for the owner (not the owner's words)

Each follows the brief's product rules or the standing word of 2026-12-03 ("go with the recomended or standard
solutions").

1. A buyer keeps what they bought when the post goes Private or is archived; new sales stop while it is not on
   show.
2. A link-only recipe is in no marketplace, search, storefront, feed or sitemap. Its creator sees it in the seller
   page, Studio and the app's seller dashboard, marked link-only.
3. A sale through a link is an ordinary sale: same price rules, earnings, payout accounting, purchase records and
   refunds. No money function changes.
4. A version of someone's paid recipe shared by link is remixable only through a live paid recipe on its own
   post, as on a public post.
5. A mature link-only post stays closed to remix. Its recipe reads as a mature public post's does: after the
   adult reveal, and its unlock hands over no inputs.
6. A free recipe on a link-only post is on offer too (claimed by the Remix tap, as on a public post). Before D5
   it read as a draft.
7. The listing rules (title length, preview, handle and name) wait until the post goes public; on a link-only
   post only the write rules hold (a paid price of 10 tokens or more in steps of 10). Going public with a recipe
   on offer that fails them is refused with the listing's message, held by anyone or not (changed in the review of
   PR 1031: the first build let an unsold one through and left it a draft).
8. A recipe saved on a link-only post before D5 stays a draft until its post's next save or visibility change:
   the migration rewrites no recipe row (a standing guard, `composer-prompt-boilerplate.test.ts`, refuses one that
   does, for the revision and sold-content triggers such a write fires). Link-only posts are two days old, so
   these are few; putting them on offer in one pass is a production write for the owner to ask for.
9. Agents gain nothing: another account's link-only post reads as carrying no resource.
10. A link-only save that carries a recipe, free or paid, is held to the remix recipe terms a public save is held
    to (a version of someone's paid recipe is offered at no less than the original's price, never for free). Before
    D5 a link-only save was held to none, because its recipe was a draft; now it is on offer. A link-only save with
    no recipe is still held to nothing: it is view-only where the terms are paid, as before.

#### Built (2026-12-04, branch `link-only-paid-recipe`, seven commits on `d2dc5d3cc`, nothing pushed)

`afb4700b2` this note · `8cb74303c` the migration and its tests · `f2157bbdd` the server and both clients ·
`dbf959e73` the detail read's tests and the reach guard · `522e0c921` the E2E spec · `ccbad7d87` the contract · `9bb1e9b8d` the new tests' types (from the gate).

- **Migration** `supabase/migrations/20261203195625_link_only_recipes.sql`: the three functions the design names,
  each differing from its last definition by the link-only rule alone (`link-only-recipes-migration.test.ts` holds
  that, and that no money, sale or list function is in it). pgTAP: `supabase/tests/database/link_only_recipes.test.sql`
  (37 checks); `post_resource_bundle_exposure_sync.test.sql` had one assertion that an unlisted post keeps its
  recipe a draft, changed to "stays on offer". No stored row is written.
- **The read** (`src/lib/post-resource-bundles-server.ts`): `getPostResourceBundleDetailByPostId` takes
  `reachedByPostId` (off by default). With it, and for a reader who neither owns nor bought the recipe, the post is
  read by `readPostOnShowByLink`: that one post id, `visibility in (public, unlisted)`, not archived, visible in
  review. It is the module's only query for an unlisted post, and every fallback under it is the public one. What
  comes back is hydrated with the public presentation, so the allowlist is the one a public post's visitor gets.
  Set by `public-posts.ts` (the post page), `post-resource-bundle-route-service.ts` (`GET
  /api/posts/<id>/resource-bundle`) and `marketplace-viewer-filter.ts` (`isPostResourceBundleBuyWithheld`, the check
  the order, credit-unlock and free-unlock services run), and by nothing else:
  `link-only-recipe-reach-guard.test.ts` names those callers and fails for a fourth.
- **The recipe route** answers a link-only recipe `private, no-store` to a visitor too (`sharedByLink` on the
  service's result), as the post's own read does.
- **Saved inputs**: the third gate of `passesGenerationRecipeInputGates` takes a link-only post whose creation
  still lends its inputs (`linkOnlyCreationLendsInputs` in `remix-access.ts`: not mature, creation not archived or
  removed), for someone who holds the recipe.
- **Agents**: `toAgentPostResource` tells another account of a recipe only on a public post.
- **Seller views**: web `seller-recipes.ts` has a state `link-only` ("Link only · not in the marketplace") that
  counts as on sale; the app's seller dashboard reads "Published · Link only" and raises no "Needs work" for it.
- **Composer words** (`ugc-mobile/lib/post-publish-policy/post-visibility.ts`, read by both composers):
  `LINK_ONLY_RECIPE_NOTICE`, "People with the link can unlock this recipe. It stays out of the marketplace."; the
  private wording now ends "until the post is public or shared by link"; the app's success line for a link-only
  post with a recipe says its recipe can be unlocked from the link.
- **Saves** (`showcase-publish-service.ts`, `post-update-service.ts`): choice 10. `post-lifecycle-policy.ts` (web
  and app copies) reads a link-only recipe as on offer.
- **Contract**: `getPostResourceBundle.responseVariants.sharedByLink` in `contracts/mobile-api-v1.json`, read by
  both suites. The app reaches a link-only recipe as it reaches any recipe with no listing: the read by recipe id
  answers 404 and its client falls back to the post's route (`getMarketplaceResourceDetail` in
  `ugc-mobile/lib/api-client.ts`, unchanged). `.claude/rules/web-mobile-contract.md` says the new rule.
- **Not touched**: the files of PR 1028 (`link-only-followups`), the seven money functions, every list function,
  `hydrateBundleRows`'s allowlist, the MCP tools (an agent makes public or private posts only, so "a resource is
  on offer only while its post is public" stays what its tools say).

#### Proof that the lists stay public-only

- SQL: `link-only-recipes-migration.test.ts` reads the newest definition of `refresh_marketplace_bundle_listings`,
  `list_showcase_top_sales_post_ids`, `refresh_post_search_documents` and `get_creator_profile_stats` and fails if
  one stops asking for a public post, and holds `list_marketplace_resource_bundles` to `listings.listable`. The
  pgTAP file asserts it on rows: a published link-only recipe is not `listable`, not in the marketplace list or
  the top-sales ids, not counted in the profile's stats, and its asset is `unlisted`. (Search is held by the
  migration test alone: the search documents are written for public posts only.)
- App code: `link-only-posts-stay-out-of-lists.test.ts` (PR 1020's guard over every visibility filter in `src`)
  now allows the recipe module's one read; `link-only-recipe-reach-guard.test.ts` holds that read to the link scope
  and the scope to the three callers. `post-resource-bundles-server.test.ts` ("a recipe on a post shared by link"):
  an unpurchased link holder's answer has the same keys as a public post's visitor's and none of the sold fields,
  with or without a session; nothing without `reachedByPostId`; nothing on a private, archived, hidden or flagged
  post, nor for a draft; a buyer keeps it after the post goes private.
- `marketplace-list-public-read-rules-migration.test.ts` still pins the loader's public line, unchanged.

#### What was run, and what was not

- **Run**: the local gate (`.agents/skills/local-checks/scripts/run.sh --e2e`, by the `test-runner` agent) at
  `ccbad7d87`, 2026-12-04 01:58 to 03:17. Web vitest: 1,488 files and 21,351 tests passed (80 files skipped, the
  database ones among them). Lint, typecheck, typecheck:scripts and the perf self-tests: green. Mobile: 572 files,
  9,054 tests passed, typecheck green. **typecheck:tests failed** on two of this branch's new tests (three calls
  of the route service without `countryCode`; a spread that lost a row's type): fixed in `9bb1e9b8d`, after which
  `npm run typecheck:tests` exits 0 and the two files' 195 tests pass. **Playwright: 514 passed, 2 skipped, 5
  failed** in the 1.2-hour run: `app-shell-sidebar.spec.ts:26`, `blocked-users.spec.ts:74`,
  `create-video-omni-id-before-script.spec.ts:51`, `kling-o3-named-subjects.spec.ts:241` and
  `typed-mention-handles.spec.ts:244` (a `page.goto` timeout, `ERR_EMPTY_RESPONSE` on `/create-video`, lists that
  never filled), none on a page this branch changes. Those five files rerun alone, once: 20 passed. All 7 of
  `link-only-sharing.spec.ts` passed in the full run. The whole gate was not run again after `9bb1e9b8d`, a change
  to two test files only. Summary and the failing logs: `archive/link-only-sharing-2026-12/d5/gate-*`.
- Playwright, `tests/e2e/link-only-sharing.spec.ts`: 7 passed alone (2026-12-04 01:58), the two new ones among
  them: a visitor's page of a link-only post with a paid recipe draws the recipe at $9.00 · 900 credits, the locked
  "Remix · 900 credits", "Use 900 credits", the Link only mark and `noindex`, and neither the server's HTML nor the
  page holds the prompt; the recipe route answers 200, `private, no-store`, `resources: null`. Screenshot:
  `archive/link-only-sharing-2026-12/d5/web-link-only-post-paid-recipe-visitor.jpg`.
- **SQL, not on the real schema**: Docker is down on the dev Mac, so `supabase db reset --local` and `supabase test
  db` were not run. The three functions were loaded into a throwaway Homebrew Postgres 18.3 over a stub of the
  tables they touch and exercised with 26 checks, all passing (`archive/link-only-sharing-2026-12/d5/harness_*`).
  The pgTAP file and the migration's replay are first run for real by CI's migration job. **Unverified until then.**
- **App half, not on a device**: the seller dashboard's line, the composer's notice and success message, and the
  unlock from a link-only post's page in the app are covered by vitest and the contract only. The app's post page
  hides nothing for a link-only post in code read here, but no simulator or phone drew it.
- **No purchase was made anywhere**: no order, credit unlock or free claim ran against any database. The buy
  paths were covered by their services' tests with the detail read mocked; since the review of PR 1031 (below)
  each also runs through the real check and read.
- **No live check**: nothing is pushed, merged or deployed. The migration applies before the code (its header says
  so); a recipe saved on a link-only post before the release stays a draft until its post's next save (choice 8).
- **Review**: a max review (paywall, purchases, a migration), started by the hub session after this report.

#### Merged with main (2026-12-04, merge commit `2e49c8886`)

The owner said "Yes, push D5" in the hub session on 2026-12-04 (relayed; the hub pushes and opens the PR, this
session does neither). Main had moved to `fb60e4dd4` (PR 1029, the creation publish logic lifted out of the app's
composer; PR 1027; PR 1030, the creator's publish card), so `origin/main` was merged in first, as a merge commit.

- **One conflict**, `ugc-mobile/app/post/new.tsx`: main replaced the composer's inline words for "a post was made"
  with `describeNewPostSaved` (`ugc-mobile/lib/creation-publish.ts`), which the creator's publish card says too.
  The composer keeps main's call, and D5's words moved into the lifted function: a post shared by link with a
  recipe says "Anyone with the link can open it and unlock its recipe.", and a private post's recipe "stays a draft
  until the post is public or shared by link". So the publish card says them as well. New test: "what is said once a
  new post is made" in `ugc-mobile/__tests__/creation-publish.test.ts`. `ugc-mobile/lib/post-new-view-model.ts`
  merged by itself (main only exported a function there).
- **Run on `2e49c8886`**: the five app test files around the composer and the card, 722 tests passed; the local
  gate without E2E, all green (web vitest 1,488 files and 21,351 tests passed, 80 files skipped; lint; typecheck,
  typecheck:scripts, typecheck:tests; perf self-tests; mobile 577 files and 9,178 tests; mobile typecheck);
  `tests/e2e/link-only-sharing.spec.ts` alone, 7 passed. The full E2E suite was not run again on the merge.
- **Trial merge with PR 1028** (`origin/link-only-followups`, `a26afb162`, not kept and not merged here): no
  conflict. The two branches both change `src/lib/post-update-service.ts`, `src/lib/showcase-publish-service.ts`
  and their two test files, in different places. On the merged tree, in a throwaway checkout: those two test files
  and `post-content-moderation.test.ts`, 319 tests passed, and `typecheck` and `typecheck:tests` exit 0. Whichever
  merges second needs no hand resolution as the two stand today.
- Still not verified: pgTAP and the migration replay (Docker), the app on a device, any purchase, any live check.

#### Review of PR 1031 (2026-12-04, one reviewer at `high`, head `1232e3885`)

Pushed by the hub as PR 1031 on the owner's "Yes, push D5"; CI on `1232e3885` passed every job, the migration
replay and this section's pgTAP file included (their first real run). The review found nothing that blocks a merge:
three low findings and a test gap (full text: `archive/link-only-sharing-2026-12/pr-1031-review-2026-12-04.md`).
Fixed or answered on the branch in three commits, not pushed by this session:

| # | Finding | What changed |
|---|---|---|
| 1 | Link-only → public took an unsold recipe that fails the listing rules off sale without a word: both saves graded the stored recipe only when someone held it, so the save went through and the trigger made the recipe a draft | `754df1ec3`. `post-update-service.ts` and `showcase-publish-service.ts` grade a stored recipe that is on offer from a link-only post (`status = 'published'`, an access mode other than none), held or not, and refuse the save with the listing's message; the post stays link-only and keeps selling. Reproduced first as failing cases in both services' tests (three in each failed before the fix) and kept: "a link-only post asked to go public", "a creation's link-only post asked to go public" |
| 2 | A sold recipe's protection on that move rests on the TypeScript and SQL graders agreeing; the trigger's demotion has no exception for a recipe with buyers | `ecabce863`. The demotion stays, as the backstop: the migration's header says so (comment only, no SQL changed). Skipping it for a sold recipe would list a recipe nobody graded whenever the two graders disagree, and a draft costs its buyers nothing (they keep what they bought). New pgTAP section, plan 37 → 43: a sold recipe short of the listing rules becomes a draft when its post goes public, is in no list, its buyer keeps the purchase, nobody new can unlock it |
| 3 | Installed apps say "Its recipe stays a draft until the post is public" until an OTA | No code change. The OTA ships with the release, on the owner's word |
| 4 | No buy test ran through the real link-only read: the three buy services were tested with the withheld check mocked | `4882a32f0`. Sixteen cases in `post-resource-bundles-server.test.ts` ("bought from the link, through the check each buy route runs"): the free claim, the card order and the credit unlock each run their own `isPostResourceBundleBuyWithheld` over the real detail read, for a link-only post that is visible (allowed) and private, archived, hidden in review or mature without a reveal (each answered as not found, nothing sold). Checked by breaking it: with the buy check's `reachedByPostId` turned off, the four allowed cases fail |

**Chosen differently from the hub's wording of finding 1** ("grade the stored recipe with or without holders"):
only a recipe on offer is graded. One that is already a draft on a link-only post (saved before D5 and not saved
since, choice 8) goes public ungraded and stays a draft, exactly as a private post's does; refusing that save would
block a post over a recipe nobody can buy.

**Run on `4882a32f0`**: the local gate without E2E through the `test-runner` agent, all green: web vitest 1,488 files and 21,377
tests passed (80 files skipped), lint, typecheck, typecheck:scripts, typecheck:tests, perf self-tests, mobile
vitest 577 files and 9,178 tests, mobile typecheck (summary: `archive/link-only-sharing-2026-12/d5/gate-review-fixes-summary.txt`).
`tests/e2e/link-only-sharing.spec.ts` alone on Playwright's own server, 7 passed. The full E2E suite and the
production build were not run.

**Not verified**: the new pgTAP section (Docker is down; CI's migration job runs it after the push, and the 37
earlier assertions passed there on `1232e3885`); the app on a device; any purchase against a database; any live
check. Not pushed, not merged.
