import { StepUpForm } from "@/components/step-up-form";
import { isStepUpNotice, STEP_UP_PROBLEM_TEXT } from "@/lib/step-up";

/**
 * Put on a page whose action was refused with `step_up_required`. The action
 * redirects here with `?notice=step-up-required`; the form appears inline,
 * on the same page. Renders nothing for any other notice.
 */
export function StepUpPrompt({ code }: { code: string | undefined }) {
  if (!isStepUpNotice(code)) return null;
  return (
    <div className="space-y-2">
      <p className="rounded-md border px-3 py-2 text-sm" role="alert">
        Problem: {STEP_UP_PROBLEM_TEXT}
      </p>
      <StepUpForm />
    </div>
  );
}
