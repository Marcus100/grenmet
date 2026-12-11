/**
 * Fills a field that carries a credential or a one-time code (#2902 review). A
 * failed fill rethrows a message that names the field and never the value, so
 * no password, code or email reaches the call log, the report or the test
 * results. Playwright's own fill errors can echo the value they were given.
 * No Playwright import, so the guardrail test can exercise it with a fake.
 */
export interface Fillable {
  fill: (value: string) => Promise<unknown>;
}

export async function fillSecret(
  target: Fillable,
  value: string,
  name: string
): Promise<void> {
  try {
    await target.fill(value);
  } catch {
    throw new Error(`could not fill ${name}; the value is not shown`);
  }
}
