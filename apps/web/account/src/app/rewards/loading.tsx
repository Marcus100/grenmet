import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

export default function Loading() {
  return (
    <AccountPageSkeleton
      current="rewards"
      description="Stamps you earn by going to real events, shops and venues. They have no cash value and can't be transferred."
      label="your rewards"
      title="Rewards"
    >
      <SkeletonSection rows={2} title="Your cards" />
    </AccountPageSkeleton>
  );
}
