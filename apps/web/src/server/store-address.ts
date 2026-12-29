import "server-only";
import { db } from "./db";
import { baseStoreSlug, isStoreSlug, MAX_STORE_SLUG, MIN_STORE_SLUG, RESERVED_STORE_SLUGS, storeSlugIdeas } from "@/lib/store-slug";

/**
 * The name of a Client in the address of their shared pages (/my-shop/templates). A Client gets one from their business name, and can
 * change it. Every name they had stays theirs (table `store_address`): the newest is in use, the older ones and the hash of their "all"
 * link lead to it, so links that were sent and QR codes that were printed keep working.
 */

type Tx = Pick<typeof db, "storeAddress" | "shareLink" | "user">;

export type StoreSlugCheck =
  /** `free`: can be saved. `current`: it is the one in use. `taken`: someone else has it, or the site needs it. */
  | { state: "free" | "current" }
  | { state: "invalid"; message: string }
  | { state: "taken"; message: string; ideas: string[] };

/** The address name in use of each of these Clients. One without a name is not in the map: their link hash is the address then. */
export async function storeSlugs(userIds: string[]): Promise<Map<string, string>> {
  const rows = await db.storeAddress.findMany({ where: { userId: { in: userIds } }, orderBy: { usedAt: "asc" }, select: { userId: true, slug: true } });
  return new Map(rows.map((r) => [r.userId, r.slug])); // the newest is last, so it wins
}

/** Which of these names `userId` cannot have: reserved, of another Client, or the same as the hash of a link. */
async function unavailable(tx: Tx, userId: string, slugs: string[]): Promise<Set<string>> {
  const [names, hashes] = await Promise.all([
    tx.storeAddress.findMany({ where: { slug: { in: slugs }, userId: { not: userId } }, select: { slug: true } }),
    tx.shareLink.findMany({ where: { hash: { in: slugs } }, select: { hash: true } }),
  ]);
  return new Set([...slugs.filter((s) => RESERVED_STORE_SLUGS.has(s)), ...names.map((n) => n.slug), ...hashes.map((h) => h.hash)]);
}

/** Up to five free names close to `slug`. */
async function freeIdeas(tx: Tx, userId: string, slug: string): Promise<string[]> {
  const ideas = storeSlugIdeas(slug);
  const no = await unavailable(tx, userId, ideas);
  return ideas.filter((i) => !no.has(i)).slice(0, 5);
}

/** Give a Client without a name their first one. Called under the lock of `ensureLinks`. */
export async function ensureStoreSlug(tx: Tx, userId: string): Promise<void> {
  if ((await tx.storeAddress.count({ where: { userId } })) > 0) return;
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, businessName: true } });
  if (!user) return;
  const base = baseStoreSlug(user.businessName, user.name);
  const wanted = [base, ...storeSlugIdeas(base)];
  const no = await unavailable(tx, userId, wanted);
  for (const slug of wanted) {
    // Someone else can take the name in this very moment: then nothing is written, and the next one is tried.
    if (!no.has(slug) && (await tx.storeAddress.createMany({ data: { slug, userId }, skipDuplicates: true })).count === 1) return;
  }
}

/** Can this Client have this name? With free ones close to it when they cannot. */
export async function checkStoreSlug(userId: string, slug: string): Promise<StoreSlugCheck> {
  if (!isStoreSlug(slug)) return { state: "invalid", message: `Use ${MIN_STORE_SLUG} to ${MAX_STORE_SLUG} English letters, numbers and dashes.` };
  if ((await storeSlugs([userId])).get(userId) === slug) return { state: "current" };
  if (!(await unavailable(db, userId, [slug])).has(slug)) return { state: "free" };
  return { state: "taken", message: RESERVED_STORE_SLUGS.has(slug) ? "This name cannot be used." : "This name is already taken.", ideas: await freeIdeas(db, userId, slug) };
}

/** Use this name from now on. It is checked again here; of two Clients who save the same name at once, one gets it. */
export async function saveStoreSlug(userId: string, slug: string): Promise<StoreSlugCheck> {
  const check = await checkStoreSlug(userId, slug);
  if (check.state !== "free") return check;
  const usedAt = new Date();
  const made = await db.storeAddress.createMany({ data: { slug, userId, usedAt }, skipDuplicates: true });
  // Not made: they had this name before, or someone took it since the check.
  if (made.count === 0 && (await db.storeAddress.updateMany({ where: { slug, userId }, data: { usedAt } })).count === 0) return checkStoreSlug(userId, slug);
  return { state: "current" };
}
