# PROJECT DISCOVERY REPORT
## Kafala & Workforce Dashboard (`kafala-workforce-dashboard` v1.0.0)

| | |
|---|---|
| Report date | 14 December 2026 |
| Scope | Complete source tree (`app/`, `components/`, `data/`, `lib/`, `tests/`, config files), plus a live run of the application |
| Method | (1) Line-by-line reading of all 33 source/config files (~1,250 lines). (2) Execution of the project's own test suite (`npm test`: 4/4 pass). (3) Node scripts that computed figures from the seed data and checked translation coverage. (4) The app was run from a **copy** of the project (so that `next dev` would not rewrite `AGENTS.md` or `.next/`), and every route was loaded and exercised in a headless browser at desktop (1366 px) and mobile (390 px) widths, in English and Arabic |
| Changes made to the project | **None.** The only file added is this report |

> **Reading guide.** Business stakeholders can read sections 1–5, 14, 17 and 19. Developers will want sections 6–16.
> Statements marked **[Verified]** were observed in the running app. Statements marked **[Code]** come from reading the source. Statements marked **[Assumption]** are business inferences that the application itself cannot confirm.

---

## 1. Executive Summary

**What it is.** A single-company, browser-only **workforce and Kafala (sponsorship) record-keeping dashboard** for a Saudi employer, *ABDULBASIT MOHAMMED AL QASSEM Factory For Industry* (Limited Liability Company, Unified National Number 7055650647). It tracks foreign workers from **Bangladesh, Pakistan and India**: their identity and Iqama (residence permit) details, their employment and Kafala-transfer status, and a **company-paid installment plan**. The plan splits a "Future Kafala amount" per worker into fixed monthly installments of **SAR 6,000**.

**What works today.** Everything is functional on the frontend. You can add, edit and delete workers; record and delete payments; add and delete company-side expenses; filter and search; see installment schedules and progress; get Iqama-expiry alerts; export to Excel/PDF; switch between English and Arabic (full RTL); and back up, restore or reset the data. All of it runs against **20 invented sample workers** (plus 41 payments and 5 expenses) and is saved to the browser's `localStorage`.

**What it is not.** There is no backend, database, API, authentication, user roles, audit trail or multi-user capability. The application never contacts a government system (Absher, Muqeem, Qiwa, GOSI, etc.). It explicitly states, in the UI and the README, that it **does not carry out or confirm a Kafala transfer**.

**Overall assessment.** This is a **well-built, polished, functional prototype / single-user tool** with unusually careful attention to Saudi labour-law framing (transfers are "free to the worker", "Charged to worker: 0"), bilingual UX, validation and accessibility. It is **not production-ready for real personal data**: it lacks authentication, server-side storage, access control, audit logs and PDPL-compliant data handling, as the project's own README states. The code is small, clean and easy to migrate to a backend, because all data mutations go through one context API (`components/StoreProvider.jsx`).

---

## 2. Product Overview

| Attribute | Finding | Evidence |
|---|---|---|
| Product type | Internal administrative dashboard (back-office records system) | `app/layout.js` metadata: *"Workforce, Kafala and installment records"* |
| Tenancy | Single company, hard-coded | `data/company.js`: only 3 fields, with the comment "Do not add registration data that has not been provided" |
| Users | One administrator per browser (no login) | No auth code anywhere; README "has no sign-in" |
| Data | 20 sample workers, 41 payments, 5 expenses, all labelled as invented | `data/seed.js` ("SAMPLE DATA ONLY"); a site-wide banner in `components/Shell.jsx` |
| Persistence | `localStorage` key `kafala-workforce-v1` (+ `kafala-workforce-v1-lang`) | `components/StoreProvider.jsx` |
| Languages | English and Arabic (with RTL layout) | `lib/ar.js` (192 strings), `dir` switched on `<html>` |
| Currency | Saudi Riyal (SAR / ر.س) | `money()` in `StoreProvider.jsx` |
| Outputs | `.xlsx` (3 sheets), landscape PDF worker report, portrait PDF worker profile, JSON backup | `lib/export.js`, `app/settings/page.js` |

---

## 3. What Problem Does This Software Solve?

**Problem statement [Code + Assumption].** A Saudi employer that sponsors many foreign workers (some newly transferred under Kafala from other employers) has to keep track of:

1. **Who is on the workforce** and their identity documents (passport, 10-digit Iqama starting with "2", Saudi mobile `+9665XXXXXXXX`).
2. **Where each worker is in the sponsorship process.** Kafala status is *Active / Pending / Expired / Completed*, along with current, previous and home-country employers and the transfer date.
3. **When Iqamas expire.** Anything expired, or expiring within 90 days, is flagged (`lib/dates.js`).
4. **A company-borne financial obligation per worker** (the "Future Kafala amount"), paid down in SAR 6,000 monthly installments, together with what has been paid, what remains, and a 6-month cash-flow projection.
5. **Other employer-paid costs** (government fees, Iqama renewal, work permit, medical insurance).
6. **Reporting** to management or accountants (Excel/PDF).

**Compared with doing it manually (spreadsheets/paper), it provides:**
- Automatic installment maths, done in halalas to avoid rounding drift (`lib/finance.js`, unit-tested).
- Automatic Iqama status, with an alerts list sorted by expiry date.
- Validation, so bad Iqama, passport, phone or date data is caught at entry, along with duplicate passport/Iqama detection.
- Consistent dashboards by nationality and status, plus one-click exports.
- A built-in compliance framing. The software records that **nothing is charged to the worker** ("Charged to worker" is always 0; the profile states "Transfer is free to the worker. No sponsorship fee, fine or penalty is recorded against the worker."). Employer-paid fees are kept separate from the Kafala balance.

**[Assumption]** The exact business meaning of the "Future Kafala amount" is not defined anywhere in the app. The UI and code treat it as an amount that **the company pays** (labelled "Company-paid" throughout), in installments. It could represent a transfer-related settlement, costs owed to a previous sponsor, or an internal budget. The application does not say.

---

## 4. Target Audience & User Personas

The app has no user model, so every persona below is **[Assumption]**, inferred from the content.

| Persona | Goal | Pages they would use |
|---|---|---|
| **HR / Government-Relations officer (PRO, "Mu'aqqib")** | Keep worker files current, watch Iqama expiry, track Kafala transfer status | Dashboard (Iqama alerts), All Workers / nationality pages, Worker Profile, Kafala Management |
| **Finance / accounts officer** | Record installment payments and employer expenses, check balances, produce reports | Financial Management, Payment History, Reports |
| **Owner / general manager** | One-screen overview of headcount, obligations and progress | Dashboard, Company Profile, Reports (PDF) |
| **System administrator** | Back up, restore, reset data, set language | Settings |

