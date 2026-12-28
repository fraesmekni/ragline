import type { StoreScope } from "../types";

/**
 * Returns the tenant of a store call, or throws if there is none. Every store
 * calls this first, so no read or write can happen without a tenant.
 */
export function requireTenant(scope: StoreScope | undefined): string {
  const tenantId = scope?.tenantId;
  if (typeof tenantId !== "string" || !tenantId) {
    throw new Error("Store call is missing a tenantId; every operation must be scoped.");
  }
  return tenantId;
}
