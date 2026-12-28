-- Step 1, Step 2 and Sealed templates are now shown on the public site too. Only Draft and Hide stay hidden.
UPDATE "template" SET "published" = ("status" IN ('step-1', 'step-2', 'published', 'sealed'));
