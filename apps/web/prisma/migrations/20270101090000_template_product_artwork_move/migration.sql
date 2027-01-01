-- How far the artwork on a template's product images is moved over the box, to the right and down, in shares of the picture's own size there. 0 = in the middle.
ALTER TABLE "template" ADD COLUMN "productArtworkX" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "productArtworkY" DOUBLE PRECISION NOT NULL DEFAULT 0;
