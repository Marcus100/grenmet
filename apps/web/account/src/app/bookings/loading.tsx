import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import { AccountPageSkeleton } from "@/components/account-page-skeleton";

const TAB_KEYS = ["upcoming", "past", "cancelled"] as const;
const ROW_KEYS = ["first", "second", "third"] as const;

/** Same frame as `page.tsx`: tab bar (44 px), list heading, then booking rows. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="bookings"
      label="your bookings"
      title="My bookings"
    >
      <div className="flex min-h-11 items-center gap-6 border-b">
        {TAB_KEYS.map((key) => (
          <Skeleton className="h-4 w-16" key={key} />
        ))}
      </div>
      <section className="min-w-0 space-y-4">
        <Skeleton className="h-7 w-40" />
        {ROW_KEYS.map((key) => (
          <Skeleton className="h-20 w-full" key={key} />
        ))}
      </section>
    </AccountPageSkeleton>
  );
}
