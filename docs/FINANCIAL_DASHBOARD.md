# Project Financial Dashboard

Every CRM project window has two tabs: **📋 Project** (the details, as before) and
**💰 Financial Dashboard**. The dashboard shows the whole financial picture of that one job: what the
client pays, what the company spends, what employees earn and receive, where unexpected costs and
rework happen, and the actual net profit and margin.

Open it from the project window's tab, from the **💰 Profit** line on a CRM card, or from the
**🧱 Materials** line on a card (opens the Materials section). A new lead must be saved first.

## 💰 Financials page (menu)

The **💰 Financials** item in the top menu shows every project at once:
- **profit counts only completed projects** (stage *Completed* or *Follow-up*): revenue, costs, net
  profit, margin, unexpected + rework and "where the money goes" are for completed jobs. Jobs still in
  progress are shown apart ("In Progress (not in profit)", their own totals row, and an
  "In progress · not in profit" badge on the row), so a half-finished job never inflates or lowers profit;
- cash figures count every project shown: collected from clients, outstanding client payments, unpaid
  payroll;
- where the money goes (costs by category across the projects shown);
- one row per project: stage, revenue, costs, net profit, margin, collected, client owes, unpaid payroll,
  budget (over / under the planned budget), plus totals rows (completed · in profit / in progress);
- the CSV has a "Counted in profit" column;
- search, stage filter (default: jobs, plus any project with costs recorded), "show only" (losing money,
  over budget, client still owes, unpaid payroll), sorting, and **⬇ Export CSV**.

### By month

The first list on the page switches between **By project** and **By month** (the choice is remembered
on this device). By month shows one row per month, newest first, for the last 12 months, this year,
last year or all months, with a total row, summary cards and its own **⬇ Export CSV**:

| Column | What counts in the month (Pacific time) |
|---|---|
| New leads | CRM projects created that month |
| Estimates | estimates dated that month; an offer with options counts once, at its highest option; change orders are not counted |
| Signed | estimates the client signed that month through the app (signature date) |
| Invoiced | invoices dated that month (void invoices never count) |
| Collected | client payments received that month: invoice payments, deposits on the project, money received for additional work |
| Costs incurred | materials, labor, basic and unexpected expenses and rework, by their own date, for every project |
| Completed jobs, Revenue, Profit, Margin | projects completed that month, with their whole revenue, costs and profit (the same figures as their Financial Dashboard tab) |
| Misc expenses | company expenses entered for that month |
| Returns | money back entered for that month |
| Net profit | job profit − misc expenses + returns |

**🧾 Misc expenses** (gas, insurance, phone, software…) belong to a month, not to a project: **+ Misc
expense** at the top of the page, or **+ Add** in the month's row. Month, amount, what for, notes. They are
listed under the table, where they can be edited or deleted, and are in the CSV. "Costs incurred" stays
project costs only, and the project figures and the By project view do not change. Stored in `evercraftMiscExpenses`
and shared through the Base44 table `MiscExpense` ([base44-misc-expense-entity.json](base44-misc-expense-entity.json));
until that table exists they stay in the browser where they were entered, then upload by themselves.