Bilingual support suggests that both Arabic-speaking management and English-speaking (often expatriate) staff are expected.

---

## 5. Product Classification

| Question | Answer |
|---|---|
| Category | **Internal management system / HR-records back-office dashboard**, a niche **HRIS + sponsorship (Kafala) compliance tracker** with a small **accounts-payable / installment ledger** |
| Not | Ecommerce, marketplace, booking, CRM or multi-tenant SaaS (no tenants, customers, catalogue or checkout) |
| Industry / domain | Saudi labour and immigration administration; manufacturing employer (the company is a factory; seed job titles are machine operator, welder, CNC operator, etc.) |
| Deployment shape today | Static client-side web app, run per browser |
| Closest commercial analogues **[Assumption]** | Saudi HR/PRO tools that integrate with Muqeem/Qiwa (e.g., Jisr, Menaitech, ZenHR). This app has none of their government integrations |

---

## 6. Complete Feature Inventory

Status legend: **Implemented (Frontend)** = works fully in the browser and persists to `localStorage` · **Simulated** = runs on invented data · **UI only** = visible but non-functional · **Requires Backend** = cannot be real/production without a server.

> Every feature below operates on the seed data until the user edits or replaces it, so every row is also "Simulated (Dummy Data)" in data terms. No feature found was **UI-only or non-functional**: every button and control tested did something.

### 6.1 Application shell & navigation (`components/Shell.jsx`)
| Feature | Description / behaviour | I/O | Status |
|---|---|---|---|
| Sidebar navigation | 11 links: Dashboard, Company Profile, All Workers, Bangladeshi/Pakistani/Indian Workers (with flags), Kafala Management, Financial Management, Payment History, Reports, Settings. Active link highlighted with a gold border and `aria-current="page"` | Click → route | Implemented. Note: no item is highlighted on `/worker/[id]` [Verified] |
| Company branding block | Saudi flag, company name, "Workforce records" | Static | Implemented |
| Mobile menu ("☰ Menu") | Below the `lg` breakpoint the sidebar is hidden; the button opens it as an overlay drawer, closed by tapping the backdrop or a link | — | Implemented. **Escape does not close it** [Verified]; no focus trap |
| Header language switch | English / العربية segmented toggle; persists to `localStorage` | Click → re-renders all text, sets `<html dir>` | Implemented [Verified] |
| Sample-data banner | Shown while any worker has `record: 'sample'` | — | Implemented |
| Loading state | "Loading records…" until `localStorage` has been read | — | Implemented |
| Toast notifications | Bottom-end `role="status"` toast: "Saved", "Deleted", errors; auto-hides after 3 s | — | Implemented [Verified] |

### 6.2 Dashboard (`app/page.js`, `components/charts.jsx`)
| Feature | Description | Status |
|---|---|---|
| 3 financial KPI cards | Total future Kafala amount (with "Company-paid to date"), Total monthly amount ("Next installment across N workers"), Total remaining balance | Implemented / Simulated |
| 7 headcount tiles | Total, Bangladeshi, Pakistani, Indian, Active workers (by **employment** status), Pending transfers, Completed transfers (by **Kafala** status) | Implemented |
| Workers by nationality | Horizontal bar chart, hand-built in HTML/CSS (no chart library) | Implemented |
| Kafala status chart | Bars for Active / Pending / Expired / Completed | Implemented |
| Financial progress | % paid, overall and per nationality | Implemented |
| Monthly payment overview | 12 bars: last 6 months of **recorded** payments + next 6 months **projected** (SAR 6,000 per worker with a balance). Hover, focus or click a bar to show its value; `aria-live` read-out | Implemented |
| Iqama alerts | Workers whose Iqama is Expired or expires within 90 days, sorted by date, linked to their profiles. Has an empty state | Implemented. Computed live from today's date |

### 6.3 Company Profile (`app/company/page.js`)
Read-only display of the 3 supplied company fields and the current worker count, with a note that only these details were provided. **Static data, not editable** (by design, per the comment in `data/company.js`).

### 6.4 Worker Directory (`components/WorkerDirectory.jsx`, `components/WorkerCard.jsx`)
| Feature | Description | Status |
|---|---|---|
| Card grid | Each card shows avatar/photo, name, flag + country, record tag (Sample data / Unverified / Verified by admin), Saudi employer, home employer, Iqama status badge, Kafala status badge, amount, monthly amount, months, final-installment note, remaining balance, and a segmented payment-progress bar. The whole card links to the profile | Implemented |
| Search | Case-insensitive **name-only** substring search. Searching "W01" returns 0 [Verified]; there is no search by ID, Iqama, passport or employer | Partially (name only) |
| Filters | Nationality select (locked on nationality pages) + Kafala status select | Implemented |
| Result count + empty state | "N workers shown". The empty state offers "Clear filters" | Implemented [Verified] |
| Add new worker | Opens the full `WorkerForm` modal | Implemented |
| Sorting / pagination | **None** | Not implemented |

### 6.5 Worker Profile (`app/worker/[id]/page.js`)
| Feature | Description | Status |
|---|---|---|
| Header | Photo, name, country, job title, ID, Kafala badge, record tag | Implemented |
| Edit worker | Full `WorkerForm` modal | Implemented |
| Profile PDF | Downloads `profile-<ID>.pdf`: every field + installment schedule; shows a "(SAMPLE DATA)" suffix where applicable | Implemented |
| Delete worker | Confirm dialog. **Cascades** to that worker's payments and expenses. Then redirects to `/workers` | Implemented |
| Financial card | Amount, SAR 6,000 monthly, months, paid, remaining, "Charged to worker: SAR 0"; month-block progress bar; "Update amount" and "Record payment" buttons (Record payment is disabled when nothing remains) | Implemented |
| Personal / Employment info | 11 + 9 fields; empty values show "Not applicable" | Implemented |
| Installment plan table | Installment #, amount, paid (covered), status (Paid / Part paid / Due) | Implemented |
| Payment history | Per-worker `PaymentTable` with delete | Implemented |
| Not found | `/worker/W99` → "Worker not found." + link [Verified] | Implemented |
| Worker expenses | **Not shown on the profile** (only on the Finance page) | Gap |

