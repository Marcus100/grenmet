"use client";

import { useSearchParams } from "next/navigation";

import { SearchView } from "@/components/SearchView";
import type { DocPage } from "@/lib/page-search";

/**
 * Reads `?q=` in the browser: the static export cannot see query strings on the
 * server. Rendered inside a Suspense boundary on the search page.
 */
export function SearchResults({ pages }: { pages: readonly DocPage[] }) {
  const query = useSearchParams().get("q") ?? "";
  return <SearchView pages={pages} query={query} />;
}
