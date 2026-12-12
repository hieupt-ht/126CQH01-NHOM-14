import { createAuthRouter, type AuthConfig } from './modules/auth/auth.js';
import { createProductRouter, type ProductDependencies } from './modules/product/routes.js';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { AppConfig } from './config/env.js';
import { AppError } from './errors/app-error.js';
import { errorHandler } from './middlewares/error-handler.js';
import { sendModel } from './modules/model3d/send-model.js';

export function createApp(config: Pick<AppConfig, 'frontendOrigin' | 'jwtSecret'> & Partial<AuthConfig> & { trustProxyHops?: number }, dependencies: ProductDependencies = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Behind Caddy (and Vercel) request.ip must come from X-Forwarded-For; trust only the configured hop count.
  if (config.trustProxyHops) app.set('trust proxy', config.trustProxyHops);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (origin === undefined) {
          callback(null, false);
          return;
        }
        if (origin === config.frontendOrigin) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This request origin is not allowed.'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Idempotency-Key', 'X-CSRF-Token'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '1mb', strict: true }));

  // Keep the existing liveness route and response contract intact.
  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  const authConfig: AuthConfig = { sessionCookieName: 'flux_session', sessionTtlDays: 7, sessionCookieSameSite: 'lax', sessionCookieSecure: false, ...config };
  // Public on purpose: a phone that scanned the QR code has no session; the short-lived token is the permission.
  app.get('/api/v1/ar/:token/model.glb', async (request, response) => {
    if (!dependencies.models) throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    await sendModel(response, await dependencies.models.openShared(String(request.params.token)));
  });
  app.use('/api/v1/auth', createAuthRouter(authConfig));
  app.use('/api/v1', createProductRouter(authConfig, dependencies));

  app.use((_request, _response, next) => {
    next(new AppError(404, 'NOT_FOUND', 'The requested resource was not found.'));
  });
  app.use(errorHandler);

  return app;
}