### 6.6 Kafala Management (`app/kafala/page.js`)
| Feature | Description | Status |
|---|---|---|
| Legal disclaimer | "This system keeps internal records only… transfers must be completed through the official Saudi government channels." | Implemented |
| Status filter buttons | All / Active / Pending / Expired / Completed, with live counts (seed: 20/5/5/2/8) and `aria-pressed` | Implemented |
| Table | Worker (link), current employer, Kafala status, transfer date, Iqama status, **Charged to worker = hard-coded `0`**, Edit | Implemented |
| Edit | Opens the same full `WorkerForm` | Implemented |
| Transfer workflow | **None.** Status is just a dropdown value: no steps, history, documents or approvals | Not implemented |

### 6.7 Financial Management (`app/finance/page.js`)
| Feature | Description | Status |
|---|---|---|
| 4 KPI tiles | Total amount, Paid, Remaining, Monthly | Implemented |
| Installment-plan table | Every worker: amount, months, plan string (e.g. `4 × 6,000 + 3,500`), paid, remaining, "Update amount", "Record payment" | Implemented. No search, filter or pagination |
| Update amount modal (`AmountForm`) | Live preview of months, remaining and final installment. Validation: ≥ 0, ≤ 10,000,000, 2 decimals, not below the amount already paid | Implemented |
| Record payment modal (`PaymentForm`) | Pre-filled with the next unpaid installment amount [Verified: 6000]. Fields: amount, date (no future dates), method (Bank transfer / SADAD / Cheque / Cash), reference, note. Overpayment is blocked [Verified: "Amount exceeds the remaining balance of SAR 39000."] | Implemented. **Simulated**: nothing is actually paid |
| Company-side expenses | Table of date, worker, category, amount, status (Paid/Planned), note, Delete; total; "+ Add expense" modal (worker required, amount > 0, date) | Implemented. **No edit** for expenses |

### 6.8 Payment History (`app/payments/page.js`, `components/PaymentTable.jsx`)
Worker dropdown filter (All / each worker), "Total recorded" sum, a table sorted newest first (sticky header, scrolls inside a 32 rem box), per-row Delete with the confirmation "The balance will go back up by SAR X". **No edit, no date-range filter, no pagination.**

### 6.9 Reports & Export (`app/reports/page.js`, `lib/export.js`)
| Feature | Description | Status |
|---|---|---|
| Nationality selector | Limits which workers go into the **exports** (the summary table below always shows all nationalities) | Implemented |
| Export to Excel | `workforce-report-YYYY-MM-DD.xlsx` with sheets **Workers** (27 columns), **Payments**, **Company expenses**, filtered to the selected workers [Verified] | Implemented |
| Export to PDF | Landscape `workers-YYYY-MM-DD.pdf` with a company header and the disclaimer "Internal record, not an official government document" [Verified] | Implemented. English only; non-ASCII characters are replaced with `?` |
| Summary by nationality | Workers, amount, paid, remaining per country | Implemented |
| Error handling | Export failure → toast "Export failed. Please try again." | Implemented |

### 6.10 Settings (`app/settings/page.js`)
| Feature | Description | Status |
|---|---|---|
| Language | English / العربية (same as the header toggle) | Implemented |
| Download backup | `backup-YYYY-MM-DD.json` containing the full `db` | Implemented |
| Restore from backup | File picker → `isBackup()` check → confirm → replace all data | Implemented, but validation is **shallow** (see §15) |
| Reset to sample data | Confirm → regenerate the 20 seed workers | Implemented |
| Privacy notice | "Data is saved in this browser only… do not enter real personal data…" | Implemented |

### 6.11 Cross-cutting
| Feature | Where | Status |
|---|---|---|
| Bilingual EN/AR + RTL | `lib/ar.js`, `t()` in `StoreProvider` | Implemented. **4 validation messages untranslated** (§15) |
| Form validation | `lib/validate.js` + `useForm` in `components/forms.jsx` | Implemented; focuses the first invalid field [Verified] |
| Photo upload | `shrink()` crops the image centrally to a 240×240 JPEG data-URL, stored inline in `localStorage` | Implemented |
| Record-verification tag | `record`: sample / entered (Unverified) / verified ("Verified by admin") | UI value only; anyone can set it, so it is not a real verification |
| Unit tests | `tests/finance.test.js` (4 tests, all pass) | Implemented |

---

## 7. Module-by-Module Analysis

| Module | Purpose | Main files | Depends on | Notes |
|---|---|---|---|---|
| **Data store** | Single source of truth, persistence, all mutations, i18n `t()`, currency `money()`, toasts | `components/StoreProvider.jsx` | `data/seed.js`, `lib/ar.js` | React Context; 9 mutation functions; the only place that touches `localStorage` |
| **Workforce records** | Worker master data | `WorkerDirectory.jsx`, `WorkerCard.jsx`, `forms.jsx#WorkerForm`, `app/worker/[id]` | store, `lib/validate.js` | 26 fields per worker (see §11.2) |
| **Kafala tracking** | Sponsorship status overview | `app/kafala/page.js` | WorkerForm | Status-only; no transfer process |
| **Iqama compliance** | Expiry monitoring | `lib/dates.js#iqamaStatus`, Dashboard alerts, badges | — | 90-day threshold hard-coded |
| **Installment finance** | Obligation, schedule, progress, projection | `lib/finance.js`, `app/finance`, `AmountForm`, `PaymentForm`, `MonthBlocks` | store | `MONTHLY = 6000` constant for every worker |
| **Expenses** | Employer-side costs, kept separate from the Kafala balance | `app/finance` (lower card), `ExpenseForm` | store | Add/delete only |
| **Payments ledger** | Payment history | `app/payments`, `PaymentTable.jsx` | store | Delete only |
| **Reporting** | Excel/PDF output | `lib/export.js`, `lib/save.js`, `app/reports` | jsPDF, jspdf-autotable, write-excel-file (lazy-loaded) | Client-side generation |
| **Administration** | Language, backup/restore/reset | `app/settings` | store | — |
| **Company profile** | Display only | `app/company`, `data/company.js` | — | Static |
| **Localization** | EN/AR dictionary, RTL | `lib/ar.js` | — | Arabic numerals rendered as Latin digits; Gregorian calendar |

---

## 8. Page-by-Page Analysis

All pages are client components (`'use client'`) rendered inside `RootLayout → StoreProvider → Shell`. HTTP status codes and headings below were observed in the live run [Verified].

