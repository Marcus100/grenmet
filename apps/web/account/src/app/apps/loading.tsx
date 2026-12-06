import { Skeleton } from "@barrelsgd/ui/components/ui/skeleton";
import { cn } from "@barrelsgd/ui/lib/utils";
import { AccountPageSkeleton } from "@/components/account-page-skeleton";
import {
  APPS_DESCRIPTION,
  SHELF_GRID,
  TILE_HEIGHT,
} from "@/components/app-gallery/app-tile";

const YOUR_APPS = ["first", "second", "third"] as const;
const MORE_APPS = ["first", "second", "third", "fourth", "fifth", "sixth"];

/** A shelf of placeholder tiles: the grid, tile height and logo size of the page. */
function ShelfSkeleton({
  keys,
  title,
}: {
  readonly keys: readonly string[];
  readonly title: string;
}) {
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="text-foreground text-lg font-semibold">{title}</h2>
      <ul className={SHELF_GRID}>
        {keys.map((key) => (
          <li
            className={cn(TILE_HEIGHT, "flex flex-col items-center gap-2 p-2")}
            key={key}
          >
            <Skeleton className="size-14 rounded-2xl" />
            <Skeleton className="h-4 w-14" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Same frame as `page.tsx`: both shelves, with tiles of the real size. */
export default function Loading() {
  return (
    <AccountPageSkeleton
      current="apps"
      description={APPS_DESCRIPTION}
      label="your apps"
      title="Apps"
    >
      <ShelfSkeleton keys={YOUR_APPS} title="Your apps" />
      <ShelfSkeleton keys={MORE_APPS} title="More apps" />
    </AccountPageSkeleton>
  );
}
