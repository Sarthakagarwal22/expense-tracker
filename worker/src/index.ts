import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { resolveErrorResponse } from './errors';
import authRoutes from './routes/auth';
import automationRoutes, { handleFromSms } from './routes/automation';
import categoryRoutes from './routes/categories';
import dashboardRoutes from './routes/dashboard';
import expenseRoutes from './routes/expenses';
import type { AppEnv } from './types';

const app = new Hono<AppEnv>();

app.use('*', secureHeaders());

app.use('*', async (c, next) => {
  const allowedOrigins = (c.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const middleware = cors({
    origin: (origin) => {
      if (!origin) return origin;
      const normalized = origin.replace(/\/+$/, '');
      return allowedOrigins.includes(normalized) ? origin : null;
    },
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization', 'X-Automation-Token'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  return middleware(c, next);
});

app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  console.log(
    JSON.stringify({
      message: 'request',
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Date.now() - start,
    })
  );
});

app.get('/api/health', (c) =>
  c.json({
    status: 'ok',
    runtime: 'cloudflare-workers',
    timestamp: new Date().toISOString(),
  })
);

app.route('/api/auth', authRoutes);
// Mounted before /api/expenses so token-authenticated Shortcut requests bypass requireAuth
app.post('/api/expenses/from-sms', handleFromSms);
app.route('/api/automation', automationRoutes);
app.route('/api/expenses', expenseRoutes);
app.route('/api/categories', categoryRoutes);
app.route('/api/dashboard', dashboardRoutes);

app.notFound((c) =>
  c.json(
    { error: `Route not found: ${c.req.method} ${c.req.path}` },
    404
  )
);

app.onError((err, c) => {
  const isDev = String(c.env.NODE_ENV) === 'development';
  const { statusCode, body } = resolveErrorResponse(err, isDev);
  return c.json(body, statusCode as 400 | 401 | 403 | 404 | 409 | 500 | 503);
});

export default app;
