// llms.txt (llmstxt.org) for Elections Grenada: the fixed pages, each
// constituency, election, guide and update with its title. Candidate and
// party pages are many and reached from their index pages, so the file points
// there instead of listing each one.

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { absoluteUrl } from "@barrelsgd/ui/lib/seo";

/** The fixed pages, with each page's own title and description (its metadata). */
const PAGES: readonly { path: string; title: string; description: string }[] = [
  {
    path: "/2026",
    title: "Election 2026",
    description:
      "Grenada’s 2026 general election: key dates, candidates, results, the latest news and the polls, with a source for everything.",
  },
  {
    path: "/results",
    title: "Results",
    description:
      "Every Grenada election since 1951 and both referendums: historical constituency results, maps from 1972 and polling divisions from 2013; 2026 is provisional.",
  },
  {
    path: "/elections",
    title: "Every election",
    description:
      "Grenada’s recorded general elections from 1951 to 2026 (2026 provisional) and the 2016 and 2018 referendums, with constituency results, sources and archival gaps.",
  },
  {
    path: "/constituencies",
    title: "Constituencies",
    description:
      "Grenada’s 15 constituencies: who held each one at dissolution, how it voted in 2022, how it leans, and its 2026 candidates and result.",
  },
  {
    path: "/candidates",
    title: "Candidates",
    description:
      "Candidates in Grenada’s 2026 election, and everyone who has stood for the House since 1951, with each person’s record and sources.",
  },
  {
    path: "/parties",
    title: "Parties",
    description:
      "Every party that has contested a Grenada general election since 1951: seats, votes and candidates at each election.",
  },
  {
    path: "/referendums",
    title: "Referendums",
    description:
      "Grenada’s 2016 and 2018 constitutional referendums: approval rules, results, readable local returns and gaps in the archived records.",
  },
  {
    path: "/trends",
    title: "Trends",
    description:
      "Why votes and seats differ, what turnout measures, how winning margins work, and what constituency history can tell us.",
  },
  {
    path: "/how-close",
    title: "How close was it?",
    description:
      "A historical swing calculator, changes in polling-division vote shares, votes versus seats and source limitations.",
  },
  {
    path: "/forecast",
    title: "Forecast",
    description:
      "Conditional election scenarios, historical lean, backtests and the poll reports held in this archive.",
  },
  {
    path: "/make-your-map",
    title: "Make your map",
    description:
      "Build and share a constituency scenario using historical results.",
  },
  {
    path: "/learn",
    title: "Learn",
    description:
      "Grenada’s elections, government and results through sourced explanations, worked examples and practical exercises.",
  },
  {
    path: "/register",
    title: "Voter register",
    description:
      "How Grenada’s electoral roll has changed since 2019, counted from the Parliamentary Elections Office’s published lists. Totals only, no personal details.",
  },
  {
    path: "/updates",
    title: "Updates",
    description:
      "Dated campaign updates and sources from 18 September 2026 onward.",
  },
  {
    path: "/sources",
    title: "Sources",
    description:
      "Where every number on Elections Grenada comes from: the source for each vote, the checks run, the full dataset, and every known discrepancy.",
  },
];

export interface ElectionsLlmsInput {
  readonly constituencies: readonly { slug: string; name: string }[];
  readonly elections: readonly { slug: string; title: string; date: string }[];
  readonly guides: readonly { slug: string; title: string; question: string }[];
  readonly updates: readonly {
    slug: string;
    title: string;
    dek: string;
    at: string;
  }[];
}

export function buildLlmsText(
  siteUrl: string,
  input: ElectionsLlmsInput
): string {
  const url = (path: string) => absoluteUrl(siteUrl, path);
  return llmsText({
    name: "Elections Grenada",
    summary:
      "Learn how Grenada's elections work through sourced explanations, historical results, local records and guided statistical tools.",
    details:
      "Elections Grenada is made by Barrels Grenada (https://barrels.gd/). The Sources page says where every number comes from; 2026 results are provisional.",
    sections: [
      {
        heading: "Pages",
        links: PAGES.map((page) => ({
          title: page.title,
          url: url(page.path),
          description: page.description,
        })),
      },
      {
        heading: "Elections",
        links: input.elections.map((election) => ({
          title: election.title,
          url: url(`/elections/${election.slug}`),
          description: election.date,
        })),
      },
      {
        heading: "Constituencies",
        links: input.constituencies.map((place) => ({
          title: place.name,
          url: url(`/constituencies/${place.slug}`),
        })),
      },
      {
        heading: "Guides",
        links: input.guides.map((guide) => ({
          title: guide.title,
          url: url(`/learn/${guide.slug}`),
          description: guide.question,
        })),
      },
      {
        heading: "Updates",
        links: input.updates.map((update) => ({
          title: update.title,
          url: url(`/updates/${update.slug}`),
          description: [update.at, update.dek].filter(Boolean).join(". "),
        })),
      },
    ],
  });
}
