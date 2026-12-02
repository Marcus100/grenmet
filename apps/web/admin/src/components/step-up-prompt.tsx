"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { StepUpForm } from "@/components/step-up-form";
import { isStepUpNotice, STEP_UP_PROBLEM_TEXT } from "@/lib/step-up";

/** The current address without `?notice=`, keeping every other parameter. */
function withoutNotice(): Route {
  const url = new URL(window.location.href);
  url.searchParams.delete("notice");
  return `${url.pathname}${url.search}` as Route;
}

/**
 * The problem and the code form. Cancel hides both and drops the notice from
 * the address; this component then unmounts, so the next refusal (a new
 * redirect with the notice) mounts it afresh.
 */
function StepUpNotice() {
  const router = useRouter();
  const [cancelled, setCancelled] = useState(false);
  if (cancelled) return null;

  function cancel() {
    setCancelled(true);
    router.replace(withoutNotice(), { scroll: false });
  }

  return (
    <div className="space-y-2">
      <p className="rounded-md border px-3 py-2 text-sm" role="alert">
        Problem: {STEP_UP_PROBLEM_TEXT}
      </p>
      <StepUpForm onCancel={cancel} />
    </div>
  );
}

/**
 * Put on a page whose action was refused with `step_up_required`. The action
 * redirects here with `?notice=step-up-required`; the form appears inline,
 * on the same page, with focus in the code input. Renders nothing for any
 * other notice.
 */
export function StepUpPrompt({ code }: { code: string | undefined }) {
  return isStepUpNotice(code) ? <StepUpNotice /> : null;
}
