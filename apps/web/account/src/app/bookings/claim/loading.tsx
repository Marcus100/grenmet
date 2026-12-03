import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

export default function Loading() {
  return (
    <AccountPageSkeleton
      current="bookings"
      description="Bookings you made as a guest with your verified email address."
      label="bookings you can claim"
      title="Claim your past bookings"
    >
      <SkeletonSection rows={3} title="Bookings you can claim" />
    </AccountPageSkeleton>
  );
}
