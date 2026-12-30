-- Split templates: boxes made of separate pieces (hard boards and papers). 0 = an ordinary template, else the number of pieces.
ALTER TABLE "template" ADD COLUMN "splitPieces" INTEGER NOT NULL DEFAULT 0;
