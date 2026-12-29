import type { FilterValue, MetadataFilter } from "./types";

const MAX_VALUES = 100;

function isFilterValue(v: unknown): v is FilterValue {
  return (
    typeof v === "string" ||
    typeof v === "boolean" ||
    (typeof v === "number" && isFinite(v))
  );
}

/**
 * Checks a metadata filter before it reaches a store. Keys are plain field
 * names (no "$", no "."), so a filter can never become a database operator or
 * reach outside `metadata`, e.g. to the tenant id.
 */
export function validateFilter(filter: unknown): MetadataFilter {
  if (typeof filter !== "object" || filter === null || Array.isArray(filter)) {
    throw new Error('filter must be an object, e.g. { category: "tents" }.');
  }
  for (const [key, value] of Object.entries(filter)) {
    if (!key || key.startsWith("$") || key.includes(".")) {
      throw new Error(
        `Invalid filter field "${key}": use a plain metadata field name, without "$" or ".".`,
      );
    }
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (values.length === 0) {
      throw new Error(
        `Filter field "${key}" has an empty list: give at least one value.`,
      );
    }
    if (values.length > MAX_VALUES) {
      throw new Error(`Filter field "${key}" has more than ${MAX_VALUES} values.`);
    }
    if (!values.every(isFilterValue)) {
      throw new Error(
        `Filter field "${key}" must be a string, number or boolean, or a list of them.`,
      );
    }
  }
  return filter as MetadataFilter;
}

/**
 * True when the metadata matches every field of the filter. A list means
 * "any of these values". A metadata field holding a list matches when any of
 * its items matches, as in MongoDB.
 */
export function matchesFilter(
  metadata: Record<string, unknown> | undefined,
  filter: MetadataFilter | undefined,
): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([key, expected]) => {
    const wanted: FilterValue[] = Array.isArray(expected) ? expected : [expected];
    const actual = metadata && Object.hasOwn(metadata, key) ? metadata[key] : undefined;
    const items: unknown[] = Array.isArray(actual) ? actual : [actual];
    return items.some((item) => wanted.some((w) => w === item));
  });
}
