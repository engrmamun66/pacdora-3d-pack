-- The names in the address of a Client's shared pages (/my-shop/templates). The newest one is in use, the older ones lead to it.
CREATE TABLE "store_address" (
    "slug" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_address_pkey" PRIMARY KEY ("slug")
);

CREATE INDEX "store_address_userId_usedAt_idx" ON "store_address"("userId", "usedAt");
ALTER TABLE "store_address" ADD CONSTRAINT "store_address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
