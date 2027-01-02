-- CreateTable
CREATE TABLE "QuestionScanSharedDraft" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "caption" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "diagramUrl" TEXT,
    "diagramDescription" TEXT NOT NULL DEFAULT '',
    "pageIndex" INTEGER NOT NULL DEFAULT 0,
    "sourceQuestionNumbers" JSONB,
    "contentStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "importedSharedContentId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionScanSharedDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuestionScanSharedDraft_jobId_key_key" ON "QuestionScanSharedDraft"("jobId", "key");
CREATE INDEX "QuestionScanSharedDraft_jobId_pageIndex_idx" ON "QuestionScanSharedDraft"("jobId", "pageIndex");
ALTER TABLE "QuestionScanSharedDraft" ADD CONSTRAINT "QuestionScanSharedDraft_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "QuestionScanJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
