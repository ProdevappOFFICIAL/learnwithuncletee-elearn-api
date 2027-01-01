-- CreateEnum
CREATE TYPE "QuestionFormat" AS ENUM ('MCQ_SINGLE', 'MCQ_MULTIPLE', 'FILL_BLANK', 'THEORY', 'PRACTICAL');

-- AlterTable Question
ALTER TABLE "Question"
  ADD COLUMN "questionFormat" "QuestionFormat" NOT NULL DEFAULT 'MCQ_SINGLE',
  ADD COLUMN "answerConfig" JSONB,
  ADD COLUMN "sharedContentId" TEXT;

UPDATE "Question" SET "questionFormat" = 'THEORY' WHERE "questionType" = 'THEORY';
UPDATE "Question" SET "questionFormat" = 'PRACTICAL' WHERE "questionType" = 'PRACTICAL';

-- CreateTable SharedContent
CREATE TABLE "SharedContent" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "caption" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "status" "ContentStatus" NOT NULL DEFAULT 'PUBLISHED',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedContent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SharedContent_subjectId_status_idx" ON "SharedContent"("subjectId", "status");

ALTER TABLE "SharedContent"
  ADD CONSTRAINT "SharedContent_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Question_sharedContentId_idx" ON "Question"("sharedContentId");

ALTER TABLE "Question"
  ADD CONSTRAINT "Question_sharedContentId_fkey" FOREIGN KEY ("sharedContentId") REFERENCES "SharedContent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable QuestionTopic (many-to-many) and backfill existing single topics
CREATE TABLE "QuestionTopic" (
    "questionId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionTopic_pkey" PRIMARY KEY ("questionId", "topicId")
);

CREATE INDEX "QuestionTopic_topicId_idx" ON "QuestionTopic"("topicId");

ALTER TABLE "QuestionTopic"
  ADD CONSTRAINT "QuestionTopic_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuestionTopic"
  ADD CONSTRAINT "QuestionTopic_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "QuestionTopic" ("questionId", "topicId")
SELECT "id", "topicId" FROM "Question" WHERE "topicId" IS NOT NULL
ON CONFLICT ("questionId", "topicId") DO NOTHING;

ALTER TABLE "Question" DROP CONSTRAINT IF EXISTS "Question_topicId_fkey";
DROP INDEX IF EXISTS "Question_topicId_idx";
ALTER TABLE "Question" DROP COLUMN "topicId";

-- Scanner streaming / resumability
ALTER TABLE "QuestionScanJob" ADD COLUMN "heartbeatAt" TIMESTAMP(3);

ALTER TABLE "QuestionScanPage"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "extracted" JSONB,
  ADD COLUMN "error" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "QuestionScanPage" ALTER COLUMN "updatedAt" DROP DEFAULT;

CREATE TABLE "QuestionScanDraft" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "pageIndex" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL DEFAULT 0,
    "sourceQuestionNumber" INTEGER NOT NULL DEFAULT 0,
    "stage" TEXT NOT NULL DEFAULT 'EXTRACTED',
    "data" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "importedQuestionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionScanDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QuestionScanDraft_jobId_pageIndex_position_idx" ON "QuestionScanDraft"("jobId", "pageIndex", "position");
CREATE INDEX "QuestionScanDraft_jobId_updatedAt_idx" ON "QuestionScanDraft"("jobId", "updatedAt");

ALTER TABLE "QuestionScanDraft"
  ADD CONSTRAINT "QuestionScanDraft_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "QuestionScanJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