| # | Route | Page (H1) | Purpose | Main components | Interactive elements |
|---|---|---|---|---|---|
| 1 | `/` | Dashboard | Overview | KPI cards, `NationalityChart`, `StatusChart`, `ProgressChart`, `MonthlyChart`, Iqama alert list | Monthly bars (hover/focus/click to inspect), worker links in alerts |
| 2 | `/company` | Company Profile | Company identity | `Flag`, `Card`, `<dl>` | None (read-only) |
| 3 | `/workers` | All Workers | Directory | `WorkerDirectory`, `WorkerCard`, `WorkerForm` | "+ Add new worker", search box, nationality select, status select, "Clear filters" (empty state), card links |
| 4 | `/nationality/bangladesh` | Bangladeshi Workers | Directory pre-filtered to BD | same; nationality select disabled | same |
| 5 | `/nationality/pakistan` | Pakistani Workers | PK | same | same |
| 6 | `/nationality/india` | Indian Workers | IN | same | same |
| 6a | `/nationality/<anything else>` | All Workers | Fallback (no 404) | same | same [Verified with `/nationality/nepal`] |
| 7 | `/worker/[id]` | *Worker name* | Worker file | `Avatar`, `Badge`, `RecordTag`, `MonthBlocks`, `PaymentTable`, `WorkerForm`, `AmountForm`, `PaymentForm`, `Confirm` | "Back: All Workers", Edit worker, Profile PDF, Delete worker, Update amount, Record payment, per-payment Delete |
| 7a | `/worker/<unknown>` | — | "Worker not found." + link | `Card` | Link |
| 8 | `/kafala` | Kafala Management | Sponsorship status | Disclaimer, filter buttons, table, `WorkerForm` | 5 filter buttons (with counts), worker links, Edit |
| 9 | `/finance` | Financial Management | Installments & expenses | KPI tiles, two tables, `AmountForm`, `PaymentForm`, `ExpenseForm`, `Confirm` | Update amount, Record payment, + Add expense, Delete expense |
| 10 | `/payments` | Payment History | Ledger | Worker `<select>`, `PaymentTable` | Worker filter, worker links, Delete |
| 11 | `/reports` | Reports | Exports | Nationality `<select>`, summary table | Export to Excel, Export to PDF |
| 12 | `/settings` | Settings | Admin | Language buttons, backup controls, `Confirm` | English/العربية, Download backup, Restore from backup (file input), Reset to sample data |
| — | any other path | Next.js default 404 | — | — | — |

### Modals / dialogs inventory (all use the native `<dialog>` via `Modal` in `components/ui.jsx`)
| Dialog | Opened from | Fields / actions |
|---|---|---|
| Add new worker / Edit worker (wide) | Directory, Profile, Kafala | Photo upload/remove; 10 personal fields; 9 employment fields; Future Kafala amount; Record status; Cancel/Save |
| Update amount | Finance, Profile | Amount + live preview |
| Record payment | Finance, Profile | Amount, date, method, reference, note |
| Add expense | Finance | Worker, category, amount, date, status, note |
| Confirm (delete worker / payment / expense; restore; reset) | Various | Cancel / danger action |

All dialogs close with ×, Cancel or **Escape** [Verified]. There are no drawers other than the mobile sidebar, no tabs, and no dropdown menus beyond native `<select>`s.

---

## 9. User Roles & Permissions

**Role-based access control is not implemented.**

- There is no login, no user object, no session and no permission check anywhere in the code.
- Anyone who can open the page in that browser can view, edit, delete, export, restore or reset **all** data.
- The **"Verified by admin"** tag (`record: 'verified'`) is just a dropdown option in the worker form. Any user can select it, so it implies no actual admin verification.
- The UI has one uniform interface; nothing is hidden or shown per role.

---

## 10. User Journey Documentation

Only journeys the application actually supports are listed.

### J1. First visit
1. Open `/` → "Loading records…" → the store finds no `localStorage` data and loads `seed()` (20 workers). **Nothing is written to storage until the first user action** (a deliberate design, per the code comment).
2. The sample-data banner is visible on every page.

### J2. Add a new worker
1. `/workers` (or a nationality page) → "+ Add new worker".
2. The form pre-fills nationality BD, gender Male, mobile `+966`, employer = company name, statuses Pending, amount 0, record "Unverified".
3. Optionally upload a photo (cropped to 240×240).
4. Save → validation. Submitting the empty form shows 11 errors and focuses "Worker name" [Verified].
5. On success: new ID `W21`, toast "Saved", modal closes, card appears. **There is no navigation to the new profile.**

### J3. Update a worker / change Kafala status
`/kafala` → filter → Edit → change "Current Kafala status" (choosing *Completed* makes "Kafala transfer date" required) → Save. **Gap:** completing a transfer does not change "Current employer", record a previous employer, or keep any history.

### J4. Set the obligation and record installments
1. `/finance` or the profile → "Update amount" → enter amount → preview shows months / remaining / final installment → Save.
2. "Record payment" → amount pre-filled with the next due installment → date (≤ today), method, reference → Save.
3. Balance, schedule statuses, progress bar, dashboard KPIs and chart update immediately.
4. Correcting a mistake: delete the payment (balance goes back up) and re-enter it. **There is no edit.**

### J5. Track Iqama expiry
Dashboard → "Iqama alerts" → click a worker → Edit → update "Iqama expiry date" → Save → the alert disappears if the date is now more than 90 days away. There are **no notifications outside the app** (email/SMS/push).

### J6. Record an employer expense
`/finance` → "+ Add expense" → choose worker, category, amount, date, Paid/Planned → Save. **Gap:** expenses cannot be edited, and changing Planned → Paid requires deleting and re-adding.

### J7. Report
`/reports` → choose nationality → Export to Excel / PDF → the file downloads. Per-worker PDF: profile → "Profile PDF".

### J8. Backup / move data to another computer
`/settings` → Download backup (JSON) → on the other browser: Restore from backup → confirm → data replaced. This is the **only** way to share data between users or devices.

### J9. Delete a worker
Profile → Delete worker → confirm ("This also removes the payment and expense records…") → redirected to `/workers`. There is no undo or soft delete.

### Journeys that are not supported (would be expected)
Login/logout, password reset, user management, approval workflows, document upload (passport/Iqama scans, contracts), notifications, audit history, multi-company support, government-system sync, payslips/payroll.

---

## 11. Dummy Data & Data Flow Analysis

### 11.1 Data sources
| Source | Type | Contents |
|---|---|---|
| `data/company.js` | Hard-coded object | Company name, type, Unified National Number (real values **[Assumption]**, described as "supplied by the owner") |
| `data/seed.js` | Generator function `seed()` | 20 invented workers (8 BD, 6 PK, 6 IN), each tagged `record: 'sample'`; 41 payments (`SAMPLE-W..` references, all dated the 5th of the month, Jul–Dec 2026); 5 expenses (total SAR 4,700) |
| `data/options.js` | Enumerations | `NATIONS`, `KAFALA`, `EMPLOYMENT`, `GENDERS`, `METHODS`, `EXPENSE_TYPES` |
| `lib/ar.js` | Translation dictionary | 192 EN→AR strings |
| `localStorage['kafala-workforce-v1']` | Persisted JSON | `{ version: 1, workers[], payments[], expenses[] }` (~18.6 KB with seed data, no photos) |
| `localStorage['kafala-workforce-v1-lang']` | String | `en` / `ar` |
| SessionStorage, cookies, IndexedDB | — | **Not used** |
| Network APIs | — | **None.** The only external requests are the Google Fonts stylesheet and font files |

