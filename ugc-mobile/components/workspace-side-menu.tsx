import { useQuery } from '@tanstack/react-query';
import { Component, memo, type ErrorInfo, type ReactNode } from 'react';

import { HomeSideMenu } from '@/components/home-side-menu';
import { useAuth } from '@/lib/auth';
import { reportClientError } from '@/lib/client-error-report';
import { useSideMenuHost, useSideMenuHostOpen } from '@/lib/side-menu-host';
import { useSupportUpdatesUnseen } from '@/lib/support-updates-seen';

/**
 * The workspace side menu with what it shows: the account, the balance and the
 * tracked earnings. The profile is read while the menu is up; Home keeps it
 * warm under the same key, so the menu opened from Home has it at once. While
 * it is up it also asks when Help & Support's newest update came out (at most
 * once a minute, never holding the menu back), for the dot on Help & Support.
 */
export function WorkspaceSideMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { api, credits, signOut, user } = useAuth();
  const profileQuery = useQuery({
    queryKey: ['profile', user?.id],
    enabled: Boolean(user && visible),
    queryFn: () => api.getProfile(),
    staleTime: 1000 * 60 * 5,
  });
  const supportUpdatesUnseen = useSupportUpdatesUnseen({ api, enabled: visible });

  // The seller total rides on the profile; unknown until the profile has answered.
  const totalSalesUsdCents = profileQuery.data?.sales?.earningsUsdCents ?? null;

  return (
    <HomeSideMenu
      visible={visible}
      onClose={onClose}
      user={user}
      profile={profileQuery.data}
      credits={credits}
      totalSalesUsdCents={totalSalesUsdCents}
      onSignOut={signOut}
      supportUpdatesUnseen={supportUpdatesUnseen}
    />
  );
}

/**
 * The menu as the root layout draws it, beside the navigator
 * (`lib/side-menu-host.ts` says why it is drawn there). Memoised with no
 * props, so the root's own renders, which follow navigation, leave it alone:
 * a menu leaving over the screen it opened is not rendered again by the
 * navigation it started. Nothing without the root's host.
 */
export const RootSideMenu = memo(function RootSideMenu() {
  const store = useSideMenuHost();
  const visible = useSideMenuHostOpen(store);
  if (!store) return null;
  return (
    <SideMenuErrorBoundary visible={visible} onError={store.close}>
      <WorkspaceSideMenu visible={visible} onClose={store.close} />
    </SideMenuErrorBoundary>
  );
});

/**
 * The menu's own boundary. Drawn beside the navigator, a menu that throws
 * would otherwise reach the navigator's boundary and replace every screen,
 * and Try again would bring it back open, to throw again (review of #977). It
 * draws nothing, closes the menu and reports the error; the next opening
 * tries again. A class, because only an error boundary catches a render.
 */
type SideMenuBoundaryProps = { visible: boolean; onError: () => void; children: ReactNode };
type SideMenuBoundaryState = { failed: boolean; closedSinceFailure: boolean };

export class SideMenuErrorBoundary extends Component<SideMenuBoundaryProps, SideMenuBoundaryState> {
  state: SideMenuBoundaryState = { failed: false, closedSinceFailure: false };

  static getDerivedStateFromError(): SideMenuBoundaryState {
    return { failed: true, closedSinceFailure: false };
  }

  // A failure is forgiven at the next opening: once the menu has been closed
  // and is opened again. Not in the commit that failed, whose own opening would
  // otherwise read as the next one.
  static getDerivedStateFromProps(props: SideMenuBoundaryProps, state: SideMenuBoundaryState) {
    if (!state.failed) return null;
    if (!props.visible) return state.closedSinceFailure ? null : { closedSinceFailure: true };
    return state.closedSinceFailure ? { failed: false, closedSinceFailure: false } : null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportClientError(error, { componentStack: info.componentStack ?? null, fatal: false });
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
