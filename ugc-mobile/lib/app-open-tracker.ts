/**
 * A return visit for the launch funnel (owner, 2026-12-06): `app_opened` goes to the onboarding
 * events route at most once per installation per UTC day, on launch and on coming back to the
 * foreground (`AppOpenCoordinator` in `app/_layout.tsx`). `npm run ops:launch-funnel` reads day-1
 * and day-7 retention from it.
 *
 * The day is marked only once the server has the event, so an open that could not be sent is tried
 * again at the next foreground; opens that overlap share one send.
 */

export const APP_OPENED_DAY_STORAGE_KEY = 'magicbooklet.appOpened.day';

export type AppOpenStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

/** `true` once the server kept the event; `false` or a throw when it did not. */
export type AppOpenSend = () => Promise<boolean>;

export function utcDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function createAppOpenTracker({
  storage,
  now = () => new Date(),
}: {
  storage: AppOpenStorage;
  now?: () => Date;
}) {
  let sentDay: string | null = null;
  let inFlight: Promise<boolean> | null = null;

  async function run(send: AppOpenSend): Promise<boolean> {
    const day = utcDayOf(now());
    if (sentDay === day) return false;
    const stored = await storage.getItem(APP_OPENED_DAY_STORAGE_KEY).catch(() => null);
    if (stored === day) {
      sentDay = day;
      return false;
    }
    const kept = await send().catch(() => false);
    if (!kept) return false;
    sentDay = day;
    await storage.setItem(APP_OPENED_DAY_STORAGE_KEY, day).catch(() => undefined);
    return true;
  }

  return {
    /** Resolves `true` only for the call that sent today's event. */
    recordOpen(send: AppOpenSend): Promise<boolean> {
      if (inFlight) return inFlight.then(() => false);
      inFlight = run(send).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}