**Seed figures (as generated, before any edits):** total Kafala amount SAR 644,500 · paid SAR 246,000 · remaining SAR 398,500 · next-month total SAR 90,000 across 15 workers with a balance · 5 fully paid (W02, W06, W08, W17, W19) · Kafala: Active 5, Pending 5, Expired 2, Completed 8 · Employment Active 13. As of 14 Dec 2026, 3 Iqamas are expired (W05, W07, W14) and 6 expire within 90 days. Because seed Iqama dates are fixed while the status is computed from today's date, **these alerts change as time passes**.

### 11.2 Data model (implicit; JavaScript, no TypeScript types)
```
Worker  { id "W01", name, nationality "BD"|"PK"|"IN", age, gender, passport, iqama, iqamaExpiry (YYYY-MM-DD),
          mobile "+9665XXXXXXXX", location, homeAddress, employer, previousEmployer, homeEmployer, jobTitle,
          employmentStatus Active|Pending|Expired, kafalaStatus Active|Pending|Expired|Completed, transferDate,
          contractStart, contractExpiry, amount (SAR), photo (data-URL|''), record sample|entered|verified }
Payment { id "P-<base36 time>", workerId, amount, date, method, reference, note }
Expense { id "X-<base36 time>", workerId, category, amount, date, status Paid|Planned, note }
```
Derived (never stored): installment plan, Iqama status, totals, monthly series.

### 11.3 Data flow
```
seed() ──(first load, no stored data)──┐
localStorage ──JSON.parse + isBackup()─┴─► StoreProvider state `db`
                                              │  useStore() (React Context)
              pages/components ◄──────────────┘  read db, call t(), money()
              forms ──validate──► saveWorker / addPayment / addExpense / delete* / replaceAll / reset
                                              │  commit(change): setDb(prev → next) + localStorage.setItem + toast
              lib/finance.js (pure) ◄── planOf / totals / monthlySeries (recomputed every render)
              lib/export.js ──dynamic import jspdf / write-excel-file──► Blob ──saveFile()──► download
```

### 11.4 Classification of functionality
| Category | Items |
|---|---|
| 1. Fully functional frontend interaction | Navigation, filters, search, language/RTL, modals, validation, charts, installment calculation, Iqama status, exports, backup/restore/reset, photo resize |
| 2. Simulated using dummy data | All workers, payments, expenses and KPIs (until the user replaces them); "Record payment" only *records*, it moves no money |
| 3. UI-only without working interaction | **None found.** The "Charged to worker" values (always 0) are hard-coded displays, not data-driven fields |
| 4. Requires backend integration for production | Persistence, multi-user access, authentication/roles, audit, file/document storage, notifications, government integrations, server-side validation, backups |
| 5. Incomplete or broken | See §15. Nothing is broken outright; there are partial gaps (untranslated messages, shallow restore validation, no edit for payments/expenses, name-only search) |

---

## 12. Frontend Technical Architecture

### 12.1 Stack (installed versions)
| Layer | Technology |
|---|---|
| Framework | **Next.js 16.5.1** (App Router, Turbopack dev server), `reactStrictMode: true` |
| UI runtime | **React 19.3.1** / react-dom 19.3.1 |
| Language | **JavaScript (ES modules)**: `.js` / `.jsx`, **no TypeScript**, no ESLint/Prettier config |
| Styling | **Tailwind CSS 4.3.5** via `@tailwindcss/postcss`; custom theme tokens in `app/globals.css` (`brand-*` greens, `gold-*`, IBM Plex Sans / IBM Plex Sans Arabic). Uses logical properties (`ps/pe/start/end`) for RTL |
| Component library | **None**: a small in-house kit in `components/ui.jsx` |
| Charts | Hand-written HTML/CSS bars (no chart library) |
| Flags | `flag-icons` 7.8.0 SVGs imported as static assets |
| Export | `jspdf` 4.2.1 + `jspdf-autotable` 5.0.9, `write-excel-file` 4.1.1, all **lazy-loaded** with `import()` |
| State | React Context (`StoreProvider`) + local `useState` per page; no Redux, Zustand or React Query |
| Routing | File-system App Router; dynamic segments `nationality/[code]`, `worker/[id]` read via `useParams()` |
| Tests | Node built-in test runner (`node --test`), 4 tests on finance/seed/validation |
| Path alias | `@/*` → project root (`jsconfig.json`) |
| Runtime requirement | Node ≥ 20.9 (README) |

### 12.2 Folder structure
```
app/            layout.js (root, fonts, providers) · globals.css · page.js (dashboard)
                company/ workers/ nationality/[code]/ worker/[id]/ kafala/ finance/ payments/ reports/ settings/
components/     StoreProvider.jsx (context/store) · Shell.jsx (layout chrome) · ui.jsx (design kit)
                forms.jsx (4 forms + useForm hook) · charts.jsx (4 charts) · WorkerDirectory.jsx · WorkerCard.jsx · PaymentTable.jsx
data/           company.js · options.js (enums) · seed.js (sample generator)
lib/            finance.js (pure maths) · validate.js · dates.js · export.js · save.js · ar.js (dictionary)
tests/          finance.test.js
```

### 12.3 Reusable components (`components/ui.jsx`)
`Flag`, `Badge` (colour by status), `RecordTag`, `Button` (primary/secondary/danger), `Card`, `PageHeader`, `Field` (label + error), `inputClass`, `Modal` (native `<dialog>` + `showModal()`), `Confirm`, `Avatar` (photo or SVG silhouette), `MonthBlocks` (accessible `role="progressbar"`, one block per installment sized by amount).

### 12.4 Hooks & utilities
- `useStore()`: context accessor (`components/StoreProvider.jsx`).
- `useForm(initial)`: values, errors, `bind(name)` (sets `id`, `aria-invalid`, `onChange`), `submit(validate, done)` (focuses the first error) (`components/forms.jsx`).
- `plan(amount, payments)`: integer-halala schedule; `planOf`, `paymentsOf`, `totals`, `monthlySeries` (`lib/finance.js`).
- `todayISO`, `daysUntil`, `iqamaStatus` (`lib/dates.js`).
- `validateWorker`, `validatePayment`, `validateExpense` (`lib/validate.js`).
- `exportExcel`, `exportPdf`, `exportProfilePdf` (`lib/export.js`); `saveFile` (`lib/save.js`).
- `isBackup` (schema guard), `nextId` (ID generator) in `StoreProvider.jsx`.

