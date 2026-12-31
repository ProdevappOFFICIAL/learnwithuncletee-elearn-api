-- Icon keys rendered by the web app (Lucide) instead of emojis
ALTER TABLE "Subject" ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'book-open';
ALTER TABLE "VideoLesson" ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'video';
ALTER TABLE "Article" ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'newspaper';
ALTER TABLE "UpcomingExam" ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'calendar-days';
