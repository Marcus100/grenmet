import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PostArticle } from "@/components/post-article";
import { ReleaseNav } from "@/components/release-nav";
import { SiteLayout } from "@/components/site-layout";
import { getPosts } from "@/lib/content";
import { releaseParams, releasePath } from "@/lib/releases";

// Static export: one page per published post, nothing rendered on demand.
export const dynamicParams = false;

export function generateStaticParams() {
  return releaseParams(getPosts());
}

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = getPosts().find((p) => p.slug === slug);
  if (!post) {
    return {};
  }
  const title = post.release ? `v${post.release}: ${post.title}` : post.title;
  return {
    title: `${title} | Commit`,
    description: post.summary,
    alternates: { canonical: releasePath(post.slug) },
    openGraph: {
      title,
      description: post.summary,
      type: "article",
      publishedTime: post.date,
      url: releasePath(post.slug),
    },
  };
}

export default async function ReleasePage({ params }: Props) {
  const { slug } = await params;
  const posts = getPosts();
  const post = posts.find((p) => p.slug === slug);
  if (!post) {
    notFound();
  }
  return (
    <SiteLayout>
      <PostArticle page post={post} />
      <ReleaseNav posts={posts} slug={slug} />
    </SiteLayout>
  );
}
