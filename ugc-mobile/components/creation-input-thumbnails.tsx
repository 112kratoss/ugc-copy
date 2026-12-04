import { Image } from 'expo-image';
import { ImageIcon, Music, Play, X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui';
import { describePutRemovedInputsBack, type GenerationReference } from '@/lib/creation-recipe/creation-recipe';
import { haptic } from '@/lib/haptics';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * A creation's saved inputs, small, in "From this creation": what "Include
 * creation references" would hand to whoever unlocks the recipe. Out of view,
 * the option read as nothing at all. Only the inputs the server copies are
 * drawn and counted (`getCreationInputsInRecipe`), each by its kind.
 */
export function CreationInputThumbnails({
  generationId,
  inputs,
  onRemove,
  removedCount = 0,
  onRestoreRemoved,
  filesLine = null,
  emptyLine = 'No saved inputs go with this recipe.',
  disabled = false,
}: {
  generationId: string;
  inputs: GenerationReference[];
  /** Given, each input has a remove button (owner, 2026-11-05): the recipe then takes it no more. */
  onRemove?: (inputId: string) => void;
  removedCount?: number;
  onRestoreRemoved?: () => void;
  /** Under the files while the recipe takes them: "Anyone who gets this recipe gets these files." */
  filesLine?: string | null;
  /** In place of the count once every input is removed. */
  emptyLine?: string;
  /**
   * The buttons take nothing while a publish or a save is on its way: a removal then would be
   * drawn but not sent, and the file copied anyway (#711's review).
   */
  disabled?: boolean;
}) {
  const theme = useAppTheme();
  if (inputs.length === 0 && removedCount === 0) return null;
  return (
    <View style={{ gap: 6 }}>
      <AppText variant="caption" color="muted">
        {inputs.length > 0 ? `${inputs.length} saved ${inputs.length === 1 ? 'input' : 'inputs'}` : emptyLine}
      </AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {inputs.map((input) => (
          <View key={input.id} style={{ width: 56, height: 56 }}>
          <View
            accessible
            accessibilityLabel={input.label}
            style={{
              width: 56,
              height: 56,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: appTheme.radii.sm,
              borderCurve: 'continuous',
              backgroundColor: theme.colors.surfaceStrong,
            }}
          >
            {input.mediaKind === 'image' && input.url ? (
              // Keyed by the input, not its signed link, which changes on every read.
              <Image
                source={{ uri: input.url, cacheKey: `creation-input:${generationId}:${input.id}` }}
                style={{ width: 56, height: 56 }}
                contentFit="cover"
              />
            ) : input.mediaKind === 'video' ? (
              <Play size={appTheme.icon.default} color={theme.colors.textSecondary} />
            ) : input.mediaKind === 'audio' ? (
              <Music size={appTheme.icon.default} color={theme.colors.textSecondary} />
            ) : (
              <ImageIcon size={appTheme.icon.default} color={theme.colors.textSecondary} />
            )}
          </View>
          {onRemove ? (
            // The whole 44pt press area sits inside the tile, over its top-right corner, with the mark
            // drawn smaller in that corner: Android delivers no touch past a parent's edge, and hitSlop
            // reaches no further, so a button hung off the corner answered to about 26pt (#711's review).
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${input.label} from the recipe`}
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => {
                if (disabled) return;
                haptic.select();
                onRemove(input.id);
              }}
              style={({ pressed }) => ({
                position: 'absolute',
                top: 0,
                right: 0,
                width: 44,
                height: 44,
                alignItems: 'flex-end',
                justifyContent: 'flex-start',
                padding: 4,
                opacity: disabled ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
              })}
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: appTheme.radii.pill,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: theme.colors.surface,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <X size={appTheme.icon.compact} color={theme.colors.text} />
              </View>
            </Pressable>
          ) : null}
          </View>
        ))}
      </View>
      {filesLine ? <AppText variant="caption" color="muted">{filesLine}</AppText> : null}
      {removedCount > 0 && onRestoreRemoved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => {
            if (!disabled) onRestoreRemoved();
          }}
          hitSlop={8}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            minHeight: 44,
            justifyContent: 'center',
            opacity: disabled ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
          })}
        >
          <AppText variant="caption" color="primary">{describePutRemovedInputsBack(removedCount)}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
