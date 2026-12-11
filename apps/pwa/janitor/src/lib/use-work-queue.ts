import {
  createWorkOutbox,
  type WorkOutbox,
} from "@barrelsgd/pwa-kit/lib/work-outbox";
import { useEffect, useMemo, useRef } from "react";
import type { JanitorSession } from "@/lib/session";
import {
  clearQueuedWork,
  type WorkPayload,
  workSender,
  workStore,
} from "@/lib/work-queue";

/**
 * The signed-in person's work queue, made once above the tabs so waiting jobs
 * replay on `online` whichever tab is open. It is wiped when the session ends
 * by itself, on sign-out (the app) and when a different person signs in.
 */
export function useWorkQueue(
  session: JanitorSession | null,
  personId: string | null
): WorkOutbox<WorkPayload> | null {
  const lastPerson = useRef<string | null>(null);
  const queue = useMemo(() => {
    if (session === null || personId === null) {
      return null;
    }
    return createWorkOutbox<WorkPayload>({
      ownerId: personId,
      send: workSender(session),
      store: workStore(personId),
    });
  }, [session, personId]);

  useEffect(() => {
    if (lastPerson.current !== null && lastPerson.current !== personId) {
      clearQueuedWork();
    }
    lastPerson.current = personId;
  }, [personId]);

  useEffect(() => {
    if (session === null) {
      return;
    }
    return session.onEnded(() => {
      queue?.clear();
      clearQueuedWork();
    });
  }, [session, queue]);

  useEffect(() => (queue ? queue.start() : undefined), [queue]);
  return queue;
}
