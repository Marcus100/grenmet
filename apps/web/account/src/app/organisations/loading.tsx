import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/** Same frame as `page.tsx`: the heading, description and one group of memberships. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="organisations"
      description="The organisations you act for. An owner or admin invites people by email; the invitation link brings you back here."
      label="your organisations"
      title="Organisations"
    >
      <SkeletonSection rows={2} title="Your organisations" />
    </AccountPageSkeleton>
  );
}
