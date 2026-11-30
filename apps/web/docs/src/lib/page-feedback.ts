import { feedbackSendPageFeedback, ResponseError } from "@barrelsgd/api-client";
import { FEEDBACK_SITE, type FeedbackInput } from "@/lib/feedback";

export type PageFeedbackResult = { ok: true } | { ok: false; message: string };

/**
 * Posts a "Was this page helpful?" answer straight from the browser to FastAPI
 * (`POST /api/v1/feedback`) at the API origin chosen when the site was built.
 * The API checks the Turnstile token and rate-limits; no personal data is sent.
 *
 * Answers the API refuses (400 verification, 429 rate limit, other 4xx/5xx) come
 * back as `{ ok: false }` with a message for the reader. Network failures and
 * anything else are thrown, so the caller can report them.
 */
export async function submitPageFeedback({
  apiUrl,
  input,
}: {
  apiUrl: string;
  input: FeedbackInput;
}): Promise<PageFeedbackResult> {
  try {
    await feedbackSendPageFeedback({
      baseURL: apiUrl,
      body: {
        site: FEEDBACK_SITE,
        page_path: input.pagePath,
        helpful: input.helpful,
        comment: input.comment || null,
        turnstile_token: input.turnstileToken,
      },
    }).unwrap();
    return { ok: true };
  } catch (error) {
    if (error instanceof ResponseError) {
      if (error.status === 400) {
        return { ok: false, message: "Verification failed. Please try again." };
      }
      if (error.status === 429) {
        return {
          ok: false,
          message: "Too many answers. Please try again shortly.",
        };
      }
      return { ok: false, message: "We could not save your feedback." };
    }
    throw error;
  }
}
