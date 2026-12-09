import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/** Without its own file, this page would show the Security skeleton from the parent segment. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="security"
      description="Devices and apps signed in to your account. Sign out any you don't recognise."
      label="your sessions"
      securitySection="sessions"
      title="Your devices"
    >
      <SkeletonSection rows={3} />
      <SkeletonSection rows={1} title="Danger zone" />
    </AccountPageSkeleton>
  );
}
