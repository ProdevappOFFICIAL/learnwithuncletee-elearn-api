-- CreateTable ExamSchool
CREATE TABLE "ExamSchool" (
    "id" TEXT NOT NULL,
    "examTypeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExamSchool_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExamSchool_examTypeId_slug_key" ON "ExamSchool"("examTypeId", "slug");
CREATE INDEX "ExamSchool_examTypeId_order_idx" ON "ExamSchool"("examTypeId", "order");
ALTER TABLE "ExamSchool" ADD CONSTRAINT "ExamSchool_examTypeId_fkey" FOREIGN KEY ("examTypeId") REFERENCES "ExamType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ExamType toggle
ALTER TABLE "ExamType" ADD COLUMN "usesExamSchools" BOOLEAN NOT NULL DEFAULT false;

-- Flexible ExamYear labels + optional ExamSchool
ALTER TABLE "ExamYear" ADD COLUMN "examSchoolId" TEXT;
ALTER TABLE "ExamYear" ADD COLUMN "label" TEXT;
UPDATE "ExamYear" SET "label" = "year"::TEXT WHERE "label" IS NULL;
ALTER TABLE "ExamYear" ALTER COLUMN "label" SET NOT NULL;
ALTER TABLE "ExamYear" ALTER COLUMN "year" DROP NOT NULL;

ALTER TABLE "ExamYear" DROP CONSTRAINT IF EXISTS "ExamYear_examTypeId_year_key";
DROP INDEX IF EXISTS "ExamYear_examTypeId_year_idx";
DROP INDEX IF EXISTS "ExamYear_examTypeId_year_key";
CREATE INDEX "ExamYear_examTypeId_label_idx" ON "ExamYear"("examTypeId", "label");
CREATE INDEX "ExamYear_examSchoolId_label_idx" ON "ExamYear"("examSchoolId", "label");
ALTER TABLE "ExamYear" ADD CONSTRAINT "ExamYear_examSchoolId_fkey" FOREIGN KEY ("examSchoolId") REFERENCES "ExamSchool"("id") ON DELETE CASCADE ON UPDATE CASCADE;
