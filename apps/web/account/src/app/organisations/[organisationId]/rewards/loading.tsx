import {
  AccountPageSkeleton,
  SkeletonSection,
} from "@/components/account-page-skeleton";

/**
 * The organisation rewards page only. The venue code page below it has its own
 * loading file, because its title differs. The real description starts with the
 * organisation's name, which is unknown here, so this one is generic.
 */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="organisations"
      description="Rewards for your organisation. Stamps, trails and achievements come from real-world check-ins, purchases and visits. Nothing here ranks people by how much they spend."
      label="the organisation rewards"
      title="Organisation rewards"
    >
      <SkeletonSection rows={3} title="Stamp cards" />
    </AccountPageSkeleton>
  );
}
