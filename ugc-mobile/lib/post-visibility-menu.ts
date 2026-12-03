import { menuAction, type NativeMenuAction, type NativeMenuModel } from '@/lib/native-menu';
import type { PostLifecycleVisibility } from '@/lib/post-lifecycle-policy';
import {
  POST_VISIBILITY_CHOICES as VISIBILITY_ORDER,
  POST_VISIBILITY_WORDS,
} from '@/lib/post-publish-policy/post-visibility';

/**
 * Who can see a post: public, shared by link ("Anyone with the link", stored as
 * `unlisted`; owner, 2026-12-02) or private, widest first, in the words the
 * web's menu says too (`lib/post-publish-policy/post-visibility.ts`).
 */
export const POST_VISIBILITY_CHOICES: ReadonlyArray<{
  value: PostLifecycleVisibility;
  label: string;
  body: string;
}> = VISIBILITY_ORDER.map((value) => ({
  value,
  label: POST_VISIBILITY_WORDS[value].label,
  body: POST_VISIBILITY_WORDS[value].hint,
}));

/**
 * The three choices as pick-one menu rows, the current one checked. Pull-down
 * buttons sends a list of mutually exclusive choices to a pop-up button, and
 * these are the rows one shows. Choosing the current value again changes
 * nothing.
 */
export function postVisibilityChoices(
  current: PostLifecycleVisibility,
  onPick: (next: PostLifecycleVisibility) => void,
): NativeMenuAction[] {
  return POST_VISIBILITY_CHOICES.map((choice) => menuAction({
    id: `visibility-${choice.value}`,
    label: choice.label,
    subtitle: choice.body,
    checked: choice.value === current,
    onSelect: () => {
      if (choice.value !== current) onPick(choice.value);
    },
  }));
}

/** The composer's visibility button as a pop-up menu (`lib/native-menu.ts`). */
export function buildPostVisibilityMenu(
  current: PostLifecycleVisibility,
  onPick: (next: PostLifecycleVisibility) => void,
): NativeMenuModel {
  return {
    quickActions: [],
    sections: [{ id: 'visibility', title: 'Who can see this?', items: postVisibilityChoices(current, onPick) }],
  };
}
