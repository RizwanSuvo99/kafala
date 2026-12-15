# Kafala & workforce dashboard

An internal records system for one Saudi employer. It keeps workers, Iqama expiry, Kafala status and company-paid
installment plans, and it records payments and company-side expenses. It has a dashboard, Excel/PDF reports, and English
and Arabic (RTL) interfaces. Staff sign in with one of four roles (Admin, HR, Finance, Viewer), and every rule is
enforced on the server.

It keeps internal records only. It does not carry out or confirm a Kafala transfer, and it is not connected to
government systems (Muqeem, Qiwa, Absher, GOSI, Mudad).

## Stack

- **Web:** Next.js 16 (App Router, JavaScript), React 19 and Tailwind CSS 4, at the repo root.
- **API:** NestJS 12, TypeScript and Prisma 7, in `backend/`, under `/api/v1`. Swagger is at `/api/docs`.
- **Database:** PostgreSQL 16 in Docker (`kafala-postgres`, `127.0.0.1:5440`).

## Quick start

Needs Node.js 22, Docker (Compose v2) and openssl. Full steps are in [docs/DEVELOPMENT_SETUP.md](docs/DEVELOPMENT_SETUP.md).

```bash
cp .env.example .env && cp .env.local.example .env.local && cp backend/.env.example backend/.env
# fill in the passwords and JWT secret (see DEVELOPMENT_SETUP.md, step 1)
docker compose up -d db
npm install && npm --prefix backend install --legacy-peer-deps
npm --prefix backend run db:deploy
npm --prefix backend run db:seed            # prints the first admin's password once
npm --prefix backend run db:seed:sample     # optional: 20 invented sample workers
npm run dev:all                             # db logs + API :4000 + web :3000
```

Open http://localhost:3000 and sign in as `admin@kafala.local`. You must change the password at first sign-in.

| Command | What it does |
|---|---|
| `npm run dev:all` | Starts or reuses the db container, then runs the API in watch mode and `next dev` |
| `npm run dev` | Web app only |
| `npm test` | Frontend tests (installment maths + Vitest component tests) |
| `npm run test:e2e` | Playwright end-to-end suite (`kafala_e2e`) |
| `npm run test:all` | Backend unit + e2e, frontend, and Playwright |

## Documentation

1. [Backend architecture](docs/BACKEND_ARCHITECTURE.md)
2. [Database schema](docs/DATABASE_SCHEMA.md)
3. [API documentation](docs/API_DOCUMENTATION.md)
4. [Authentication and authorization](docs/AUTHENTICATION_AND_AUTHORIZATION.md)
5. [Development setup](docs/DEVELOPMENT_SETUP.md)
6. [Implementation progress and final audit](docs/IMPLEMENTATION_PROGRESS.md)
7. [Testing report](docs/TESTING_REPORT.md)
8. [Deployment guide](docs/DEPLOYMENT_GUIDE.md) (includes backups and a PDPL checklist)
9. This README

## Before storing real records

Work through the PDPL checklist in the deployment guide. It covers HTTPS, encrypted backups, access reviews, retention
and breach response under Saudi Arabia's Personal Data Protection Law. The sample data is invented and is labelled as
such in the app.
