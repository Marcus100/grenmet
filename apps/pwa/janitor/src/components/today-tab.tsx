import { InstallHint } from "@barrelsgd/pwa-kit/components/install-hint";

/**
 * Today: the signed-in cleaner's zone and shift. The API has no cleaner shift
 * list yet (`GET /janitorial/me/shift-assignments`, issue #2892), so this tab
 * calls nothing and says so plainly. It never shows sample or made-up shifts.
 */
export function TodayTab() {
  return (
    <section aria-labelledby="today-title" className="flex flex-col gap-5">
      <h2 className="text-2xl font-semibold tracking-tight" id="today-title">
        Today
      </h2>
      <section
        aria-labelledby="shift-title"
        className="bg-pwa-surface flex flex-col gap-2 rounded-xl p-4"
      >
        <h3 className="text-lg font-semibold" id="shift-title">
          Your zone and shift
        </h3>
        <p className="text-lg" role="status">
          Your shift list is not available yet. It arrives with issue #2892.
        </p>
        <p className="text-pwa-muted text-base">
          Until then, your supervisor tells you your zone and shift.
        </p>
      </section>
      <InstallHint
        afterVisits={3}
        appId="janitor"
        benefit="Open Janitor from your home screen at the start of every shift."
        title="Install Janitor"
      />
    </section>
  );
}
