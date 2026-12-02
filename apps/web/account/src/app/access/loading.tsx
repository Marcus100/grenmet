import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import {
  AccountPageSkeleton,
  SkeletonGroup,
} from "@/components/account-page-skeleton";

const BADGE_KEYS = ["first", "second", "third"] as const;
const AREA_KEYS = ["first", "second", "third", "fourth"] as const;

/** Same frame as `page.tsx`: a row of role badges, then collapsed permission groups. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="access"
      description="What your roles let you do. Ask an administrator to change them."
      label="your access"
      title="Access"
    >
      <div className="space-y-10">
        <SkeletonGroup title="Roles">
          <div className="flex flex-wrap gap-2 py-5">
            {BADGE_KEYS.map((key) => (
              <Skeleton className="h-8 w-24 rounded-full" key={key} />
            ))}
          </div>
        </SkeletonGroup>
        <SkeletonGroup title="Permissions">
          {AREA_KEYS.map((key) => (
            <div className="py-4" key={key}>
              <Skeleton className="h-5 w-1/4" />
            </div>
          ))}
        </SkeletonGroup>
      </div>
    </AccountPageSkeleton>
  );
}
