import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A link-only post ("Anyone with the link", owner 2026-12-02) opens for whoever
 * holds its link and is listed nowhere: no feed, search, profile, shelf or
 * sitemap. Every list of posts asks for `visibility = 'public'`; the reads that
 * also accept `unlisted` are the few that answer one post someone already named.
 *
 * This pins which files hold such a read, and that each one names its post, so a
 * new list cannot take `unlisted` in by copying a filter. The behaviour of each
 * read is its own suite's.
 */

const SRC = path.join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === '__tests__' || name === 'node_modules') return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

/** A query filter that takes unlisted posts in beside public ones. */
const ACCEPTS_UNLISTED = /\.in\(\s*'visibility'\s*,\s*\[[^\]]*'unlisted'[^\]]*\]\s*\)/g;

/** The query chain a filter sits in: from its `.from('posts')` to the filter. */
function chainBefore(source: string, index: number) {
  return source.slice(source.lastIndexOf(".from('posts')", index), index);
}

describe('link-only posts stay out of every list', () => {
  const files = sourceFiles(SRC);
  const readsByFile = new Map<string, string[]>();
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const chains = [...source.matchAll(ACCEPTS_UNLISTED)].map((match) => chainBefore(source, match.index));
    if (chains.length > 0) readsByFile.set(path.relative(SRC, file), chains);
  }

  it('only the reads of a post someone named accept an unlisted post', () => {
    expect([...readsByFile.keys()].sort()).toEqual([
      // The remixes of a post: the post whose remixes they are, by its id.
      'lib/post-remixes-service.ts',
      // The post page: its detail and the id a share link resolves to.
      'lib/public-posts.ts',
      // The app's read of one post, by id.
      'lib/showcase-feed.ts',
      // What a viewer saved: the posts they saved, by id.
      'lib/showcase-saved-media-service.ts',
    ]);
  });

  // By the post's own id, never its creation's: the link is what lets someone in,
  // and a creation's id can be learned elsewhere. The saved list is the one read by
  // either, of what its own viewer saved.
  it('each of them names the post it reads, by the post’s own id', () => {
    for (const [file, chains] of readsByFile) {
      for (const chain of chains) {
        expect(chain, `${file}: an unlisted read must name its post`).toMatch(
          /\.eq\('id',|\.in\(saveSource === 'post' \? 'id' : 'generation_id',/,
        );
        if (file !== 'lib/showcase-saved-media-service.ts') {
          expect(chain, `${file}: an unlisted read by a creation's id`).not.toContain("'generation_id'");
        }
      }
    }
  });

  it('a post lists only the public remixes of it', () => {
    const source = readFileSync(path.join(SRC, 'lib/post-remixes-service.ts'), 'utf8');
    const list = source.slice(source.indexOf(".eq('remix_parent_post_id', id)"));
    expect(list.slice(0, list.indexOf('.order('))).toContain(".eq('visibility', 'public')");
  });

  it('a creation shared by link is not made public, so no list of public creations shows it', () => {
    const publish = readFileSync(path.join(SRC, 'lib/showcase-publish-service.ts'), 'utf8');
    expect(publish).toContain("const effectiveIsPublic = effectiveVisibility === 'public';");
    // Embedded for no feed or search, and announced to nobody as a posted remix.
    expect(publish).toContain("if (effectiveVisibility === 'public' && postId) {");
  });
});
