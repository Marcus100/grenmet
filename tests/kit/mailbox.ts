/**
 * The mail catcher's mailbox for the browser journeys: reads the emails the API
 * sends in the CI and local test stack (Mailpit, HTTP API on :8025). It never
 * runs against staging or production, which send through Resend; it refuses any
 * address that is not this machine. This file imports nothing from the kit or
 * Playwright, so node can test it.
 */

const DEFAULT_URL = "http://127.0.0.1:8025";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const TRAILING_SLASHES = /\/+$/u;
const SIX_DIGITS = /(?<![0-9])[0-9]{6}(?![0-9])/u;
const POLL_MS = 250;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface MailSummary {
  /** The catcher's id for the message, used to read its body. */
  id: string;
  /** When the catcher received it, in milliseconds since 1970. */
  receivedAt: number;
  subject: string;
  /** Recipient addresses, lower case. */
  to: string[];
}

export interface MailWait {
  /** Ignore mail received before this time (ms); use it when an address gets a second code. */
  since?: number;
  /** Keep only messages whose subject matches. */
  subject?: RegExp;
  /** Give up after this long; default 20 seconds. */
  timeoutMs?: number;
  /** The recipient address. */
  to: string;
}

export interface Mailbox {
  /** The plain text of a message. */
  text: (id: string) => Promise<string>;
  /** Wait for the 6-digit code in a message to this address (subject first, then body). */
  waitForCode: (wait: MailWait) => Promise<string>;
  /** Wait for a message to this address; the newest match. */
  waitForMail: (wait: MailWait) => Promise<MailSummary>;
}

export interface MailboxOptions {
  /** The clock, for tests. */
  now?: () => number;
  /** The HTTP call, for tests; defaults to `fetch`. */
  request?: (
    url: string
  ) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  /** The pause between polls, for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** True when the mail catcher address points at this machine. */
export function isLoopbackMailbox(baseUrl: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** The catcher address from the environment, or the local default. */
export function mailboxUrl(env: Record<string, string | undefined>): string {
  return env.MAILPIT_URL || DEFAULT_URL;
}

/** The first standalone 6-digit number in the text, or undefined. */
export function extractCode(text: string): string | undefined {
  return SIX_DIGITS.exec(text)?.[0];
}

interface RawAddress {
  Address?: unknown;
}
interface RawMessage {
  Created?: unknown;
  ID?: unknown;
  Subject?: unknown;
  To?: unknown;
}

/** Reads the catcher's message list (`/api/v1/search`); skips entries it cannot read. */
export function parseMessages(payload: unknown): MailSummary[] {
  const list = (payload as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(list)) return [];
  const summaries: MailSummary[] = [];
  for (const entry of list as RawMessage[]) {
    const received = Date.parse(String(entry.Created));
    if (
      typeof entry.ID !== "string" ||
      typeof entry.Subject !== "string" ||
      Number.isNaN(received)
    ) {
      continue;
    }
    const to = Array.isArray(entry.To)
      ? (entry.To as RawAddress[])
          .map((recipient) => String(recipient.Address ?? "").toLowerCase())
          .filter(Boolean)
      : [];
    summaries.push({
      id: entry.ID,
      subject: entry.Subject,
      to,
      receivedAt: received,
    });
  }
  return summaries;
}

function defaultRequest(url: string) {
  return fetch(url);
}

export function createMailbox(
  baseUrl: string,
  options: MailboxOptions = {}
): Mailbox {
  if (!isLoopbackMailbox(baseUrl)) {
    throw new Error(
      "The mail catcher is for the local and CI test stack only; MAILPIT_URL must be localhost, 127.0.0.1 or [::1]."
    );
  }
  const root = baseUrl.replace(TRAILING_SLASHES, "");
  const now = options.now ?? Date.now;
  const request = options.request ?? defaultRequest;
  const pause =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function getJson(path: string): Promise<unknown> {
    const response = await request(`${root}${path}`);
    if (!response.ok) {
      throw new Error(
        `The mail catcher answered ${response.status} for ${path}.`
      );
    }
    return response.json();
  }

  async function waitForMail(wait: MailWait): Promise<MailSummary> {
    const to = wait.to.toLowerCase();
    const since = wait.since ?? 0;
    const deadline = now() + (wait.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const query = encodeURIComponent(`to:"${to}"`);
    while (true) {
      const messages = parseMessages(
        await getJson(`/api/v1/search?query=${query}&limit=50`)
      )
        .filter(
          (message) =>
            message.to.includes(to) &&
            message.receivedAt >= since &&
            (wait.subject ? wait.subject.test(message.subject) : true)
        )
        .sort((a, b) => b.receivedAt - a.receivedAt);
      if (messages[0]) return messages[0];
      if (now() >= deadline) {
        throw new Error(
          `No email to ${to} reached the mail catcher within ${wait.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms.`
        );
      }
      await pause(POLL_MS);
    }
  }

  async function text(id: string): Promise<string> {
    const message = (await getJson(
      `/api/v1/message/${encodeURIComponent(id)}`
    )) as { Text?: unknown } | null;
    return typeof message?.Text === "string" ? message.Text : "";
  }

  async function waitForCode(wait: MailWait): Promise<string> {
    const mail = await waitForMail(wait);
    const code = extractCode(mail.subject) ?? extractCode(await text(mail.id));
    if (!code) {
      throw new Error(
        `The email to ${wait.to} (${mail.subject}) holds no 6-digit code.`
      );
    }
    return code;
  }

  return { waitForCode, waitForMail, text };
}
