-- More than one product image per template, and the artwork the pictures are taken with. An image that is there already stays the main one.
ALTER TABLE "template" ADD COLUMN "productImageKeys" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "template" ADD COLUMN "productArtworkId" TEXT;
UPDATE "template" SET "productImageKeys" = ARRAY["productImageKey"] WHERE "productImageKey" IS NOT NULL;

CREATE INDEX "template_productArtworkId_idx" ON "template"("productArtworkId");

ALTER TABLE "template" ADD CONSTRAINT "template_productArtworkId_fkey" FOREIGN KEY ("productArtworkId") REFERENCES "artwork_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;
