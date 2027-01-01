import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import appConfig from './configs/app.config';
import Constant from './configs/app.constant';
import { connectDatabase } from './lib/prisma';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { isAllowedOrigin } from './utils/origins';
import authRoutes from './modules/auth/auth.routes';
import meRoutes from './modules/me/me.routes';
import publicRoutes from './modules/public/public.routes';
import { QuestionScanService } from './modules/assessment/question-scan.service';
import adminRoutes from './modules/admin/admin.routes';

process.on('unhandledRejection', (reason: unknown) => {
  console.error(`[${new Date().toISOString()}] UNHANDLED REJECTION:`, reason);
  setTimeout(() => process.exit(1), 5_000).unref();
});

process.on('uncaughtException', (err: Error) => {
  console.error(`[${new Date().toISOString()}] UNCAUGHT EXCEPTION:`, err);
  process.exit(1);
});

const app = express();

if (!process.env.TRUST_PROXY_HOPS && process.env.NODE_ENV === 'production') {
  process.env.TRUST_PROXY_HOPS = '1';
}
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
app.disable('x-powered-by');

// Baseline security headers.
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) callback(null, true);
      else callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-cbt-token'],
    credentials: false,
    maxAge: 600,
  }),
);

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Health check.
app.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: Constant.WELCOME_MESSAGE,
    data: { name: Constant.APP_NAME, time: new Date().toISOString() },
  });
});

// Elearn routes only — no school endpoints live on this service.
app.use(Constant.AUTH_ROUTER, authRoutes);
app.use(Constant.ME_ROUTER, meRoutes);
app.use(Constant.PUBLIC_ROUTER, publicRoutes);
app.use(Constant.ADMIN_ROUTER, adminRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

connectDatabase().then(() => {
  QuestionScanService.startWorker();
  app.listen(appConfig.port, () => {
    console.log(`Learnwithuncletee Elearn API running on port ${appConfig.port}`);
    console.log(`Public: ${Constant.PUBLIC_ROUTER} | Console: ${Constant.ADMIN_ROUTER}`);
  });
});
