import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import { AccountPageSkeleton } from "@/components/account-page-skeleton";

/** Without its own file, this page would show the Organisations skeleton from the parent segment. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="organisations"
      label="the invitation"
      title="Join an organisation"
    >
      <Skeleton className="h-11 w-44" />
    </AccountPageSkeleton>
  );
}
