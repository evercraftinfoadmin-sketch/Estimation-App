# Several projects for one customer

One customer → several projects → several estimates in each project, without duplicate leads.

```
Customer (Client record: name, email, phone, addresses)
├── Project 1  "Kitchen remodel"   status: Project Completed
│   ├── EST-2026-1001  ★ main estimate (contract, invoice, financials) · Accepted
│   │   └── EST-2026-1001-CO1  change order
│   └── EST-2026-1004  another estimate · Rejected
├── Project 2  "Exterior painting" status: Prospects (quote sent)
│   └── EST-2026-1010  ★ main estimate · Sent
└── Project 3  "Bathroom"          status: Leads / Clients (no estimate yet)
```

## Where

Open a lead (CRM → **Open**). The lead window has three tabs:

| Tab | What |
|---|---|
| 📋 **Project** | this project: client, **project name**, **description**, address, estimate, pipeline, photos, history |
| 📁 **Projects (N)** | every project of this customer |
| 💰 **Financial Dashboard** | the money of this project |

In **📁 Projects**:
- **+ Add New Project**: project name (required), description, property address (one of the
  customer's addresses, or **+ Add another address**), status. The project is added to the same
  customer: no new lead and no new customer record. A second project with the same name asks first.
- Each project shows its name, description, address, contract, created date, its **status** (change it
  right there), its **estimates** and its **estimate history** (created, sent, signed, accepted,
  emails with documents, status changes).
- **+ Create Estimate** inside a project starts a new estimate for that project, with the customer's
  details and the project's address filled in. It can be done at any time, also for a completed job.
- **Open** opens an estimate; **Make main** chooses the project's main estimate; **Open project**
  switches the window to that project (unsaved changes in the Project tab ask first);
  **💰 Financials** opens its Financial Dashboard.

On the CRM board each project is its own card (each project has its own status). The card shows the
project name and **👤 N projects of this customer**, which opens the Projects tab. The CRM search also
finds project names. Saved Estimates and the Financials page show the project name.

## Estimates of a project

- Every estimate created for a project belongs to it (`crmProjectId`), with its own status, options,
  change orders, signatures, sent date and history.
- One estimate is the project's **main estimate** (★): it gives the contract value, the change orders,
  the invoice and the Financial Dashboard's revenue, as before.
- **A new estimate no longer replaces the project's estimate** (before, "Create Estimate" on a project
  that had one just reopened it, and saving another estimate for the project re-linked the card to it).
  It is kept next to the main one. The main estimate changes only when:
  - you click **Make main**, or
  - another estimate of the project is **accepted** while the main one is not (accepted / signed), or
  - the main estimate is deleted: the newest accepted estimate of the project takes over, else the newest.
- The project's quote status (Prospects) follows the furthest of its estimates: one sent estimate makes
  a lead a prospect "Quote sent".

## Leads made as duplicates before

Before this change a second job for the same customer was often made as a second lead. When a lead has
the same email or phone as such a lead, the Projects tab shows **Same customer?** with
**Add to this customer's projects**. That only links it to the customer: it keeps its name, details,
estimates, financials, photos and history. Nothing is merged or deleted, and nothing changes until you
click.

## Data (backward compatible)

- The customer is the existing **Client** record (`clients`, see [CLIENTS.md](CLIENTS.md)); each CRM
  project keeps `client_id` and `propertyId` as before.
- New on the CRM project: `projectName`, `projectDescription` (empty for existing projects). With
  shared cloud data they travel in the CrmProject record's `extra` field: **no Base44 table change**, and
  existing projects are not re-uploaded (empty values do not change a record's fingerprint).
- `estimateId` is still the project's (main) estimate, so everything that reads it (invoices, change
  orders, financials, calendar, signing, lead links) works as before.
- Existing leads are not modified when the app loads. A lead is linked to a Client record only when you
  add a project for it or link a duplicate lead to it (an existing client with the same email or phone is
  used, else one is created).

## Tests

`tests/suites/projects.test.js` (44 checks, test data only): Projects tab, Add New Project (one client,
no duplicate), required and duplicate names, independent statuses, board cards and search, Create
Estimate in a project, a second estimate that keeps the main one, Make main, an accepted estimate
becoming main, deleting the main estimate, history per project, unsaved-changes warning, linking a
duplicate lead, phone layout.