**↩ Returns** are in the same place and work the same way: money you got back in a month, for example
materials returned to the store. A return adds to the month's net profit. It is stored with the misc
expenses, as `kind: "return"` with a positive amount (in the record's `extra`). A return whose cost was already
lowered in the project must not be entered here too.

Where a date is missing:
- a project saves **when it was completed** the moment it moves to Project Completed (kept when it moves
  on to Follow-up, removed if it is moved back). Projects finished before this was added take the month
  from their history ("Status changed to Project Completed"), else their scheduled end / start date, else
  their last change;
- a cost or payment without a date counts in the month it was entered (a payment on an invoice: the
  invoice's month);
- estimates marked Accepted by hand have no signing date, so they are not in Signed.

A note under the table says how many figures were placed this way.

Click a row (or **Open**) to open that project's Financial Dashboard tab. The page uses the same
calculation as the tab, so the numbers always match.

## What is on the tab

1. **13 figures (KPI cards):** Total Project Revenue, Original Contract Value, Approved Additional
   Work, Total Material Costs, Total Labor Costs, Basic Expenses, Unexpected Expenses, Rework Costs,
   Total Project Costs, Net Profit, Profit Margin, Outstanding Client Payments, Unpaid Payroll.
   **Click a figure marked ✎ to type it by hand:** contract value, approved additional work, materials,
   labor, basic and unexpected expenses, rework. Total Project Revenue can be typed too: the contract
   value changes to match. Costs, profit, margin, outstanding payments and unpaid payroll stay calculated.
   - A typed total replaces the total of the records everywhere (tab, CRM card, Financials page). The
     records and the estimate do not change, and the card says "Set by hand" with the records' total.
   - While it is set, adding or editing records does not change that figure (a message says so).
     **↺ Use the records total** goes back.
   - What a typed cost adds to or removes from the records counts as paid; unpaid costs are never more
     than the total. By month, it is spread over the months of its records (without records: the month
     it was typed).
2. **💵 Client Payments (money received):** **💵 Record client payment** (top of the tab) or
   **+ Record payment** in the section. Amount, date, method, note and **Recorded on**:
   - one of the project's invoices (default: the one with a balance). The payment is saved **on that
     invoice**, so the Invoices page, the invoice's paid / balance / status and the invoice history
     follow. Paying more than the invoice balance asks first.
   - **No invoice yet** (deposit / direct payment): saved on the project. When the invoice is made,
     **Edit → Recorded on** moves it onto the invoice (moved, not copied: never counted twice).
   The section lists every payment received (invoice payments, deposits, money received for additional
   work), with total revenue, invoiced, received and remaining to collect. The same amount on the same
   date again asks first.
3. **Cash flow vs profitability:** two separate panels (see below).
4. **Estimate vs actual:** Category | Planned | Actual | Difference for materials, labor, basic
   expenses, unexpected expenses, rework, total costs, revenue and net profit. Overruns are red
   ("Over budget" / "Below plan"), savings green ("Saved" / "Above plan"). **✎ Planned budget**
   sets the planned amounts.
5. **Expense breakdown:** each cost category with its amount and its % of total costs.
6. **Filters:** date from / to, category (also each basic-expense category), employee / supplier,
   payment status. They filter the record lists and the transaction history; the figures at the top
   always show the whole project.
7. **Sections**, each with **+ Add**, **Edit** and **✕** (delete):
   - **Materials:** material, store / supplier, quantity, unit, unit price, total (qty × unit price),
     purchase date, paid / not paid, notes, attachments.
   - **Labor & Payroll:** employee / contractor, work description, work date, hours × hourly rate or
     a fixed payment, total, payments made (date, amount, note: the payment history), status
     (Paid / Partially Paid / Unpaid, from the payments), notes. **Pay remaining balance** adds a payment
     for the rest. Accrued payroll is shown separately from paid payroll.
   - **Basic Expenses:** category (Transportation, Fuel, Equipment rental, Parking, Delivery, Disposal /
     Trash removal, Permits, Other expenses), description, amount, date, paid / not paid, notes,
     attachments.
   - **Unexpected Expenses:** description, reason, amount, date, responsible person, paid / not paid,
     notes, attachments.
   - **Rework:** description, reason, responsible employee / contractor, labor cost, material cost, total,
     date, notes, photos / attachments. Enter rework hours and materials here only, not again under
     Labor or Materials.
   - **Additional Work:** description, price, expected material and labor costs, expected profit, status
     (Proposed / Approved / Completed / Paid), approval date, payment status (and amount received when
     partially paid), notes.
7. **Transaction history:** every money event, newest first: costs, payroll payments, approved additional
   work, change orders and client payments (from the invoices).

Records are saved the moment **Save** is pressed in the record window, and every figure is recalculated
after each change. Saving the Project tab never changes them.

## Formulas

```
Total Revenue  = Original Contract Value + Approved Additional Work
Total Costs    = Materials + Labor + Basic Expenses + Unexpected Expenses + Rework
Net Profit     = Total Revenue − Total Costs
Profit Margin  = Net Profit / Total Revenue × 100 %      ("—" when there is no revenue)
```

- **Original Contract Value** = the linked estimate (when the client signed several options, their sum).
  A job without an estimate: enter it in **✎ Planned budget**.
- **Approved Additional Work** = accepted change orders + additional-work entries with status Approved,
  Completed or Paid. *Proposed* work (and draft / sent change orders) is shown but never counted.
- **Labor** counts what was earned (accrued), paid or not. Unpaid payroll = earned − paid, per person
  (an overpayment never makes it negative). When more was paid than the hours × rate or fixed amount
  come to (or none was entered), the amount paid is the cost, so every payment lowers the profit.
- **Planned revenue** = the original contract; **planned profit** = original contract − planned costs.

## Cash flow vs profitability

| Cash flow (money that moved) | Profitability (what the job earns) |
|---|---|
| Total invoiced (the project's invoices) | Total revenue |
| Total collected from client (invoice payments + money received for additional work tracked here) | Total accrued expenses (= total costs) |
| Outstanding receivables (invoiced, not collected) | of which not paid yet |
| Remaining client balance (revenue not collected yet) | Unpaid payroll |
| Total paid expenses | Accrued vs paid payroll |
| Net cash position (collected − paid expenses) | Net project profit and margin |

A contract is not money received, an invoice is not a payment collected, payroll earned is not payroll
paid, and an expense incurred is not always paid: each is shown separately.

## Where the data comes from (no duplicates)

| Figure | Source |
|---|---|
| Original contract | the project's linked estimate (Estimates) |
| Change orders | the job's change orders (Estimates). Listed in Additional Work automatically. **+ Costs** adds expected costs and notes to one, linked to it, so it is never counted twice. |
| Invoiced, client payments | the project's invoices and their payments (Invoices); a payment recorded in 💵 Client Payments on an invoice is saved on that invoice |
| Deposits not on an invoice yet | stored on the CRM project (`finance.clientPayments`) |
| Materials | the project's materials list (the same list the CRM card shows) |
| Labor, expenses, rework, additional work, planned budget | stored on the CRM project (`finance`) |

Every record belongs to one CRM project. A record has a unique id, so it is saved once; adding a record
with the same date, description and amount as an existing one asks first.

## Data structure

Stored on the CRM project (`constructionEstimatorCRM`), only when the project has financial data, so
existing projects keep exactly their shape:

```
materials: [{id, name, store, qty, unitPrice, unit?, date?, notes?, unpaid?, createdAt?, updatedAt?}]
finance: {
  plan: {materials?, labor?, basic?, unexpected?, rework?},
  contractValue?,                     // only for a job without an estimate
  overrides?: {contract?, additional?, materials?, labor?, basic?, unexpected?, rework?},  // totals typed by hand: {value, at}
  labor:      [{id, worker, description, date, mode: "hourly"|"fixed", hours, rate, fixedAmount,
                payments: [{id, date, amount, note}], notes, createdAt, updatedAt}],
  basic:      [{id, category, description, amount, date, unpaid?, notes, …}],
  unexpected: [{id, description, reason, amount, date, responsible, unpaid?, notes, …}],
  rework:     [{id, description, reason, responsible, laborCost, materialCost, date, unpaid?, notes, …}],
  additional: [{id, description, price, materialCost, laborCost, status, approvalDate,
                payStatus, received?, changeOrderId?, date, notes, …}],
  clientPayments: [{id, date, amount, method, note?, createdAt, updatedAt}]  // only payments not on an invoice
}
```

Empty values are not stored. With shared cloud data (Base44) `finance` travels in the CrmProject
record's `extra` field: **no table change is needed**, and projects without financial data are not
re-uploaded. Two people editing the same project's records at the same moment follow the usual conflict
rule (the cloud copy is kept, the other copy saved as a conflict copy).

**Attachments** (receipts, invoices, photos, documents, up to 15 MB each) are kept in this browser's
IndexedDB, with the project photos (owner `fin:<project id>:<record id>`). Like project photos they are
not shared through the cloud yet and are not in the JSON backup.

The lead's **History** records financial changes (record added / updated / deleted, payroll payments,
planned budget updated, client payment received / updated / deleted).

## Tests

`tests/suites/finance.test.js` builds a test job (fake data) and checks every figure against amounts
worked out by hand, plus editing, deleting, duplicates, filters, attachments, the history, reload, the
cloud round trip and the phone layout. Run: `cd tests && node run.js finance`.
