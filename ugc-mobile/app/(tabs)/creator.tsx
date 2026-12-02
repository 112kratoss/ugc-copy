import { router, useLocalSearchParams } from 'expo-router';

import { AiDataConsentOnOpen } from '@/components/ai-data-consent-on-open';
import { ContentPolicyGate } from '@/components/content-policy-gate';
import { MediaCreationScreen } from '@/components/media-creation-screen';
import { CoversNavigation } from '@/lib/app-shell-context';
import type { CreatorToolId } from '@/lib/types';

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function isTool(value: unknown): value is CreatorToolId {
  return value === 'image' || value === 'video' || value === 'motion';
}

export default function CreateTabScreen() {
  const params = useLocalSearchParams<{
    tool?: string | string[];
    guided?: string | string[];
  }>();
  const requestedTool = firstParam(params.tool);
  const initialTool = isTool(requestedTool) ? requestedTool : 'image';
  const guided = firstParam(params.guided) === '1';

  // Create covers the navigation, as it covers the dock on a phone: its
  // workspace, run page and result pane are laid out in the window, never in
  // the room a rail or a sidebar would leave (`CoversNavigation`).
  return (
    <CoversNavigation>
      <ContentPolicyGate chrome="tab">
        <AiDataConsentOnOpen />
        <MediaCreationScreen
          key={`${initialTool}:${guided ? 'guided' : 'standard'}`}
          initialTool={initialTool}
          insideTab
          guided={guided}
          onClose={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/(tabs)' as never);
          }}
        />
      </ContentPolicyGate>
    </CoversNavigation>
  );
}
