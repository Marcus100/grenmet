import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/**
 * Same frame as `page.tsx`: the photo block (a 96 px avatar beside the file
 * field and its two reserved slots), then the five rows of "Details".
 */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="profile"
      description="Your photo and the details Barrels and the businesses you book with know you by."
      label="your personal info"
      title="Personal info"
    >
      <section aria-labelledby="profile-photo-loading" className="space-y-4">
        <h2 className="text-lg font-semibold" id="profile-photo-loading">
          Profile photo
        </h2>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <Skeleton className="size-24 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="space-y-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-10 w-full max-w-md" />
              <Skeleton className="h-8 w-full max-w-sm" />
            </div>
            <div className="min-h-8" />
            <div className="min-h-10" />
          </div>
        </div>
      </section>
      <SkeletonSection rows={5} title="Details" />
    </AccountPageSkeleton>
  );
}
