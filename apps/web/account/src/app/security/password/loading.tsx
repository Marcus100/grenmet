import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import { AccountPageSkeleton } from "@/components/account-page-skeleton";

const FIELD_KEYS = ["current", "new", "confirm"] as const;

/** Without its own file, this page would show the Security skeleton from the parent segment. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="security"
      description="Changing your password signs you out of every session."
      label="the password form"
      securitySection="password"
      title="Password"
    >
      <Skeleton className="h-5 w-1/2" />
      {FIELD_KEYS.map((key) => (
        <Skeleton className="h-11 w-full max-w-sm" key={key} />
      ))}
    </AccountPageSkeleton>
  );
}
