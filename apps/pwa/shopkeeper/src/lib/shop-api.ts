// The Shop Keeper calls: sign-in by emailed code, the person's businesses and the
// slice 0 product list. Every answer must match the generated schema before a
// screen shows it. The organisation is named in X-Barrels-Organisation.

import {
  authAppEmailCodeStart,
  authAppEmailCodeVerify,
  commerceListMyOrganisations,
  commerceListMyOrganisationsResponseSchema,
  commerceOrgListProducts,
  commerceOrgListProductsResponseSchema,
} from "@barrelsgd/api-client";
import { failed, invalidResponse, type Outcome } from "@/lib/problems";
import { parseLogin, type ShopSession } from "@/lib/session";

/** The app's name in the sign-in routes (`/auth/apps/{app}/...`). */
export const SHOP_APP = "shopkeeper";

const REQUEST_TIMEOUT_MS = 15_000;
/** The first page of products; the till list pages arrive with the selling slice. */
const PRODUCT_PAGE_SIZE = 50;

export interface BusinessChoice {
  readonly id: string;
  readonly name: string;
  readonly role: "owner" | "admin" | "member";
}

export interface ProductChoice {
  readonly currency: string | null;
  readonly currentPriceMinor: number | null;
  readonly id: string;
  readonly name: string;
}

/** Asks for a 6-digit code by email. The reply is the same for every address. */
export async function requestEmailCode(
  session: ShopSession,
  email: string
): Promise<Outcome<true>> {
  session.prepare();
  try {
    await authAppEmailCodeStart({
      path: { app: SHOP_APP },
      body: { email },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { ok: true, value: true };
  } catch (error) {
    return failed(error, "shopkeeper-sign-in");
  }
}

/** Checks the emailed code and, when it passes, stores the session on `session`. */
export async function verifyEmailCode(
  session: ShopSession,
  email: string,
  code: string
): Promise<Outcome<true>> {
  session.prepare();
  try {
    const { data } = await authAppEmailCodeVerify({
      path: { app: SHOP_APP },
      body: { email, code },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    session.adopt(parseLogin(data));
    return { ok: true, value: true };
  } catch (error) {
    return failed(error, "shopkeeper-sign-in");
  }
}

/** The businesses this person may use Shop Keeper for, by name. */
export async function listBusinesses(
  session: ShopSession
): Promise<Outcome<BusinessChoice[]>> {
  try {
    const data = await session.call(async () => {
      const response = await commerceListMyOrganisations({
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.data;
    });
    const parsed = commerceListMyOrganisationsResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw invalidResponse();
    }
    return {
      ok: true,
      value: parsed.data.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
      })),
    };
  } catch (error) {
    return failed(error, "shopkeeper-businesses");
  }
}

/** The business's products, each with the price in force now. Read only. */
export async function listProducts(
  session: ShopSession,
  businessId: string
): Promise<Outcome<ProductChoice[]>> {
  try {
    const data = await session.call(async () => {
      const response = await commerceOrgListProducts({
        query: { page: 1, size: PRODUCT_PAGE_SIZE },
        headers: { "X-Barrels-Organisation": businessId },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.data;
    });
    const parsed = commerceOrgListProductsResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw invalidResponse();
    }
    return {
      ok: true,
      value: parsed.data.data.map((product) => ({
        id: product.id,
        name: product.name,
        currentPriceMinor: product.current_price?.amount_minor ?? null,
        currency: product.current_price?.currency ?? null,
      })),
    };
  } catch (error) {
    return failed(error, "shopkeeper-products");
  }
}