### 12.5 API / service architecture
None exists: no `fetch`, no `/api` routes, no server actions, no environment variables. The **store API** (`saveWorker`, `deleteWorker`, `addPayment`, `deletePayment`, `addExpense`, `deleteExpense`, `replaceAll`, `reset`) is the natural seam for a future service layer.

### 12.6 Authentication
None.

### 12.7 Architectural observations (developer notes; no changes made)
- **Everything is client-rendered.** The server sends the shell, and data appears only after hydration plus the `localStorage` read. Arabic users briefly see English first, because `lang` starts as `'en'`.
- `commit()` performs side effects (`localStorage.setItem`, toast) **inside a `setState` updater**. Under React StrictMode in development, updaters run twice, so the write happens twice (harmless today, but not idiomatic). If saving fails, the in-memory state still updates; the user sees a warning toast, but the change is lost on reload.
- Derived values (`planOf`, `totals`) are recomputed on every render with no memoization. That is fine for 20 workers, but costs O(workers × payments) per render at scale.
- Very compact code style (many elements per line) makes diffs and reviews harder.
- `nextId()` uses the maximum existing number + 1, so deleting the highest-numbered worker and adding a new one **reuses that ID** (e.g. W20).

---

## 13. UI/UX Audit

### Strengths
- **Clear, consistent visual identity**: deep green + gold Saudi palette, IBM Plex (Latin + Arabic), consistent cards, badges and buttons.
- **High-quality bilingual / RTL support**: full mirroring of the layout, charts and tables [Verified screenshot]. Numbers and dates stay LTR via `dir="ltr"` / `<bdi>`.
- **Accessibility done better than average**: native `<dialog>` modals (focus management, Escape), `aria-invalid` + focus on the first error, `aria-pressed` on toggles, `aria-current` on nav, `role="status"` toasts, `aria-live` chart read-out, keyboard-focusable chart bars, visible gold `:focus-visible` outline, labelled selects, `alt` text, `role="progressbar"`.
- **Honest, compliance-aware messaging**: sample-data banner, record-status tags, Kafala legal disclaimer, "Internal record, not an official government document" on PDFs, privacy notice in Settings.
- **Good feedback**: toasts on save/delete, confirmation on every destructive action, with consequences spelled out ("The balance will go back up by…").
- **Empty states** exist for directory filters, payments, expenses, installments and Iqama alerts.
- **Responsive**: grids collapse sensibly; tables scroll horizontally inside their card; no page-level horizontal overflow at 390 px [Verified].

### Weaknesses / issues
| # | Issue | Severity |
|---|---|---|
| U1 | Search is name-only; HR staff typically search by Iqama number, passport or ID | Medium |
| U2 | No sorting or pagination on any table or the card grid; will not scale beyond ~100 workers | Medium |
| U3 | Mobile drawer: Escape doesn't close it, no focus trap [Verified]; the "Menu" button keeps a reserved space (`lg:invisible`) on desktop | Low |
| U4 | No active sidebar item on worker profile pages [Verified] | Low |
| U5 | "Active workers" (13, employment status) sits beside "Pending/Completed transfers" (Kafala status) while the Kafala chart shows "Active 5". The two meanings of "Active" are confusing | Medium |
| U6 | 4 validation messages appear in English in Arabic mode [Verified for Iqama duplicate] | Low |
| U7 | Wide finance/Kafala tables on mobile need horizontal scrolling; the action buttons are off-screen | Low |
| U8 | After adding a worker the user stays on the list; there is no link or highlight for the new record | Low |
| U9 | PDF exports are English-only; Arabic names would print as `?` | Medium (if Arabic data is entered) |
| U10 | Nationality filter on Reports doesn't affect the on-screen summary, which may confuse users | Low |
| U11 | No favicon (404 in console) [Verified] | Cosmetic |
| U12 | Fonts are loaded from Google's CDN (external dependency; offline or restricted networks fall back to system fonts) | Low |
| U13 | No loading indicator during PDF/Excel generation | Low |

---

## 14. Feature Completion Matrix

| Feature | Current Implementation | Data Source | Backend Required? | Status |
|---|---|---|---|---|
| Sidebar & responsive shell | `Shell.jsx` | Static nav | No | Implemented (Frontend) |
| EN/AR language + RTL | `t()`, `lib/ar.js` | Static dictionary, `localStorage` | No | Implemented (Frontend), with 4 untranslated messages |
| Dashboard KPIs & charts | `app/page.js`, `charts.jsx` | Seed / `localStorage` | Yes (for real data) | Simulated (Dummy Data) |
| Iqama expiry alerts | `iqamaStatus` | Seed / `localStorage` | Yes (scheduled alerts, Muqeem sync) | Simulated (Dummy Data) |
| Company profile | Static display | `data/company.js` | Optional | Implemented (Frontend), read-only |
| Worker list, filters | `WorkerDirectory` | `localStorage` | Yes | Implemented (Frontend) |
| Worker search | Name substring | `localStorage` | Yes (at scale) | Partially Implemented |
| Sorting / pagination | — | — | — | Not Implemented |
| Add / edit worker | `WorkerForm` + validation | `localStorage` | Yes | Implemented (Frontend) / Requires Backend |
| Delete worker (cascade) | `deleteWorker` | `localStorage` | Yes | Implemented (Frontend) / Requires Backend |
| Worker photo | Canvas resize → data-URL | `localStorage` | Yes (file storage) | Implemented (Frontend) / Requires Backend |
| Document attachments (passport/Iqama/contract scans) | — | — | Yes | Not Implemented |
| Kafala status tracking | Dropdown + filtered table | `localStorage` | Yes | Implemented (Frontend) |
| Kafala transfer workflow / history | — | — | Yes | Not Implemented |
| Installment plan calculation | `lib/finance.js` (tested) | Computed | No | Implemented (Frontend) |
| Update Kafala amount | `AmountForm` | `localStorage` | Yes | Implemented (Frontend) |
| Record payment | `PaymentForm` | `localStorage` | Yes (ledger; optional payment gateway) | Simulated (Dummy Data) |
| Edit payment | — | — | — | Not Implemented |
| Delete payment | `PaymentTable` | `localStorage` | Yes | Implemented (Frontend) |
| Payment history & filter | `app/payments` | `localStorage` | Yes | Implemented (Frontend) |
| Company expenses add/delete | `ExpenseForm`, Finance table | `localStorage` | Yes | Implemented (Frontend) |
| Edit expense / mark Planned→Paid | — | — | — | Not Implemented |
| Monthly cash-flow projection | `monthlySeries` | Computed | No | Implemented (Frontend) |
| Configurable monthly installment | Constant `MONTHLY = 6000` | Code | Optional | Not Implemented |
| Excel export | `exportExcel` | Client-side | No | Implemented (Frontend) |
| PDF report / profile PDF | `exportPdf`, `exportProfilePdf` | Client-side | No | Implemented (Frontend), English only |
| Backup download | JSON blob | `localStorage` | Yes (real backups) | Implemented (Frontend) |
| Restore from backup | `isBackup` + `replaceAll` | File | Yes | Partially Implemented (shallow validation) |
| Reset to sample data | `seed()` | Seed | No | Implemented (Frontend) |
| "Verified by admin" record tag | Free dropdown | `localStorage` | Yes (role-bound) | UI Only (no real verification) |
| "Charged to worker" | Hard-coded `0` | Code | No | UI Only (policy display) |
| Authentication / login | — | — | Yes | Not Implemented |
| Roles & permissions | — | — | Yes | Not Implemented |
| Audit log | — | — | Yes | Not Implemented |
| Notifications (email/SMS) | — | — | Yes | Not Implemented |
| Government integrations (Muqeem/Qiwa/Absher/GOSI/Mudad) | — | — | Yes | Not Implemented |
| Multi-user / multi-device sync | Manual JSON backup only | — | Yes | Requires Backend |

