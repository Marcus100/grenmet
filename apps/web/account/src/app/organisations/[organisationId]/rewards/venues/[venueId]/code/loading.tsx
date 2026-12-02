import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import { AccountPageSkeleton } from "@/components/account-page-skeleton";

/**
 * The venue check-in code page. The real title is "Check-in code: <venue>"; the
 * venue name is not known yet, so the title here has no name.
 */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="organisations"
      description="Show this at the venue. Rewards come from real visits: a customer has to be there to scan or type the code."
      label="the check-in code"
      title="Check-in code"
    >
      <Skeleton className="h-48 w-48" />
    </AccountPageSkeleton>
  );
}
