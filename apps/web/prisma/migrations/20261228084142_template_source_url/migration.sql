-- Page an imported template was drawn from, for super admins to compare. Null = none.
ALTER TABLE "template" ADD COLUMN "sourceUrl" TEXT;