---

## 15. Missing Features & Functional Gaps

### 15.1 Actual problems (defects / risks in current behaviour)
| # | Problem | Evidence | Impact |
|---|---|---|---|
| P1 | **Restore and load validation is shallow.** `isBackup()` checks only `version === 1`, that the three arrays exist, and that each worker has `id`, `name` and a valid nationality. Payments and expenses are not checked at all | Restoring `{version:1, workers:[{id,name,nationality}]}` was accepted and the dashboard rendered with empty/NaN-derived values [Verified]. By code inspection, a payment without `date` would throw in `PaymentTable` (`localeCompare`) and `monthlySeries` (`startsWith`) | A malformed or edited backup can corrupt or crash the app; the stored corrupt data then persists |
| P2 | **Untranslated messages in Arabic mode**: "Another worker already has this passport number.", "Another worker already has this Iqama number.", "Amount is too large.", "A recorded payment cannot be dated in the future." (Plus amount-bearing messages are English by design) | Translation-coverage script; Iqama duplicate observed in English with `dir=rtl` [Verified] | Inconsistent Arabic UX |
| P3 | **Silent divergence on storage failure.** If `localStorage.setItem` throws (quota or private mode), state still updates in memory | `commit()` in `StoreProvider.jsx` | Users may believe data is saved; it is lost on reload (a toast does warn) |
| P4 | **Storage quota.** Photos are stored as base64 inside the single JSON value; browsers allow roughly 5 MB per origin | `shrink()` + `commit()` | Roughly a couple of hundred photographed workers could exhaust storage |
| P5 | **Worker ID reuse** after deleting the highest ID | `nextId()` | Confusion with previously exported files/reports |
| P6 | **Multiple tabs overwrite each other.** There is no `storage` event listener; the last tab to save wins | `StoreProvider.jsx` | Data loss if two tabs are used |
| P7 | **Kafala status and employer are not linked.** Setting status *Completed* doesn't update employer or previous employer | `WorkerForm` / seed logic only | Inconsistent records are possible |
| P8 | **Ambiguous "Active" KPI** (employment status vs Kafala status) | Dashboard shows 13 vs chart 5 | Misreading of headcount |
| P9 | Unknown `/nationality/<slug>` silently shows All Workers instead of a 404 | [Verified] | Minor |

### 15.2 Missing validations
- Iqama expiry may be any date (even years in the past) with no sanity range; transfer date has no relation to the contract dates.
- Payment date may precede the worker's contract or transfer; there is no duplicate-reference check on payments.
- The expense amount has no upper bound (the worker amount is capped at 10 M).
- Name, address and employer fields have no length limits.
- No server-side validation exists (there is no server).

### 15.3 Missing features expected for this type of product (improvements, not defects)
- Search by ID, Iqama, passport or employer; sorting; pagination; column filters by date range.
- Edit for payments and expenses; changing expense status; worker expenses on the profile.
- Per-worker or configurable installment amount and start date; due dates per installment; overdue tracking (installments currently have no calendar dates).
- Kafala transfer workflow: stages, dates, documents, history/timeline.
- Document management: passport, Iqama, contract and medical scans, with their own expiry tracking (passport expiry is not captured at all).
- Contract-expiry and passport-expiry alerts (only Iqama is monitored).
- Email/SMS/WhatsApp reminders.
- Arabic-capable PDF (embedded Arabic font).
- Users, roles, audit trail, soft delete / undo.
- Dashboard date filters and drill-downs from charts.
- Multi-company or branch support (if the business grows) **[Assumption]**.

---

## 16. Backend Integration Requirements

| Capability | Why it is needed | Suggested shape |
|---|---|---|
| **Authentication** | No access control today; PDPL requires it for personal data | Email/password or SSO, MFA for admins; session or JWT |
| **Authorization / RBAC** | Separate HR, Finance and Viewer roles; make "Verified by admin" meaningful | Roles: Admin, HR officer, Finance officer, Viewer; server-enforced |
| **Database** | Replace `localStorage`; multi-user; integrity | Relational DB (e.g. PostgreSQL). Tables: `companies`, `users`, `workers`, `kafala_events`, `payments`, `expenses`, `documents`, `audit_log`. Unique constraints on `iqama` and `passport` per company; FK cascades matching current behaviour |
| **REST/GraphQL API or Next.js Server Actions** | Map 1:1 to the existing store functions | `GET/POST/PATCH/DELETE /workers`, `/workers/:id/payments`, `/expenses`, `/reports/export`, `/backup` |
| **Server-side validation** | Mirror `lib/validate.js` (shareable as-is, it is pure JS) | Same rules + DB uniqueness |
| **File storage** | Photos and future documents | Object storage (S3-compatible) with signed URLs; remove base64 from records |
| **Audit log** | Who changed amounts, statuses or payments, and when | Append-only table; show on profile |
| **Scheduled jobs & notifications** | Iqama, passport and contract expiry; installment due reminders | Cron/queue + email/SMS provider |
| **Backups & retention** | Replace manual JSON | Automated DB backups, point-in-time recovery, retention policy |
| **Reporting service** (optional) | Arabic PDFs, large exports | Server-side PDF with Arabic fonts |
| **Government integrations** (optional, future) **[Assumption]** | Muqeem / Qiwa / Absher Business / GOSI / Mudad data | Only via official APIs/agreements; the app currently and correctly disclaims any transfer function |
| **Compliance** | Saudi PDPL; data residency | Hosting in KSA or an approved region, encryption at rest/in transit, consent and access-request handling, data-retention rules |

