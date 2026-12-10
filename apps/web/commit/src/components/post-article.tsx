import { cn } from "@barrelsgd/ui/lib/utils";
import { MDXContent } from "@content-collections/mdx/react";
import type { Route } from "next";
import Link from "next/link";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { AppBadge, BreakingBadge, postComponents } from "@/components/entries";
import { FormattedDate } from "@/components/formatted-date";
import type { Post } from "@/lib/content";
import { releaseUrl } from "@/lib/github";
import { releasePath } from "@/lib/releases";

export function ContentWrapper({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return (
    <div className="mx-auto max-w-7xl px-6 lg:flex lg:px-8">
      <div className="lg:ml-96 lg:flex lg:w-full lg:justify-end lg:pl-32">
        <div
          className={cn(
            "mx-auto max-w-lg lg:mx-0 lg:w-0 lg:max-w-xl lg:flex-auto",
            className
          )}
          {...props}
        />
      </div>
    </div>
  );
}

/** The date links to the release page on the home timeline; on the page itself it is plain text. */
function DateLink({
  children,
  compact = false,
  href,
  page,
}: {
  children: ReactNode;
  compact?: boolean;
  href: string;
  page: boolean;
}) {
  const className = compact
    ? "inline-flex min-h-11 items-center xl:hidden"
    : "hidden xl:inline-flex";
  if (page) {
    return <span className={className}>{children}</span>;
  }
  return (
    <Link className={className} href={href as Route}>
      {children}
    </Link>
  );
}

function PostHeader({ post, page }: { post: Post; page: boolean }) {
  const href = releasePath(post.slug);
  return (
    <header className="relative mb-10 xl:mb-0">
      <div className="pointer-events-none absolute top-0 left-[max(-0.5rem,calc(50%-18.625rem))] z-50 flex h-4 items-center justify-end gap-x-2 lg:right-[calc(max(2rem,50%-38rem)+40rem)] lg:left-0 lg:min-w-lg xl:h-8">
        <DateLink href={href} page={page}>
          <FormattedDate
            className="xl:text-2xs/4 hidden xl:pointer-events-auto xl:block xl:font-medium xl:text-white/50"
            date={post.date}
          />
        </DateLink>
        <div className="h-0.25 w-3.5 bg-gray-400 lg:-mr-3.5 xl:mr-0 xl:bg-gray-300" />
      </div>
      <ContentWrapper>
        <div className="flex items-center gap-x-3">
          <DateLink compact href={href} page={page}>
            <FormattedDate
              className="text-2xs/4 font-medium text-gray-500 xl:hidden dark:text-white/50"
              date={post.date}
            />
          </DateLink>
          {post.release ? (
            <span className="text-2xs/5 rounded-full bg-sky-500/10 px-2 font-medium text-sky-700 ring-1 ring-sky-500/20 ring-inset dark:text-sky-300">
              v{post.release}
            </span>
          ) : null}
          {post.breaking ? <BreakingBadge /> : null}
        </div>
        {post.apps?.length ? (
          <ul
            aria-label="Apps in this release"
            className="mt-2 flex flex-wrap gap-1"
          >
            {post.apps.map((app) => (
              <li key={app}>
                <AppBadge app={app} />
              </li>
            ))}
          </ul>
        ) : null}
        {page && post.release ? (
          <a
            className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-sky-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-sky-300"
            href={releaseUrl(post.release)}
            rel="noreferrer"
          >
            GitHub release v{post.release}
          </a>
        ) : null}
      </ContentWrapper>
    </header>
  );
}

export function PostArticle({
  page = false,
  post,
}: {
  /** True on the post's own release page: the title is plain text, not a link. */
  page?: boolean;
  post: Post;
}) {
  return (
    <article className="scroll-mt-16" id={post.slug}>
      <PostHeader page={page} post={post} />
      <ContentWrapper className="typography">
        <h2>
          {page ? (
            post.title
          ) : (
            <Link href={releasePath(post.slug) as Route}>{post.title}</Link>
          )}
        </h2>
        {page ? <p>{post.summary}</p> : null}
        {page && post.highlights?.length ? (
          <ul aria-label="Highlights">
            {post.highlights.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <MDXContent code={post.body} components={postComponents(post.slug)} />
      </ContentWrapper>
    </article>
  );
}
