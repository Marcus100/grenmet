import { cn } from "@barrelsgd/ui/lib/utils";
import type { Route } from "next";
import Link from "next/link";
import { ContentWrapper } from "@/components/post-article";
import type { Post } from "@/lib/content";
import { adjacentPosts, groupByMonth, releasePath } from "@/lib/releases";

const linkClass =
  "block min-h-11 rounded-md p-3 ring-1 ring-gray-900/10 transition-colors hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:ring-white/10 dark:hover:bg-white/5";

function label(post: Post): string {
  return post.release ? `v${post.release}` : post.title;
}

function PrevNext({ posts, slug }: { posts: Post[]; slug: string }) {
  const { newer, older } = adjacentPosts(posts, slug);
  return (
    <nav aria-label="Release pages" className="grid gap-4 sm:grid-cols-2">
      {older ? (
        <Link
          className={linkClass}
          href={releasePath(older.slug) as Route}
          rel="prev"
        >
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Previous release
          </span>
          <span className="font-display block font-semibold text-gray-900 dark:text-white">
            {label(older)}
          </span>
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      {newer ? (
        <Link
          className={cn(linkClass, "sm:text-right")}
          href={releasePath(newer.slug) as Route}
          rel="next"
        >
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Next release
          </span>
          <span className="font-display block font-semibold text-gray-900 dark:text-white">
            {label(newer)}
          </span>
        </Link>
      ) : null}
    </nav>
  );
}

function Versions({ posts, slug }: { posts: Post[]; slug: string }) {
  return (
    <nav aria-labelledby="all-versions">
      <h2
        className="font-display text-xl/8 font-semibold text-gray-900 dark:text-white"
        id="all-versions"
      >
        All versions
      </h2>
      {groupByMonth(posts).map((group) => (
        <section className="mt-6" key={group.month}>
          <h3 className="text-sm/6 font-semibold text-gray-500 dark:text-gray-400">
            {group.label}
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {group.posts.map((post) => (
              <li key={post.slug}>
                <Link
                  aria-current={post.slug === slug ? "page" : undefined}
                  className={cn(
                    "text-2xs/5 inline-flex min-h-11 items-center rounded-full px-3 font-medium ring-1 ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500",
                    post.slug === slug
                      ? "bg-sky-500/10 text-sky-700 ring-sky-500/20 dark:text-sky-300"
                      : "text-gray-700 ring-gray-900/10 hover:bg-gray-50 dark:text-gray-300 dark:ring-white/10 dark:hover:bg-white/5"
                  )}
                  href={releasePath(post.slug) as Route}
                >
                  {label(post)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

/** Previous and next links and the full version list, under a release page. */
export function ReleaseNav({ posts, slug }: { posts: Post[]; slug: string }) {
  return (
    <ContentWrapper className="space-y-12">
      <PrevNext posts={posts} slug={slug} />
      <Versions posts={posts} slug={slug} />
      <p>
        <Link
          className="text-sm/6 font-semibold text-sky-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-sky-300"
          href="/"
        >
          All posts on one page
        </Link>
      </p>
    </ContentWrapper>
  );
}
