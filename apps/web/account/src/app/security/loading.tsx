import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/** Same frame as `page.tsx`: the three groups, spaced like its `space-y-10` wrapper. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="security"
      description="Two-step verification and the ways you can sign in."
      label="your security settings"
      securitySection="security"
      title="Security"
    >
      <div className="space-y-10">
        <SkeletonSection rows={2} title="Two-step verification" />
        <SkeletonSection rows={3} title="Sign-in methods" />
        <SkeletonSection rows={1} title="Email address" />
      </div>
    </AccountPageSkeleton>
  );
}
