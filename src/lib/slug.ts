import { db, eq, Ensemble } from "@db";

export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Pages directly under /ensembles, which an ensemble with the same slug could never be opened over. */
const RESERVED = new Set(["new"]);

/**
 * Whether a slug can't be used because its URL is already something else: a page of the site, or
 * another ensemble's ID. An ensemble's own ID is fine, as `findUniqueSlug` falls back to it.
 */
export function isReservedSlug(slug: string, ensembleId: string): boolean {
  return RESERVED.has(slug) || (UUID.test(slug) && slug !== ensembleId);
}

/**
 * Generate a slug from the name. If that slug is reserved or already taken, fall back to the UUID.
 */
export async function findUniqueSlug(name: string, uuid: string): Promise<string> {
  const candidate = generateSlug(name);
  if (!candidate || isReservedSlug(candidate, uuid)) return uuid;
  const existing = await db
    .select({ id: Ensemble.id })
    .from(Ensemble)
    .where(eq(Ensemble.slug, candidate))
    .get();
  return existing ? uuid : candidate;
}

/**
 * Returns the canonical URL identifier for an ensemble: slug if it has a usable one, otherwise UUID.
 */
export function getEnsembleUrlId(ensemble: { id: string; slug?: string | null }): string {
  const { id, slug } = ensemble;
  return slug && !isReservedSlug(slug, id) ? slug : id;
}