**Migration seam:** every write already flows through `StoreProvider`'s API object, and all business maths lives in pure modules (`lib/finance.js`, `lib/validate.js`, `lib/dates.js`). Swapping `commit()`/`localStorage` for API calls (e.g. via React Query or Server Actions) requires little or no change to the pages.

---

## 17. Production Readiness Assessment

| Dimension | Rating | Comment |
|---|---|---|
| Functional completeness (as a single-user tool) | 🟢 Good | All visible features work |
| Data persistence & integrity | 🔴 Not ready | Browser-only, single device, quota-limited, shallow restore validation |
| Security & privacy | 🔴 Not ready | No auth, no RBAC, no encryption, personal data (passport/Iqama/mobile/photo) in plain `localStorage` |
| Compliance (PDPL, audit) | 🔴 Not ready | No audit trail, consent or retention |
| Scalability | 🟠 Limited | No pagination/sorting; per-render recomputation; ~5 MB storage ceiling |
| Code quality | 🟢 Good | Small, modular, pure business logic, unit-tested core maths; very dense formatting; no TypeScript or linting |
| Test coverage | 🟠 Low | 4 tests (finance + seed validity); no component or E2E tests |
| UX / accessibility | 🟢 Good | Strong bilingual/RTL and a11y basics; minor gaps (§13) |
| Observability | 🔴 None | Only `console.error` on export failure |
| Deployment | 🟢 Simple | Static/Node Next.js app; no env configuration needed |

**Verdict:** Ready as a **demo / prototype / requirements reference**, and usable by a single administrator on one computer **with sample or non-sensitive data only**. **Not ready** to hold real worker personal data or to serve multiple users.

---

## 18. Recommendations & Future Development Roadmap

### Phase 0 – Quick fixes (frontend only, days)
1. Add the 4 missing Arabic strings (P2).
2. Deep-validate backups (payments/expenses shapes, worker required fields) before restore and on load (P1).
3. Don't apply a change to state if persisting it failed, or offer an immediate "Download backup" (P3).
4. Use non-reusing IDs (e.g. UUID or a stored counter) (P5).
5. Search by ID, Iqama, passport and employer; add table sorting (U1, U2).
6. Rename the dashboard tile to "Employed (active)" or similar (P8/U5); highlight "All Workers" in the nav on profile pages (U4); add Escape to close the mobile drawer (U3); add a favicon.
7. Add edit for payments and expenses.

### Phase 1 – Backend foundation (weeks)
1. Database + API mirroring the store functions; server-side validation reusing `lib/validate.js`.
2. Authentication + roles (Admin / HR / Finance / Viewer) and server-enforced permissions.
3. Audit log; soft delete.
4. File storage for photos; remove base64 from records.
5. Automated backups; PDPL review (hosting region, encryption, retention, access requests).

### Phase 2 – Domain depth
1. Kafala transfer workflow with stages, dates and history; auto-update employer fields on completion.
2. Document management with passport/contract expiry tracking and alerts.
3. Configurable installment amount, start month and due dates; overdue tracking.
4. Email/SMS reminders for expiries and installments.
5. Arabic-capable PDF generation; date-range reports.

### Phase 3 – Scale & integration (optional) [Assumption]
1. Multi-company / branch tenancy.
2. Official government data integrations where legally available.
3. Payroll / accounting system export (e.g. general-ledger CSV).
4. Component/E2E tests (Playwright), TypeScript migration, CI with linting.

---

## 19. Final Product Assessment

| Question | Answer |
|---|---|
| **1. What exactly is this software?** | A bilingual (EN/AR) Next.js 16 / React 19 **internal dashboard for one Saudi factory** to keep records of its Bangladeshi, Pakistani and Indian workers: identity, Iqama, employment, Kafala status, and a company-paid installment obligation with payments and expenses. |
| **2. What problem does it solve?** | It replaces scattered spreadsheets for tracking sponsorship status, Iqama expiries and company-borne per-worker payment plans, with automatic calculations, alerts, validation and exports, while explicitly keeping costs off the worker. |
| **3. Who is it for?** | The employer's HR/PRO staff, finance staff and management **[Assumption: personas]**. Technically, one unauthenticated user per browser. |
| **4. Features and modules?** | Dashboard, Company Profile, Worker Directory (all + by nationality), Worker Profile, Kafala Management, Financial Management (installments + expenses), Payment History, Reports (Excel/PDF), Settings (language, backup/restore/reset), plus EN/AR localization. |
| **5. What can users do now?** | Add/edit/delete workers (with photo), set amounts, record/delete payments, add/delete expenses, filter/search, view schedules, progress, projections and Iqama alerts, export Excel/PDF, switch language, back up, restore and reset. All of it is saved in the browser. |
| **6. Real, simulated or incomplete?** | **Real (frontend):** calculations, validation, UI, exports, i18n. **Simulated:** all data (20 invented workers); "payments" are records only. **Incomplete:** search (name only), no edit for payments/expenses, shallow restore validation, 4 untranslated messages, no transfer workflow. **Absent:** auth, roles, backend, audit, notifications, documents, integrations. |
| **7. How does it work internally?** | A single React Context (`StoreProvider`) loads `{workers, payments, expenses}` from `localStorage` (or generates the seed), exposes read access plus 8 mutation functions, and writes back on each user action. Pages derive everything else through pure functions in `lib/finance.js` and `lib/dates.js`. Exports are generated in the browser with lazily loaded jsPDF and write-excel-file. |
| **8. Backend capabilities required?** | Auth + RBAC, relational DB + API, server-side validation, file storage, audit log, scheduled notifications, automated backups, PDPL-compliant hosting; optionally Arabic PDF rendering and government integrations. |
| **9. What's missing for production?** | Everything in §16 plus the Phase 0 fixes in §18. The frontend is a solid base to build on: business logic is already isolated and tested, and the UI needs only incremental changes to sit on a real API. |

---
*Prepared by static analysis of all source files and a live run of the application from an isolated copy. No project files were modified.*
