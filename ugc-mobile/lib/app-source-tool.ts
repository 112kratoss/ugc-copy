/**
 * Whether a tool's name is this app's own. A post made in the app records the
 * app as its tool (`source_tool: 'magicbooklet'`), and "Made with" the app,
 * read inside the app, says nothing: only an outside tool is worth naming.
 * Read as the web's `isAppSourceToolLabel` reads it (`src/lib/source-tools.ts`):
 * case, spaces and hyphens ignored. The app's old name counts too, as the
 * web's agent guard counts it (`src/lib/agent-upload-publish-request.ts`).
 */
const APP_TOOL_NAMES = new Set(['magicbooklet', 'emptybooklet']);

export function isAppSourceToolLabel(label: string | null | undefined): boolean {
  return APP_TOOL_NAMES.has((label ?? '').replace(/[\s-]+/g, '').toLowerCase());
}

/** The product's name as people read it (owner, 2026-11-28), the web's `APP_SOURCE_TOOL_DISPLAY_LABEL`. */
export const APP_SOURCE_TOOL_DISPLAY_LABEL = 'Magic Booklet';

/**
 * A tool's name as a screen draws it where the tool is named: the app's own
 * reads as the product's name whatever spelling a post stored (`magicbooklet`,
 * capitalised on older posts), any other tool as it was stored. The web's
 * `displaySourceToolLabel` (`src/lib/source-tools.ts`) does the same.
 */
export function displaySourceToolLabel(label: string): string {
  return isAppSourceToolLabel(label) ? APP_SOURCE_TOOL_DISPLAY_LABEL : label;
}
