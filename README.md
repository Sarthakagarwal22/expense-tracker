# Expense Tracker

Full-stack household expense tracking platform with Google OAuth 2.0 authentication, shared households, contributor splits, custom categories, analytics dashboards, a React web app, and a React Native mobile client with offline caching/sync.

## Architecture

```text
expense-tracker/
├── server/                     # Node.js + Express + PostgreSQL REST API
│   ├── config/                 # Database pool and Passport Google OAuth strategy
│   ├── middleware/             # JWT/session auth guard and error handlers
│   ├── migrations/             # SQL schema (001_initial_schema.sql) and migration runner
│   ├── models/                 # PostgreSQL data access layer
│   ├── routes/                 # /api/auth, /api/expenses, /api/categories, /api/dashboard
│   ├── services/               # Payload and query validation helpers
│   ├── .env.example            # Backend environment variable template
│   ├── package.json
│   └── server.js               # Express entry point (default port 5000)
├── web/                        # React + TypeScript + Vite web application
│   ├── src/
│   │   ├── components/         # Shared UI components (Navbar, ExpenseFormModal, CategoryBadge)
│   │   ├── pages/              # Dashboard, Expenses, Categories, Households, Login
│   │   ├── services/           # Axios API client
│   │   ├── types/              # TypeScript domain interfaces
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.ts          # Dev server on port 5173 with /api proxy to :5000
├── mobile/                     # React Native + TypeScript mobile source
│   ├── src/
│   │   ├── components/         # ExpenseCard
│   │   ├── navigation/         # AppNavigator (stack + bottom tabs + deep linking)
│   │   ├── screens/            # Login, Dashboard, Expenses, ExpenseDetail, AddExpense, Categories
│   │   ├── services/           # Axios API client, AsyncStorage cache & offline queue, notifications
│   │   ├── types/              # TypeScript domain interfaces
│   │   └── App.tsx
│   ├── package.json
│   └── tsconfig.json
└── docker/                     # Containerized deployment configuration
    ├── Dockerfile.server       # Production API container
    ├── Dockerfile.web          # Multi-stage Vite build served by Nginx
    ├── docker-compose.yml      # PostgreSQL 16 + Server + Web stack
    └── nginx.conf              # SPA routing and /api proxy to server:5000
```

## Google OAuth 2.0 Setup

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Navigate to **APIs & Services → OAuth consent screen**, configure your app details, and add the `profile` and `email` scopes.
3. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID** and choose **Web application**.
4. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5000`
   - `http://localhost:5173` (local Vite web dev server)
   - `http://localhost:8080` (Docker Compose web container, if used)
5. Under **Authorized redirect URIs**, add:
   - `http://localhost:5000/api/auth/google-callback`
6. Copy the generated **Client ID** and **Client Secret** into `server/.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and set:
   ```env
   GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google-callback
   ```

## Local Development

### Prerequisites

- **Node.js** >= 18
- **PostgreSQL** (running locally, or started via Docker)

### 1. Backend (`server/`)

```bash
cd server
cp .env.example .env
# Edit .env with your PostgreSQL DATABASE_URL, SESSION_SECRET, JWT_SECRET,
# GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_CALLBACK_URL
npm install
npm run migrate
npm run dev
```

Key environment variables from `server/.env.example`:

| Variable | Description | Default / Example |
| --- | --- | --- |
| `PORT` | Express HTTP port | `5000` |
| `NODE_ENV` | Runtime environment | `development` |
| `DATABASE_URL` | PostgreSQL connection URI | `postgresql://postgres:postgres@localhost:5432/expense_tracker` |
| `DB_SSL` | Enable PostgreSQL SSL | `false` |
| `SESSION_SECRET` | Express session signing secret | `change-this-session-secret` |
| `JWT_SECRET` | JWT signing secret | `change-this-jwt-secret` |
| `JWT_EXPIRES_IN` | JWT expiration window | `7d` |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID | — |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret | — |
| `GOOGLE_CALLBACK_URL` | Google OAuth callback URL | `http://localhost:5000/api/auth/google-callback` |
| `CLIENT_URL` | Web origin for CORS and OAuth redirect | `http://localhost:5173` |
| `MOBILE_SCHEME` | Mobile deep link URI for OAuth redirect | `expensetracker://auth-callback` |

### 2. Web (`web/`)

```bash
cd web
npm install
npm run dev
```

The Vite dev server starts on `http://localhost:5173` and proxies `/api/*` requests to `http://localhost:5000`.

### 3. Mobile (`mobile/`)

```bash
cd mobile
npm install
```

> **Native `ios/` and `android/` integration note:** `mobile/` contains the React Native TypeScript application source (`src/`), `package.json`, and `tsconfig.json` without pre-generated native `ios/` or `android/` folders. To run on a simulator/emulator or device, initialize a fresh React Native project (`npx @react-native-community/cli init` or `npx react-native init ExpenseTracker`) and copy/merge `mobile/src/` and `mobile/package.json` dependencies into the generated native project (or generate `ios/` and `android/` directories matching `react-native` `0.76.6`), then start Metro and run:
>
> ```bash
> npm start
> npm run ios     # or: npm run android
> ```

**Deep link configuration:** Mobile OAuth redirects back to `expensetracker://auth-callback?token=...` (configured via `MOBILE_SCHEME=expensetracker://auth-callback` on the server). Register the `expensetracker` URL scheme in:
- **iOS (`Info.plist`)**: add `expensetracker` under `CFBundleURLTypes` → `CFBundleURLSchemes`.
- **Android (`AndroidManifest.xml`)**: add an `<intent-filter>` with `<data android:scheme="expensetracker" android:host="auth-callback" />` on the main `Activity`.

