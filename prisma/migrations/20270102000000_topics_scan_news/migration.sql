-- Topics, AI question scan jobs, and news cover images.

CREATE TABLE "Topic" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'PUBLISHED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Topic_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Topic_subjectId_slug_key" ON "Topic"("subjectId", "slug");
CREATE INDEX "Topic_subjectId_order_idx" ON "Topic"("subjectId", "order");
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill one Topic per distinct non-empty (subject, topic) pair.
WITH source AS (
    SELECT DISTINCT "subjectId", btrim("topic") AS name
    FROM "Question"
    WHERE btrim("topic") <> ''
),
normalized AS (
    SELECT "subjectId", name,
           trim(both '-' from lower(regexp_replace(name, '[^a-zA-Z0-9]+', '-', 'g'))) AS base
    FROM source
),
numbered AS (
    SELECT "subjectId", name, COALESCE(NULLIF(base, ''), 'topic') AS base,
           row_number() OVER (PARTITION BY "subjectId", COALESCE(NULLIF(base, ''), 'topic') ORDER BY name) AS rn
    FROM normalized
)
INSERT INTO "Topic" ("id", "subjectId", "name", "slug", "description", "order", "status", "createdAt", "updatedAt")
SELECT
    md5(random()::text || clock_timestamp()::text || "subjectId" || name),
    "subjectId",
    name,
    CASE WHEN rn = 1 THEN base ELSE base || '-' || rn END,
    '',
    0,
    'PUBLISHED',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM numbered;

ALTER TABLE "Question" ADD COLUMN "topicId" TEXT;
UPDATE "Question" q
SET "topicId" = t."id"
FROM "Topic" t
WHERE t."subjectId" = q."subjectId" AND t."name" = btrim(q."topic");
ALTER TABLE "Question" DROP COLUMN "topic";
CREATE INDEX "Question_topicId_idx" ON "Question"("topicId");
ALTER TABLE "Question" ADD CONSTRAINT "Question_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Article" ADD COLUMN "coverUrl" TEXT;

CREATE TYPE "QuestionScanStatus" AS ENUM ('QUEUED', 'PROCESSING', 'REVIEW_READY', 'FAILED', 'IMPORTED');

CREATE TABLE "QuestionScanJob" (
    "id" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "examTypeId" TEXT NOT NULL,
    "examYearId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "status" "QuestionScanStatus" NOT NULL DEFAULT 'QUEUED',
    "stage" TEXT NOT NULL DEFAULT '',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "result" JSONB,
    "usage" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "QuestionScanJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QuestionScanJob_createdById_createdAt_idx" ON "QuestionScanJob"("createdById", "createdAt");
CREATE INDEX "QuestionScanJob_status_idx" ON "QuestionScanJob"("status");

CREATE TABLE "QuestionScanPage" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "pageIndex" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'image/jpeg',
    "dataUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuestionScanPage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QuestionScanPage_jobId_pageIndex_idx" ON "QuestionScanPage"("jobId", "pageIndex");
ALTER TABLE "QuestionScanPage" ADD CONSTRAINT "QuestionScanPage_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "QuestionScanJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
