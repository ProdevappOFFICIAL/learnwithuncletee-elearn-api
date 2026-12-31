import 'dotenv/config';
import { prisma } from '../lib/prisma';
import { CronService } from '../modules/assessment/assessment.service';

/**
 * Render Cron Job entrypoint: adds the current year (Africa/Lagos) to every
 * active exam type if it is missing. Safe to run daily; it is idempotent.
 */
async function main() {
  const result = await CronService.ensureCurrentExamYear();
  console.log(
    `Exam years synced for ${result.year}: ${result.added.length} added${
      result.added.length ? ` (${result.added.map((item) => item.slug).join(', ')})` : ''
    }.`,
  );
}

main()
  .catch((error) => {
    console.error(error?.message ?? error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