By default, `mobile/src/services/api.ts` targets `http://10.0.2.2:5000/api` on Android emulators and `http://localhost:5000/api` on iOS simulators (and exposes `setApiBaseUrl` for physical devices on a LAN).

## Docker Compose Deployment

Build and start PostgreSQL, the Express API server (`:5000`), and the Nginx-served web frontend (`:8080`):

```bash
docker compose -f docker/docker-compose.yml up --build
```

Pass your Google OAuth credentials and secrets via environment variables or a `.env` file alongside `docker-compose.yml`:

```bash
GOOGLE_CLIENT_ID=... \
GOOGLE_CLIENT_SECRET=... \
GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google-callback \
SESSION_SECRET=... \
JWT_SECRET=... \
docker compose -f docker/docker-compose.yml up --build
```

- Web UI: `http://localhost:8080`
- API Health Check: `http://localhost:5000/api/health` (also proxied at `http://localhost:8080/api/health`)

## REST API Endpoints

All protected endpoints accept either an `Authorization: Bearer <token>` JWT header or an authenticated session cookie.

### Health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | Service health check returning `{ status, timestamp }` |

### Auth & Households (`/api/auth/*`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/auth/google` | No | Starts Google OAuth 2.0 flow (`?platform=mobile` sets mobile deep-link state) |
| `GET` | `/api/auth/google-callback` | No | Google OAuth callback; issues JWT and redirects to web or `MOBILE_SCHEME` |
| `GET` | `/api/auth/me` | Yes | Returns `{ user, households }` for the authenticated user |
| `POST` | `/api/auth/logout` | Optional | Logs out Passport session, destroys session, clears `connect.sid` |
| `GET` | `/api/auth/households` | Yes | Lists authenticated user's households with member details |
| `POST` | `/api/auth/households` | Yes | Creates a new household (`{ name }`) with caller as `admin` |
| `POST` | `/api/auth/households/:id/invite` | Yes | Invites an existing Google SSO user by `{ email, role }` (`admin` \| `member`) |

### Expenses (`/api/expenses/*`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/expenses` | Yes | Lists expenses; supports `household_id`, `startDate`, `endDate`, `category_id`, `search`, `limit`, `offset` |
| `GET` | `/api/expenses/:id` | Yes | Fetches a single expense by ID (requires household membership) |
| `POST` | `/api/expenses` | Yes | Creates an expense (`household_id`, `amount`, `description`, `date`, `category_id`, optional `contributors`) |
| `PUT` | `/api/expenses/:id` | Yes | Updates an existing expense |
| `DELETE` | `/api/expenses/:id` | Yes | Deletes an expense |
| `POST` | `/api/expenses/:id/contributors` | Yes | Adds/updates a contributor split (`{ user_id, amount }`) for a household member |
| `DELETE` | `/api/expenses/:id/contributors/:userId` | Yes | Removes a contributor from an expense |

### Categories (`/api/categories/*`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/categories` | Yes | Lists global default categories and categories created by the caller |
| `POST` | `/api/categories` | Yes | Creates a custom category (`{ name, color, icon }`) |
| `PUT` | `/api/categories/:id` | Yes | Updates a user-owned category (default categories cannot be modified) |
| `DELETE` | `/api/categories/:id` | Yes | Deletes a user-owned category (default categories cannot be deleted) |

### Dashboard (`/api/dashboard/*`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/dashboard/households` | Yes | Lists households belonging to the authenticated user |
| `GET` | `/api/dashboard/households/:id/stats` | Yes | Returns household totals, category breakdown, and contributor breakdown (optional `startDate`, `endDate`) |
| `GET` | `/api/dashboard/households/:id/summary` | Yes | Returns time-series spending summary (`?period=weekly\|monthly`, `?limit=1..24`, default `monthly`, `6`) |

## Database Schema Overview

Defined in `server/migrations/001_initial_schema.sql`:

| Table | Purpose | Key Columns |
| --- | --- | --- |
| `users` | Google OAuth user profiles | `id`, `google_id` (unique), `email` (unique), `name`, `picture`, `created_at` |
| `households` | Shared expense groups | `id`, `name`, `created_by` → `users(id)`, `created_at` |
| `household_members` | User-to-household memberships & roles | `id`, `household_id` → `households(id)`, `user_id` → `users(id)`, `role` (`admin` \| `member`), `joined_at`, `UNIQUE(household_id, user_id)` |
| `categories` | Global defaults and user-created categories | `id`, `name`, `color`, `icon`, `created_by` → `users(id)` (`NULL` for defaults), `created_at` |
| `expenses` | Household expense records | `id`, `household_id` → `households(id)`, `amount` (`> 0`), `description`, `date`, `category_id` → `categories(id)`, `created_by` → `users(id)`, `created_at`, `updated_at` |
| `expense_contributors` | Per-member split amounts on an expense | `id`, `expense_id` → `expenses(id)`, `user_id` → `users(id)`, `amount` (`> 0`), `created_at`, `UNIQUE(expense_id, user_id)` |
| `session` | Express session persistence (`connect-pg-simple`) | `sid` (PK), `sess` (`json`), `expire` |

The initial migration also creates performance indexes on `session(expire)`, `household_members(user_id, household_id)`, `expenses(household_id, date DESC)`, `expenses(category_id)`, and `expense_contributors(expense_id, user_id)`, and idempotently seeds 8 default global categories: **Food**, **Transport**, **Bills**, **Entertainment**, **Shopping**, **Groceries**, **Healthcare**, and **Other**.
