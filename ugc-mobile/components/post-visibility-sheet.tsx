import { Modal, Pressable, View } from 'react-native';

import { SheetBackdrop, SheetGrabber, SheetPanel, useSheetDismissDrag } from '@/components/sheet-chrome';
import { AppText, IconButton } from '@/components/ui';
import { useReducedMotion } from '@/lib/motion';
import { CloseGlyph } from '@/lib/platform-glyphs';
import type { PostComposerDraft } from '@/lib/post-new-view-model';
import { POST_VISIBILITY_CHOICES, POST_VISIBILITY_WORDS } from '@/lib/post-publish-policy/post-visibility';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * "Who can see this?": the three choices a post is saved under, in the shared words
 * (`lib/post-publish-policy/post-visibility.ts`). It holds no field, so it stays an RN `Modal`.
 * Lifted from the composer (`app/post/new.tsx`) for the creator's publish card.
 */
export function PostVisibilitySheet({
  visible,
  value,
  bottomInset,
  onClose,
  onChange,
}: {
  visible: boolean;
  value: PostComposerDraft['visibility'];
  bottomInset: number;
  onClose: () => void;
  onChange: (value: PostComposerDraft['visibility']) => void;
}) {
  const theme = useAppTheme();
  // Public, shared by link, private: widest first, in the words the web's menu says.
  const options: Array<{ id: PostComposerDraft['visibility']; label: string; body: string }> =
    POST_VISIBILITY_CHOICES.map((id) => ({ id, label: POST_VISIBILITY_WORDS[id].label, body: POST_VISIBILITY_WORDS[id].hint }));
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible });
  const reducedMotion = useReducedMotion();
  return (
    <Modal visible={visible} transparent animationType={reducedMotion ? 'none' : 'fade'} presentationStyle="overFullScreen" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <SheetBackdrop drag={drag} color={theme.colors.overlayStrong} onPress={onClose} />
        <SheetPanel
          {...drag.contentPanHandlers}
          accessibilityViewIsModal
          style={[
            {
              borderTopLeftRadius: appTheme.radii.xl,
              borderTopRightRadius: appTheme.radii.xl,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderBottomWidth: 0,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.panel,
              paddingHorizontal: 18,
              paddingBottom: bottomInset + 18,
              gap: 12,
            },
            drag.dragStyle,
          ]}
        >
          <SheetGrabber drag={drag} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <AppText heading variant="sectionTitle" style={{ flex: 1 }}>Who can see this?</AppText>
            <IconButton icon={CloseGlyph} label="Close visibility options" variant="plain" onPress={onClose} />
          </View>
          {options.map((option) => (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityState={{ selected: value === option.id }}
              onPress={() => onChange(option.id)}
              style={({ pressed }) => ({
                minHeight: 66,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                borderRadius: appTheme.radii.md,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: value === option.id ? `${theme.colors.primary}99` : theme.colors.borderSubtle,
                backgroundColor: value === option.id ? theme.colors.selected : pressed ? theme.colors.surfaceStrong : theme.colors.surface,
                padding: 12,
              })}
            >
              <View style={{ width: 24, height: 24, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: value === option.id ? theme.colors.primary : theme.colors.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
                {value === option.id ? <View style={{ width: 12, height: 12, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.primary }} /> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="label">{option.label}</AppText>
                <AppText variant="caption" color="muted">{option.body}</AppText>
              </View>
            </Pressable>
          ))}
        </SheetPanel>
      </View>
    </Modal>
  );
}
