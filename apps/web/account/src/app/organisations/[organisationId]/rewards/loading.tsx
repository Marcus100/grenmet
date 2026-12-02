import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/** Covers the rewards page and the venue code page below it, which load as slowly. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="organisations"
      label="the organisation rewards"
      title="Organisation rewards"
    >
      <SkeletonSection rows={3} title="Stamp cards" />
    </AccountPageSkeleton>
  );
}
