"use client";

import { SearchIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

const loadDialog = () => import("@/components/site-search-dialog");

// The dialog (command list, dialog primitives, search ranking) is fetched on
// first use, so it stays out of the first-load JavaScript of every page. It
// is an overlay that is closed at first paint: nothing on the page waits for
// it or moves when it arrives.
const SiteSearchDialog = dynamic(
  () => loadDialog().then((m) => m.SiteSearchDialog),
  { ssr: false }
);

/** Starts the download early (pointer over the button, keyboard focus on it). */
function warmDialog() {
  loadDialog().catch(() => {
    // Offline or a failed download: opening the search asks again.
  });
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * Site search: the masthead button and the `/` key. The dialog itself is
 * `SiteSearchDialog`; it mounts on first open and then stays mounted, so its
 * close transition and focus return work.
 */
export function SiteSearch({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "/" && !isTyping(event.target)) {
        event.preventDefault();
        setMounted(true);
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        aria-keyshortcuts="/"
        aria-label="Search the site"
        className={cn(
          "hover:bg-gm-text-inverse/10 flex size-11 items-center justify-center rounded-md",
          className
        )}
        onClick={() => {
          setMounted(true);
          setOpen(true);
        }}
        onFocus={warmDialog}
        onPointerEnter={warmDialog}
        type="button"
      >
        <SearchIcon aria-hidden="true" className="size-5" />
      </button>
      {mounted ? <SiteSearchDialog onOpenChange={setOpen} open={open} /> : null}
    </>
  );
}
