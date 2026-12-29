import { SLUG_PATTERN, slugify } from "./slug";

/** The name of a Client in the address of their shared pages: /my-shop/templates. One name belongs to one Client. */
export const MIN_STORE_SLUG = 3;
export const MAX_STORE_SLUG = 40;

/**
 * Names no Client can take: the first part of every address of the site itself (a test compares this list with the `app` folder),
 * and words the site may need later or that would look official.
 */
export const RESERVED_STORE_SLUGS: ReadonlySet<string> = new Set([
  ...["api", "dashboard", "dielines", "doraadmin", "editor", "forgot-password", "login", "materials", "my-dashboard", "projects", "register", "reset-password", "template", "templates"],
  ...["about", "account", "admin", "administrator", "app", "assets", "billing", "blog", "careers", "cart", "category", "checkout", "client", "clients", "contact", "customer", "customers", "design", "designs", "dieline", "docs", "download", "downloads", "faq", "features", "files", "fonts", "forum", "help", "home", "images", "img", "index", "jobs", "legal", "logout", "mail", "media", "news", "null", "official", "order", "orders", "payment", "payments", "portal", "pricing", "privacy", "product", "products", "profile", "public", "robots", "search", "security", "settings", "shop", "shops", "sign-in", "sign-up", "signin", "signup", "sitemap", "static", "status", "store", "stores", "superadmin", "support", "system", "terms", "undefined", "upload", "uploads", "user", "users", "www"],
]);

export const isStoreSlug = (s: string) => s.length >= MIN_STORE_SLUG && s.length <= MAX_STORE_SLUG && SLUG_PATTERN.test(s);

/** What is typed, as it will look in the address: "My Shop" -> "my-shop". A dash at the end stays, so the next word can be typed. */
export function typedStoreSlug(input: string): string {
  const slug = slugify(input);
  return (slug && /[^a-z0-9]$/i.test(input) ? `${slug}-` : slug).slice(0, MAX_STORE_SLUG);
}

/** `s` cut to `max` characters, without a dash at the end. */
const cut = (s: string, max: number) => s.slice(0, max).replace(/-+$/, "");

/** The first name to try for a Client: from the business name, else their own name; "shop" when neither has Latin letters or digits. */
export function baseStoreSlug(businessName: string | null | undefined, name: string | null | undefined): string {
  const base = cut(slugify(businessName ?? "") || slugify(name ?? ""), MAX_STORE_SLUG);
  if (!base) return "shop";
  return base.length < MIN_STORE_SLUG ? `${base}-shop` : base;
}

/** Names close to `base` for when it is taken: the same words with a number, letters, or both at the end. `random` gives 0 (included) to 1 (not included). */
export function storeSlugIdeas(base: string, random: () => number = Math.random): string[] {
  const root = cut(base, MAX_STORE_SLUG - 4) || "shop";
  const number = (from: number, to: number) => String(from + Math.floor(random() * (to - from + 1)));
  const letter = () => "bcdfghjkmnpqrstvwxz"[Math.floor(random() * 19)]!; // no vowels: the letters never spell a word
  const round = () => [number(2, 9), number(10, 99), `${letter()}${number(2, 9)}`, `${number(2, 9)}${letter()}`, `${letter()}${letter()}`, number(100, 999)];
  return [...new Set([...round(), ...round(), ...round()].map((end) => `${root}-${end}`))];
}
