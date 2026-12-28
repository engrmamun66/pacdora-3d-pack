/**
 * Seed the starter template categories. Templates are not seeded: admins add them.
 * Safe to run repeatedly: `npx prisma db seed`.
 */
import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { CATEGORY_KINDS, SEED_CATEGORIES } from "../src/lib/category-data";
import { slugify } from "../src/lib/slug";

config({ path: ".env.local" });
config();

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

async function seedCategories() {
  // Create what is missing; never overwrite names or order an admin has changed.
  for (const { kind } of CATEGORY_KINDS) {
    const names = SEED_CATEGORIES[kind];
    for (const [i, name] of names.entries()) {
      const slug = slugify(name);
      await db.templateCategory.upsert({
        where: { kind_slug: { kind, slug } },
        create: { kind, slug, name, sortOrder: (i + 1) * 10 },
        update: {},
      });
    }
    console.log(`categories ${kind}: ${names.length}`);
  }
}

async function main() {
  await seedCategories();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
