import { useLocalSearchParams } from 'expo-router';

import { AiDataConsentOnOpen } from '@/components/ai-data-consent-on-open';
import { ContentPolicyGate } from '@/components/content-policy-gate';
import { MediaTemplateDetailScreen } from '@/components/media-template-screens';
import { PresetOrTemplateScreen } from '@/components/preset-screen';

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** A tester's staged version of a one-tap template (`?version=`), or none. */
function versionParam(value: string | string[] | undefined): number | null {
  const version = Number(firstParam(value));
  return Number.isSafeInteger(version) && version >= 1 ? version : null;
}

export default function TemplateDetailRoute() {
  const { slug, version } = useLocalSearchParams<{ slug?: string | string[]; version?: string | string[] }>();
  const address = firstParam(slug) ?? '';
  return (
    <ContentPolicyGate>
      <AiDataConsentOnOpen />
      <PresetOrTemplateScreen
        slug={address}
        version={versionParam(version)}
        renderTemplate={() => <MediaTemplateDetailScreen slug={address} />}
      />
    </ContentPolicyGate>
  );
}
