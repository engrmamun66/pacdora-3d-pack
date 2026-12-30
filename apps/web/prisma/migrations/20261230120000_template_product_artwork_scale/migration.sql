-- How large the artwork on a template's product images is: 1 = it covers the whole sheet once, smaller = it repeats.
ALTER TABLE "template" ADD COLUMN "productArtworkScale" DOUBLE PRECISION NOT NULL DEFAULT 1;
