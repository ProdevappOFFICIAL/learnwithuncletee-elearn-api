-- Elearn restructure: exam type -> year -> subject -> questions, no secondary classes.

-- Clear old demo questions/practice links (accounts, attempts, progress are preserved).
DELETE FROM "PracticeExamQuestion";
DELETE FROM "Question";

-- Remove obsolete class relations and tables.
ALTER TABLE "ElearnUser" DROP COLUMN "classLevelId";
DROP TABLE "QuestionClassLevel";
DROP TABLE "LessonClassLevel";
DROP TABLE "VideoClassLevel";
DROP TABLE "SubjectClassLevel";
DROP TABLE "ClassLevel";
DELETE FROM "ElearnMemberPermission" WHERE "permissionKey" = 'classes.manage';

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('OBJECTIVE', 'THEORY', 'PRACTICAL');
CREATE TYPE "CbtMode" AS ENUM ('CUSTOM', 'PRESET');
CREATE TYPE "CbtSessionStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED');

-- CreateTable ExamType
CREATE TABLE "ExamType" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "icon" TEXT NOT NULL DEFAULT 'graduation-cap',
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "showOnHome" BOOLEAN NOT NULL DEFAULT true,
    "simulatorConfig" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExamType_pkey" PRIMARY KEY ("id")
);

-- CreateTable ExamYear
CREATE TABLE "ExamYear" (
    "id" TEXT NOT NULL,
    "examTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExamYear_pkey" PRIMARY KEY ("id")
);

-- Rebuild Question columns for the new hierarchy.
ALTER TABLE "Question" DROP COLUMN "kind";
ALTER TABLE "Question" DROP COLUMN "examBody";
ALTER TABLE "Question" DROP COLUMN "examYear";
ALTER TABLE "Question" ALTER COLUMN "answerIndex" DROP NOT NULL;
ALTER TABLE "Question" ALTER COLUMN "options" SET DEFAULT '[]';
ALTER TABLE "Question"
    ADD COLUMN "examTypeId" TEXT NOT NULL,
    ADD COLUMN "examYearId" TEXT NOT NULL,
    ADD COLUMN "questionType" "QuestionType" NOT NULL DEFAULT 'OBJECTIVE',
    ADD COLUMN "modelAnswer" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "diagramUrl" TEXT,
    ADD COLUMN "order" INTEGER NOT NULL DEFAULT 0;

DROP TYPE "QuestionKind";

-- CreateTable CbtSession
CREATE TABLE "CbtSession" (
    "id" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "userId" TEXT,
    "mode" "CbtMode" NOT NULL DEFAULT 'CUSTOM',
    "examTypeId" TEXT NOT NULL,
    "subjectSummary" JSONB NOT NULL,
    "config" JSONB NOT NULL,
    "durationMins" INTEGER NOT NULL,
    "questionCount" INTEGER NOT NULL,
    "status" "CbtSessionStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "score" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "percent" INTEGER NOT NULL DEFAULT 0,
    "timeSpentSec" INTEGER NOT NULL DEFAULT 0,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "xpEarned" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CbtSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable CbtSessionQuestion
CREATE TABLE "CbtSessionQuestion" (
    "sessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "subjectId" TEXT NOT NULL,
    "chosenOption" INTEGER,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "CbtSessionQuestion_pkey" PRIMARY KEY ("sessionId","questionId")
);

-- Indexes
CREATE UNIQUE INDEX "ExamType_slug_key" ON "ExamType"("slug");
CREATE UNIQUE INDEX "ExamYear_examTypeId_year_key" ON "ExamYear"("examTypeId","year");
CREATE INDEX "ExamYear_examTypeId_year_idx" ON "ExamYear"("examTypeId","year");
CREATE INDEX "Question_scope_idx" ON "Question"("examTypeId","examYearId","subjectId","status");
CREATE UNIQUE INDEX "CbtSession_accessToken_key" ON "CbtSession"("accessToken");
CREATE INDEX "CbtSession_userId_status_idx" ON "CbtSession"("userId","status");
CREATE INDEX "CbtSession_status_expiresAt_idx" ON "CbtSession"("status","expiresAt");
CREATE INDEX "CbtSessionQuestion_questionId_idx" ON "CbtSessionQuestion"("questionId");

-- Foreign keys
ALTER TABLE "ExamYear" ADD CONSTRAINT "ExamYear_examTypeId_fkey" FOREIGN KEY ("examTypeId") REFERENCES "ExamType"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Question" ADD CONSTRAINT "Question_examTypeId_fkey" FOREIGN KEY ("examTypeId") REFERENCES "ExamType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Question" ADD CONSTRAINT "Question_examYearId_fkey" FOREIGN KEY ("examYearId") REFERENCES "ExamYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CbtSession" ADD CONSTRAINT "CbtSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ElearnUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CbtSession" ADD CONSTRAINT "CbtSession_examTypeId_fkey" FOREIGN KEY ("examTypeId") REFERENCES "ExamType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CbtSessionQuestion" ADD CONSTRAINT "CbtSessionQuestion_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CbtSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CbtSessionQuestion" ADD CONSTRAINT "CbtSessionQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
