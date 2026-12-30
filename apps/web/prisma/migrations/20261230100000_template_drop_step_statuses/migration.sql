-- The statuses "Step 1" and "Step 2" are gone. They were shown on the public site, so their templates become Published and stay there.
UPDATE "template" SET "status" = 'published', "published" = true WHERE "status" IN ('step-1', 'step-2');
