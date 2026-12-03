"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LEGACY_HOME_ANCHORS } from "@/lib/account-sections";

/**
 * Keeps old links working. The photo block and the theme choice used to be on
 * the home page (`/#profile-photo`, `/#appearance`). A fragment never reaches
 * the server, so the home page reads it here and moves on to the new place.
 * Only the fixed fragments in `LEGACY_HOME_ANCHORS` are followed.
 */
export function LegacyHomeAnchor() {
  const router = useRouter();
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (!Object.hasOwn(LEGACY_HOME_ANCHORS, fragment)) return;
    const target = LEGACY_HOME_ANCHORS[fragment];
    if (target) router.replace(target as Route);
  }, [router]);
  return null;
}
