import "server-only";

import {
  adminMailingListSchema,
  adminMailingListsSchema,
  paginatedResponseAdminListSubscriberSchema,
} from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import { getAuthConfig } from "@/lib/auth-config";
import type { SubscriberStatusFilter } from "@/lib/mailing-list-form";

// Admin-zone mailing list reads (#2646). Needs `subscriptions.read`; superusers pass.
// FastAPI pages, filters, nulls unsubscribed addresses and audits every people read.

export function listMailingLists(accessToken: string) {
  return authApiFetch(
    getAuthConfig(),
    "/subscriptions/admin/lists",
    adminMailingListsSchema,
    { accessToken }
  );
}

export function getMailingList(accessToken: string, listKey: string) {
  return authApiFetch(
    getAuthConfig(),
    `/subscriptions/admin/lists/${encodeURIComponent(listKey)}`,
    adminMailingListSchema,
    { accessToken }
  );
}

export function listSubscribers(
  accessToken: string,
  listKey: string,
  filters: {
    page: number;
    size: number;
    status: SubscriberStatusFilter | undefined;
  }
) {
  const params = new URLSearchParams({
    page: String(filters.page),
    size: String(filters.size),
  });
  if (filters.status) params.set("status", filters.status);
  return authApiFetch(
    getAuthConfig(),
    `/subscriptions/admin/lists/${encodeURIComponent(listKey)}/subscribers?${params}`,
    paginatedResponseAdminListSubscriberSchema,
    { accessToken }
  );
}
