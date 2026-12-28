import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  // "@/..." means apps/web/src, as in its tsconfig.
  resolve: { alias: { "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)) } },
  test: { include: ["packages/*/test/**/*.test.ts", "apps/web/src/lib/**/*.test.ts", "apps/web/src/components/**/*.test.ts", "apps/web/src/server/**/*.test.ts"] },
});
