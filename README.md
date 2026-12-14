# Kafala & workforce dashboard (Next.js + Tailwind CSS)

Needs Node.js 20.9 or newer.

    npm install
    npm run dev          # http://localhost:3000
    npm run build && npm start
    npm test             # installment calculations

## Structure
- `app/` pages (App Router), `components/` UI, `lib/` calculations, validation, export, Arabic text
- `data/company.js` the three supplied company details; `data/seed.js` the 20 sample workers

## Before using real records
This version stores data in the browser's localStorage and has no sign-in. Add authentication,
a server-side database, access control, audit logs and backups first, and check your obligations
under Saudi Arabia's Personal Data Protection Law (PDPL).

It keeps internal records only. It does not carry out or confirm a Kafala transfer.
# kafala
