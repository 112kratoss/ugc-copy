export interface NativeChange {
  platform: 'ios' | 'android';
  name: string;
  firstVersion: string;
  carriedBy: (app: unknown) => boolean;
}

export const NATIVE_CHANGES: NativeChange[];

export function nativeChangesUnderShippedVersion(
  app: { version: string; ios?: { supportsTablet?: boolean }; plugins?: unknown[] },
  targets: {
    ios?: { appVersion?: string; buildNumber?: number };
    android?: { appVersion?: string; buildNumber?: number };
  },
): string[];
