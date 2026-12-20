# Software Requirements Specification (SRS)
## Odoo 20 Inventory — Core Receipt · Stock · Delivery Loop

**Document ID:** SRS-ODOO-INV-CORE
**Version:** **1.0.0 — BASELINE (frozen 2026-10-12)**
**Baseline:** Odoo 20.0 Community Edition (`20.0-20261012`), database `aisep`, as inspected via JSON-RPC on 2026-10-12
**Prepared in:** AISEP project workspace — first validation case (Odoo inventory scenario)
**Method:** As-built requirements recovery (reverse-engineering from the running system; see §1.2); requirement statements follow **EARS** syntax (see §1.5)
**Chinese companion:** `srs-odoo-inventory-core-zh-summary.md` (中文摘要与术语对照)
**Freeze record:** frozen as **v1.0 baseline** on 2026-10-12 by owner instruction; supersedes drafts v0.1–v0.2.1.

> **At a glance**
> - **What this is:** an as-built requirements specification of the *core inventory loop* of a running Odoo 20 Community instance — Receipts → Stock → Deliveries, with stock adjustments, replenishment, and lot/serial tracking.
> - **Why:** the "requirement side" input for the first AISEP methodology validation case (kick-off decision 2026-10-08: install Odoo, start with a small controllable scope, reverse-engineer functions into requirement scenarios, then compare AI-generated results against them).
> - **Scope:** 7 feature areas, 70 atomic "shall" requirements in **EARS** syntax, each with a Given/When/Then acceptance stub and a source reference traceable to the instance.
> - **Data:** 12 core tables (10 `stock_*` + product/UoM master data).
> - **Provenance tags on every requirement:** `[AS-BUILT]` verified in the instance · `[STD]` standard Odoo behavior per official documentation · `[DECIDED]` owner decision incorporated · `[VERIFY]` open for owner confirmation (all closed in v0.2 — Appendix B).
> - **Demo dataset inside scope:** 35 products (wholesale office furniture), 29 open transfers, 4 order points, 20 internal stock quant rows, 2 lot-tracked products.
> - **Out of scope (this version):** internal & batch transfers, packages, multi-step routes, multi-warehouse/multi-company operations, scrap, reporting screens, purchase/sales apps (see §2.7; returns, References and barcode flows queued for iteration 2 per owner decision).
> - **Status:** **v1.0 baseline — FROZEN 2026-10-12.** All owner decisions closed; residual optional spot-checks (Appendix B.2, R-1/R-2) do not block the baseline; post-freeze changes require a new revision and delta note.

---

## 1. Introduction

### 1.1 Purpose

This document specifies the requirements satisfied by the core inventory operations of the Odoo 20 Community instance under study. It is written to be:

1. **a reviewable statement of "what the system does"** — readable by business and product stakeholders without Odoo internals;
2. **a verifiable baseline** — every requirement carries an acceptance stub and a source reference that can be checked against the running instance;
3. **an input for the AISEP pipeline** — the requirement side of the first end-to-end validation case ("有需求、有结果": requirements now, generated/system results later, gaps analysed in between).

### 1.2 Scope, baseline and provenance method

**Product scope.** The subject is the *as-configured* inventory behavior of database `aisep` (Odoo 20.0 Community, Inventory application plus its supporting apps: Contacts, UoM, Products). Reporting screens, the second company (Chicago), and apps outside the configured scope (Purchase, Sales, Manufacturing, Accounting) are not installed or not exercised; they are excluded (§2.7).

**Method — as-built recovery.** This SRS was reverse-engineered from the running system on 2026-10-12 using read-only JSON-RPC inspection: installed apps, menu trees, operation types, models and stored fields, sequences, scheduled jobs, and the demo dataset itself. Each requirement is tagged:

| Tag | Meaning |
|---|---|
| `[AS-BUILT]` | Verified against the live instance (data, configuration, or API response) on 2026-10-12. |
| `[STD]` | Standard Odoo 20 behavior, per official documentation (see Appendix C). Not individually re-verified in this instance. |
| `[VERIFY]` | Needs owner confirmation (UI walkthrough or decision). Logged in Appendix B. |
| `[DECIDED]` | Owner decision recorded 2026-10-12 (Appendix B.1). |

**Important limitation (stated honestly):** the instance currently contains *vendor demo data only* — no user customizations, no custom models or fields (verified). Therefore this SRS describes **standard Odoo behavior in the as-installed configuration**, not a bespoke scenario. Any future customization (new routes, locations, workflows) would create a delta against this baseline.

### 1.3 Definitions, acronyms and abbreviations

| Term | Meaning in this document |
|---|---|
| **Transfer / Picking** | An inventory operation document (`stock.picking`). In Odoo 20 UI, called "Transfer". Types: Receipt (incoming), Delivery (outgoing), Internal. |
| **Move** | One product demand/execution line of a transfer (`stock.move`): product, demand qty, source/destination locations, state. |
| **Move line** | The detailed execution of a move (`stock.move.line`): actually shipped/received quantity, lot/serial, package. |
| **Quant** | The stock ledger row (`stock.quant`): on-hand quantity of one product at one location (optionally per lot), plus reserved quantity. |
| **Location** | Physical or virtual stock point (`stock.location`), typed: internal, vendor, customer, inventory (loss), production, transit, view. |
| **Operation type** | Classifies transfers (`stock.picking.type`): Receipt / Delivery / Internal, with defaults, sequence, and behavior switches (e.g. backorder policy, lot usage). |
| **Route / Rule** | Warehouse logistics configuration: a route (`stock.route`) groups rules (`stock.rule`) that define how products move (e.g. Vendors → Stock). |
| **Order point (reordering rule)** | `stock.warehouse.orderpoint`: min/max stock rule per product; triggered automatically by the scheduler and/or manually from the Replenishment view. |
| **Scheduler** | The procurement engine run daily by a cron job (and on demand) that evaluates order points and creates the needed transfers. |
| **Backorder** | The remainder of a transfer when part of the demand was processed (partial validation). |
| **Demand** | The planned quantity on a move (`product_uom_qty`). |
| **Done quantity** | The actually processed quantity (`quantity` on moves/move lines). |
| **Reserved quantity** | Stock earmarked for this transfer (`reserved_quantity` on quants), reducing availability for others. |
| **Lot / Serial number** | Tracked unit identifiers (`stock.lot`): lot = batch, serial = unique piece. |
| **UoM** | Unit of measure (`uom.uom`). |
| **Chatter** | The message/activity log attached to documents (mail framework). |

### 1.4 References

- [Odoo 20 Inventory documentation — index](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory.html)
- [One-step receipts and deliveries](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/shipping_receiving/daily_operations/receipts_delivery_one_step.html)
- [Reservation methods](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/shipping_receiving/reservation_methods.html) · [At confirmation](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/shipping_receiving/reservation_methods/at_confirmation.html)
- [Reordering rules](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/replenishment/reordering_rules.html) · [Replenishment report](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/replenishment/report.html)
- [Physical inventory counting](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/count_products.html) · [Cycle counts](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/cycle_counts.html)
- [Locations](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/use_locations.html) · [Lots and serial numbers](https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/product_management/product_tracking/lots.html)
- Evidence snapshots: `evidence/*.json` (read-only API dumps taken 2026-10-12; index in Appendix A).
- Methodology and community references (incl. the EARS PRD skill): see Appendix C.

### 1.5 Requirement conventions (EARS-based)

Every functional requirement states exactly one behavior in **EARS** syntax (Easy Approach to Requirements Syntax), followed by an acceptance stub and a source reference:

| EARS mode | Sentence pattern | Used for |
|---|---|---|
| **Ubiquitous** | The system shall &lt;behavior&gt; | standing capability |
| **When** (event-driven) | **When** &lt;trigger&gt;, the system shall &lt;behavior&gt; | normal-flow events |
| **While** (state-driven) | **While** &lt;state&gt;, the system shall &lt;behavior&gt; | behavior bound to a state |
| **If** (unwanted behavior) | **If** &lt;unwanted condition&gt;, then the system shall &lt;behavior&gt; | exceptions/errors **only** — normal branches use **When** |
| **Where** (optional feature) | **Where** &lt;feature is in use&gt;, the system shall &lt;behavior&gt; | configuration-dependent capability |
| **Complex** | **While** &lt;state&gt;, **When** &lt;event&gt;, the system shall &lt;behavior&gt; | combined conditions |

Requirement block format:

```
**FR-<AREA>-<nn> — <title>** · EARS: <mode> · Priority: <Essential|Conditional|Optional> · <provenance tag>
<one EARS sentence, keyword in bold>

- **Given** <precondition>
- **When** <single trigger>
- **Then** <externally observable outcome>

*Source: <menu path / action / model-field / configuration / demo record>*
```

Conventions: requirement sentences stay at the behavior level ("what", observable); implementation references (menus, models, fields, records) appear **only** in the Source line. Priority per IEEE 830 §4.3.5: **Essential** = required for the core loop; **Conditional** = required under the stated configuration; **Optional** = desirable, not required. IDs are stable (`FR-<area>-<nn>`, `NFR-<group>-<nn>`). The requirement set is validated for completeness — every state has **While** coverage, every event has **When** coverage, every exception has **If** coverage; the state × event matrix is in §3.5.

---

## 2. Overall Description

### 2.1 Product perspective

The system is a configured instance of **Odoo Community Edition 20.0** (server build `20.0-20261012`), accessed through the standard web client on the local network. Inventory capability comes from Odoo's `stock` module family; supporting master data comes from `product`, `uom`, and `contacts`. Two operational details matter for the requirements:

1. **Single database, two companies configured, one exercised.** Companies "My Company (San Francisco)" (active context) and "My Company (Chicago)" exist; all operational data lives in the first. Cross-company behavior is out of scope.
2. **The procurement stack is "stock-only".** Purchase, Sales, and Manufacturing are *not installed*. Consequently replenishment (order points) generates **receipts directly** from the vendor virtual location — there is no RFQ/purchase-order step in this configuration. This is a deliberate scope observation, not a gap.

Automation: a cron worker runs housekeeping jobs and the **Procurement scheduler daily**; the scheduler can also be invoked manually from the menu. All state is stored in the server database; the client is browser-based; a JSON-RPC API is available (used for the evidence snapshots).

### 2.2 Product functions (summary)

| # | Feature area | What it covers | FRs |
|---|---|---|---|
| F1 | **Receipts** | Inbound transfers from vendors into stock, incl. partial receipt & backorders, lot entry, replenishment-generated receipts | FR-RCP-01…13 |
| F2 | **Stock & locations** | The stock ledger (quants), availability vs reservation, location model, opening balances | FR-STK-01…09 |
| F3 | **Physical inventory & adjustments** | Counting stock and applying differences through the virtual adjustment location | FR-ADJ-01…06 |
| F4 | **Deliveries** | Outbound transfers to customers, incl. reservation, partial delivery & backorders, lot selection | FR-DLV-01…14 |
| F5 | **Lot / serial tracking** | Configuring tracking per product; capturing, reserving, and reporting lots through the loop | FR-LOT-01…08 |
| F6 | **Replenishment** | Order points (min/max), manual ordering, automatic scheduling, generated receipts | FR-RPL-01…10 |
| F7 | **Master data & configuration** | Products, partners, warehouses, operation types, routes/rules, sequences, access groups | FR-CFG-01…10 |

The areas interlock in one loop: **Replenishment creates receipts → receipts increase stock (quants, lot-aware) → stock is adjusted when counts say so → deliveries consume stock; every step is reserved, executed, and recorded.**

### 2.3 User classes and characteristics

| User class | In system as | Expectation |
|---|---|---|
| **Inventory user** (warehouse operator) | `stock` user group | Executes the daily loop: confirm, reserve, record quantities, validate transfers; performs counts. |
| **Inventory manager** | `stock` manager group | Everything a user does, plus configuration: products, warehouses, operation types, routes, order points, settings. |
| **System administrator** | system group (demo `Mitchell Admin`) | Technical administration; in practice holds the manager rights as well in this instance. |
| **Automated process** | cron worker | Runs the daily scheduler and housekeeping jobs; acts without a human user. |

Demo users present: `Mitchell Admin` (admin, used for this study), `Marc Demo`, `Monica Light` (non-logged-in demo accounts). User interface language is Chinese (`zh_CN`); English remains available.

### 2.4 Operating environment

Web browser (any modern browser) against the Odoo server; relational database backend; server currently on the analyst's Windows workstation (`http://localhost:8069`, reachable across the lab VPN at `172.16.10.254:8069`). Datetimes stored in UTC, displayed per user timezone. No hardware or OS dependency is part of the requirements in scope.

### 2.5 Design and implementation constraints

- **Framework conventions are binding**: Odoo ORM models with chatter on documents, per-operation-type sequences, group-based security, configuration via Settings and Configuration menus. Requirements are written to the *behavior*; any regeneration/replacement must reproduce the data model semantics of §3.3.
- **Single-step logistics**: warehouse reception and delivery are configured as **1 step** (Vendors → Stock; Stock → Customers). Multi-step variants exist as dormant operation types (archived) and are out of scope.
- **Community edition**: no Studio, no enterprise-only apps.
- Quantities: product UoM with per-UoM rounding; the demo uses unit quantities.

### 2.6 Assumptions and dependencies

- The cron worker stays enabled; otherwise automatic replenishment degrades to manual "Run Scheduler" (still functional).
- Master data (products, partners) is maintained from within this system; no external master-data feed exists.
- The demo dataset (Appendix A) stays as-is for validation purposes; it is the reference population for acceptance checks.
- Vendor sourcing needs no supplier pricelist: with Purchase absent, receipts created by replenishment use the vendor location without a partner reference.

### 2.7 Features deliberately out of scope (candidate for later iterations)

| Area | Current state in instance | Why out |
|---|---|---|
| Internal transfers | "Internal" menu present; all internal operation types **archived** (1-step warehouse) | Keep first scope tight; candidate iteration 2 |
| Batch transfers | 2 demo batches exist; "Batch Transfers" setting **off** | Iteration 2 |
| Packages / package types | 2 package types; 0 packages in use | Iteration 2 |
| Multi-step routes (pick/pack/ship, 2–3 step receipt) | Types archived; configured as 1-step | Iteration 2/3 |
| Multi-warehouse (Chicago) / multi-company ops | Second company + warehouse exist, empty | Iteration 3 (owner note: duplicates of the same functions) |
| Putaway rules / storage categories | 0 rules; 6 storage categories | Iteration 3 |
| Replenishment: MTO route | "Replenish on Order (MTO)" route exists (for Chicago) | Iteration 3 |
| References (`stock.reference`, v20) | Menu present; no records | **Owner-decided: iteration 2** |
| Scrap | Menu present; implemented on moves with a scrap flag in v20; no records | Iteration 2 |
| Reporting screens (Stock, Moves History/Analysis, Stock by Location) | Menus present | Iteration 2 |
| Returns (reverse transfers) | Return actions exist on transfers (verified); not exercised | **Owner-decided: iteration 2 (2026-10-12)** |
| Barcode app flows | `barcodes` app installed; operation-type barcode flows unconfigured | **Owner-decided: configure in iteration 2** |
| Purchase / Sales / Manufacturing integration | Apps not installed | Out of project scope |
| Sign on delivery, owner tracking | Settings OFF | Later |
| Lot expiration / alert dates | Feature OFF | **Owner-decided: in scope for phase 1** — FR-LOT-08 |

---

## 3. Specific Requirements

*(3.1 external interfaces; 3.2 functional requirements F1–F7; 3.3 data requirements; 3.4 non-functional requirements; 3.5 traceability & coverage.)*

### 3.1 External interface requirements

#### 3.1.1 User interfaces

All interaction is through the Odoo web client. The Inventory application exposes the following navigation (as-built, English labels; the live UI is localized to Chinese):

| Menu path | Opens | Backing model |
|---|---|---|
| Inventory ▸ Overview | Operation types dashboard | `stock.picking.type` |
| Inventory ▸ Operations ▸ Transfers ▸ Receipts / Deliveries / Internal | Transfer lists filtered by type | `stock.picking` |
| Inventory ▸ Operations ▸ Jobs ▸ Batch Transfers | Batch transfer list | `stock.picking.batch` |
| Inventory ▸ Operations ▸ Adjustments ▸ Physical Inventory | Count-entry view | `stock.quant` (inventory mode) |
| Inventory ▸ Operations ▸ Adjustments ▸ Scrap | Scrap list | `stock.move` (scrap-filtered) |
| Inventory ▸ Operations ▸ Procurement ▸ Replenishment | Replenishment report (order points) | `stock.warehouse.orderpoint` |
| Inventory ▸ Operations ▸ Procurement ▸ References | Reference list | `stock.reference` |
| Inventory ▸ Operations ▸ Procurement: run scheduler | Manual scheduler trigger | server action |
| Inventory ▸ Products ▸ Products / Lots–Serial Numbers / Packages | Master data & tracking | `product.template`, `stock.lot`, `stock.package` |
| Inventory ▸ Reporting ▸ Stock / Stock by Location / Moves History / Moves Analysis | Reporting | `product.product`, `stock.quant`, `stock.move.line`, `stock.move` |
| Inventory ▸ Configuration ▸ Settings / Warehouse Management / Products / Delivery | Configuration | various |

Form views use a status-bar workflow (buttons enabled by state: *Mark as To Do / Reserve / Validate / Cancel*, plus *Lock/Unlock* after completion), editable quantity columns with a picked-checkbox for partial processing, and a chatter for messages/activities.

#### 3.1.2 Software interfaces

- **JSON-RPC API** (`POST /jsonrpc`; session authentication via `/web/session/authenticate`): full read/write access with database credentials; used for all evidence snapshots.
- **Scheduled jobs (cron)**: daily Procurement scheduler plus housekeeping jobs; managed under Settings ▸ Technical ▸ Scheduled Actions. `[AS-BUILT]`
- **Email/activities**: standard chatter notifications; no custom templates in scope.

#### 3.1.3 Communication interfaces

HTTP(S) on port 8069 (web client and API); no other integration endpoints configured in scope.

### 3.2 Functional requirements

Requirements are grouped by feature area (F1–F7). "Source" cites the menu/action, model field, configuration, or demo record that anchors the requirement.

#### 3.2.1 F1 — Receipts (inbound transfers)

**FR-RCP-01 — View and filter inbound transfers** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall provide a list of all inbound transfer documents, filterable by status, showing document number, partner, scheduled date and status.

- **Given** the user has Inventory access
- **When** the user opens Inventory ▸ Operations ▸ Transfers ▸ Receipts
- **Then** only transfers of operation type "Receipt" are listed (demo: 8 records, `WH/IN/00001…00008`) with status chips Draft / Ready / Done.

*Source: menu action 267 `stock.method_action_picking_tree_incoming`; `stock.picking` records of type `WH/IN`.*

**FR-RCP-02 — Create a receipt manually** · EARS: When · Essential · `[AS-BUILT]`
**When** the user creates a new receipt and adds at least one product line, the system shall store it as a draft inbound transfer with its own sequence number and the configured default locations.

- **Given** the user can edit transfers
- **When** the user saves a new receipt
- **Then** the next number of the receipt sequence is assigned (e.g. `WH/IN/00009`), source *Vendors* and destination *WH/Stock* are pre-filled from the operation type.

*Source: `stock.picking.type` #1 (WH/IN; defaults Vendors → WH/库存); sequence `WH/IN/`.*

**FR-RCP-03 — Record product lines with demand quantities** · EARS: When · Essential · `[AS-BUILT]`
**When** the user adds or edits lines on a receipt, the system shall record one demand line per product with quantity and unit of measure.

- **Given** a draft receipt
- **When** the user adds a product line (e.g. *[FURN_7777] Office Chair*, 35 Units)
- **Then** a demand move with that quantity appears on the receipt.

*Source: `stock.move.product_uom_qty` (Demand); demo line on `WH/IN/00002`.*

**FR-RCP-04 — Attribute vendor and source document** · EARS: When · Conditional · `[AS-BUILT]`
**When** the user sets a vendor partner or a source-document reference on a receipt, the system shall store them on the document header.

- **Given** a receipt in an editable state
- **When** the user sets Partner or Origin
- **Then** the header reflects the partner/origin; replenishment-generated receipts instead carry the order-point origin (see FR-RCP-11).

*Source: `stock.picking.partner_id`, `.origin`; demo `WH/OUT/…` partner *Wood Corner*; `WH/IN/00008` origin `OP/00001,OP/00002,OP/00003`.*

**FR-RCP-05 — Plan the receipt date** · EARS: When · Essential · `[STD]`
**When** a receipt is created or edited, the system shall default its scheduled date to the current time and store any user change.

- **Given** a draft receipt
- **When** the user sets a scheduled date
- **Then** the date is saved on the transfer and shown in planning views.

*Source: `stock.picking.scheduled_date`.*

**FR-RCP-06 — Confirm a receipt and make it ready** · EARS: When · Essential · `[STD]`
**When** the user confirms a draft receipt, the system shall move it to the ready state and reserve its quantities.

- **Given** a draft receipt
- **When** the user clicks *Mark as To Do*
- **Then** the status becomes *Ready* (reservation is automatic at confirmation; receipt moves are immediately available because the source location is the unlimited vendor location); *Check Availability* remains available as a manual re-reserve.

*Source: `stock.picking.type.reservation_method = at_confirm` (all four active types); demo receipts in *Ready* state.*

**FR-RCP-07 — Record actually received quantities** · EARS: When · Essential · `[STD]`
**When** goods arrive and the user records quantities per line, the system shall store them as the done quantities of the transfer.

- **Given** a ready receipt
- **When** the user enters done quantities (optionally marking lines as picked)
- **Then** the done quantities are stored on the moves/move lines, pending validation.

*Source: `stock.move.quantity`, `.picked`; `stock.move.line.quantity`.*

**FR-RCP-08 — Validate a receipt and increase stock** · EARS: When · Essential · `[STD]`
**When** the user validates a receipt whose quantities match the demand, the system shall complete it and increase on-hand stock.

- **Given** a receipt with recorded quantities
- **When** the user clicks *Validate*
- **Then** the transfer becomes *Done* (completion timestamp set) and on-hand quantities at the destination increase by the received quantity (lot-aware, see F5).

*Source: `stock.picking.state=done`, `.date_done`; quant semantics per §3.3. Evidence note: no demo receipt is yet validated; the done-posted moves in the demo are opening balances (FR-STK-09).*

**FR-RCP-09 — Partial receipt creates a backorder** · EARS: When · Essential · `[AS-BUILT config]`
**When** the user validates fewer quantities than demanded, the system shall ask whether to create a backorder and, on confirmation, create a linked follow-up receipt for the remainder.

- **Given** the operation type's backorder policy is *Ask* (as-built: all four active types)
- **When** the user validates a partial quantity
- **Then** a dialog offers the backorder; if accepted, a new receipt for the remainder is created, linked to the original via *Back Order of*.

*Source: `stock.picking.type.create_backorder = ask`; `stock.picking.backorder_id` / `backorder_ids`.*

**FR-RCP-10 — Cancel a receipt, or refuse when already done** · EARS: Complex · Conditional · `[STD]`
**When** a receipt that is not done is cancelled by the user, the system shall cancel the document and its moves; **If** the receipt is already done, then the system shall refuse cancellation.

- **Given** a receipt in Draft or Ready state
- **When** the user clicks *Cancel*
- **Then** the document and moves become *Cancelled* with no stock effect; done receipts cannot be cancelled directly (the platform offers a return workflow instead — out of scope here).

*Source: `stock.picking.state` values incl. `cancel`; standard Odoo done-document protection.*

**FR-RCP-11 — Replenishment-generated receipts** · EARS: When · Essential · `[AS-BUILT]`
**When** the replenishment engine procures stock for one or more order points, the system shall create an inbound transfer whose moves link back to those order points.

- **Given** order points requiring replenishment
- **When** the scheduler runs (daily job or manual trigger)
- **Then** a receipt is created (demo: `WH/IN/00008`, origin listing `OP/00001,OP/00002,OP/00003`) with demand quantities computed by the rules, and each move references its order point.

*Source: demo `WH/IN/00008` (created 2026-10-12 by the scheduler job); `stock.move.orderpoint_id`, `.origin`.*

**FR-RCP-12 — Capture lot/serial numbers on receipt** · EARS: Where · Essential · `[AS-BUILT config]`
**Where** lot/serial tracking is enabled for a product, **When** its receipt line is processed, the system shall require an identifying number and record it on the move line.

- **Given** the receipt operation type allows creating new numbers (as-built: *create new* enabled, *use existing* disabled)
- **When** the user processes a line of a tracked product (demo: *Drawer*, *Cable Management Box*)
- **Then** the entered lot/serial number is stored on the move line and carried into the resulting stock rows.

*Source: operation type switches `use_create_lots = true`, `use_existing_lots = false`; `stock.move.line.lot_name`/`lot_id`; tracked products `[FURN_8855]`, `[FURN_5555]`.*

**FR-RCP-13 — Print the receipt document** · EARS: When · Essential · `[DECIDED]`
**When** the user requests printing, the system shall produce a printable document reflecting the receipt's current lines.

- **Given** a receipt
- **When** the user selects *Print*
- **Then** a PDF of the transfer is generated.

*Source: standard Odoo report engine; `stock.picking.printed` flag exists.*
#### 3.2.2 F2 — Stock & locations

**FR-STK-01 — On-hand stock visibility per product** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall maintain for every stock-tracked product a current on-hand quantity, kept up to date by every posted movement, and shall display it wherever the product is viewed.

- **Given** stock exists at internal locations (demo: 20 stock rows across 2 locations)
- **When** the user views a product or a stock listing
- **Then** the on-hand figure reflects the sum of its stock rows at internal locations.

*Source: `stock.quant` rows (18 at `WH/Stock`, 2 at `WH/Stock/Shelf 2`); product list shows *On Hand* for storable products.*

**FR-STK-02 — Stock ledger per product × location × lot** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall keep stock as separate ledger rows per product, location and lot/serial number, so that quantities are attributable to a precise place (and batch).

- **Given** a product with stock
- **When** an item is received, delivered, or adjusted at a location
- **Then** the corresponding product × location (× lot) row changes value; distinct rows are visible per location (demo: same product *Cable Management Box* held as two lot-specific rows at *Shelf 2*).

*Source: `stock.quant` (product_id, location_id, lot_id, quantity); demo rows for `[FURN_5555]` split by `CM-BOX-00001`/`CM-BOX-00002`.*

**FR-STK-03 — Reserved versus available quantity** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall distinguish reserved stock from free stock, so that quantities earmarked for transfers are excluded from what is available to others.

- **Given** a delivery has reserved stock
- **When** the user inspects a stock row
- **Then** it shows both the on-hand quantity and the reserved quantity (demo: *Large Cabinet* on hand 500, reserved 230; *Drawer* reserved 15).

*Source: `stock.quant.reserved_quantity`; `stock.quant.available_quantity` (derived); demo quant rows.*

**FR-STK-04 — Hierarchical, typed locations** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall organize locations in a named hierarchy under typed locations — internal (physical), vendor, customer, inventory (loss), production, transit, and structural (virtual) — used as sources and destinations of all movements.

- **Given** the warehouse configuration
- **When** the user views the location tree
- **Then** locations show their full path (e.g. *WH/Stock/Shelf 2*) and type; transfers reference them as source/destination.

*Source: `stock.location` (complete_name, usage, location_id parent); demo tree: Wh/Stock with *Shelf 1/2* children, *Vendors*, *Customers*, *Inventory adjustment*, *Production*.*

**FR-STK-05 — Balanced ledger with virtual counterparts** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall keep the stock position self-balancing: every quantity entering a physical location is accompanied by the matching negative entry at a virtual location (and vice versa when leaving).

- **Given** any posted stock movement
- **When** stock is added without a receipt (opening balance) or removed without a delivery (loss)
- **Then** the counterpart quantity is visible at the relevant virtual location (demo: opening balances appear as negative quantities at *Inventory adjustment* for each physical row).

*Source: demo done-moves `Inventory adjustment → WH/Stock` (2026-10-12) and negative counterpart quants at `Inventory adjustment`.*

**FR-STK-06 — Only storable products are stock-tracked** · EARS: Where · Essential · `[AS-BUILT]`
**Where** a product is marked storable ("Track Inventory"), the system shall hold and move it as stock; products not marked storable (services) shall not create stock rows.

- **Given** the product catalogue (demo: 35 products — 27 storable, two of them lot-tracked; 8 non-storable incl. services)
- **When** operations involve a service product
- **Then** no stock row is created for it.

*Source: `product.template.is_storable` / `.type`; stock report filter `is_storable = true`.*

**FR-STK-07 — Inventory overview dashboard** · EARS: When · Optional · `[AS-BUILT]`
**When** the user opens the Inventory Overview, the system shall show the operation types with their pending workload.

- **Given** Inventory access
- **When** the user opens Inventory ▸ Overview
- **Then** the operation-type cards (receipts, deliveries, …) and their counts are displayed.

*Source: menu action 284 on `stock.picking.type`.*

**FR-STK-08 — Default location targeting per setting** · EARS: Where · Conditional · `[AS-BUILT: off]`
**Where** the multi-location feature is disabled (as-built), the system shall post all warehouse operations against the main stock location; when enabled, operations may target specific child locations instead.

- **Given** the as-built configuration (storage locations setting *off*)
- **When** warehouse operations are processed
- **Then** quantities land in the main stock location; the dormant child locations exist but are not used by default.

*Source: setting group for storage locations = off; demo transfers all target `WH/库存`; child locations `Shelf 1/2`, *Small Refrigerator*, *Gate A/B* unused by documents.*

**FR-STK-09 — Opening balances via the inventory-adjustment mechanism** · EARS: When · Essential · `[AS-BUILT]`
**When** initial stock is established for a location/product, the system shall post completed movements from the inventory-adjustment virtual location into stock, with date and responsible user recorded.

- **Given** an empty product/location
- **When** the balance is seeded (demo: 20 done moves on 2026-10-12 carrying each product into stock)
- **Then** on-hand increases, and the ledger keeps the virtual-source counterpart (see FR-STK-05).

*Source: demo done moves (`Inventory adjustment → WH/库存 / Shelf 2`), all dated 2026-10-12 12:33, no transfer document attached.*

#### 3.2.3 F3 — Physical inventory & adjustments

**FR-ADJ-01 — Count-entry view lists stock rows** · EARS: When · Essential · `[AS-BUILT]`
**When** the user opens the Physical Inventory view, the system shall list stock rows (product × location, optionally × lot) with their on-hand quantity and columns for counted quantity, difference, and a counting date.

- **Given** Inventory access
- **When** the user opens Inventory ▸ Operations ▸ Adjustments ▸ Physical Inventory
- **Then** each stock row appears with *On Hand*, *Counted*, *Difference* and *Scheduled* columns.

*Source: server action 241 on `stock.quant`; fields `inventory_quantity` (Counted), `inventory_diff_quantity` (Difference), `inventory_date` (Scheduled), `inventory_quantity_set`.*

**FR-ADJ-02 — Record counted quantities** · EARS: When · Essential · `[STD]`
**When** the user enters a counted quantity on a stock row, the system shall hold it as the candidate counted value until the count is applied.

- **Given** a stock row in the counting view
- **When** the user types the physically counted quantity
- **Then** the counted value is kept on the row and flagged as set, without changing on-hand yet.

*Source: `stock.quant.inventory_quantity`, `.inventory_quantity_set`.*

**FR-ADJ-03 — Show the counting difference** · EARS: When · Essential · `[AS-BUILT]`
**When** a counted quantity differs from the recorded on-hand, the system shall display the difference (counted − on hand).

- **Given** a counted row
- **When** the counted value is set
- **Then** the difference column reflects count minus on-hand.

*Source: `stock.quant.inventory_diff_quantity`.*

**FR-ADJ-04 — Apply counts to stock** · EARS: When · Essential · `[AS-BUILT]`
**When** the user applies the entered counts, the system shall post the necessary adjustments through the inventory-adjustment virtual location and update on-hand quantities.

- **Given** one or more rows carry counted values
- **When** the user applies the count
- **Then** adjustments post (in or out) from/to *Inventory adjustment*, on-hand reflects the counted value, and — for tracked products — the adjustment stays lot-specific.

*Source: adjustment semantics shared with FR-STK-09 evidence; `stock.quant` inventory fields; lot-level adjustment rows in demo (negative counterparts per lot).*

**FR-ADJ-05 — Schedule and request counts** · EARS: Complex · Conditional · `[AS-BUILT]`
**When** a count is requested on stock rows, or scheduled counting is due, the system shall record the scheduled counting date on the rows and maintain inventory cadence dates on locations.

- **Given** the counting view (with the *Request a Count* action) or a location with a counting frequency
- **When** the user requests a count (setting a date and an assignee) or sets the cadence
- **Then** the rows carry a scheduled count date (*Scheduled* column) and the location shows *Last Inventory* / *Next Expected* dates.

*Source: counting view actions *Apply / Apply All / Clear / Request a Count* (`stock.action_stock_request_count` → wizard `stock.request.count`: date, assignee, quants); quant field `inventory_date`; location fields `cyclic_inventory_frequency` / `last_inventory_date` / `next_inventory_date` — verified 2026-10-12.*

**FR-ADJ-06 — Adjustment traceability** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall keep every applied adjustment traceable as a completed movement record with its date, locations, quantity and responsible user.

- **Given** an applied count
- **When** the user reviews the movement history of the product
- **Then** the adjustment movements are listed with their virtual source/destination and timestamps.

*Source: demo done moves from *Inventory adjustment* (dated, user-stamped); move history view exists (Reporting ▸ Moves History).*
#### 3.2.4 F4 — Deliveries (outbound transfers)

**FR-DLV-01 — View and filter deliveries** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall provide a list of all outbound transfer documents, filterable by status, showing document number, customer, scheduled date and status.

- **Given** the user has Inventory access
- **When** the user opens Inventory ▸ Operations ▸ Transfers ▸ Deliveries
- **Then** only transfers of operation type "Delivery" are listed (demo: 21 records, `WH/OUT/00001…00021`).

*Source: menu action 268 `stock.method_action_picking_tree_outgoing`; demo `WH/OUT` records.*

**FR-DLV-02 — Create a delivery manually** · EARS: When · Essential · `[AS-BUILT]`
**When** the user creates a new delivery and adds at least one product line, the system shall store it as a draft outbound transfer with its own sequence number and the configured default locations.

- **Given** the user can edit transfers
- **When** the user saves a new delivery
- **Then** the next number of the delivery sequence is assigned (e.g. `WH/OUT/00022`), source *WH/Stock* and destination *Customers* are pre-filled from the operation type.

*Source: `stock.picking.type` #2 (WH/OUT; defaults WH/库存 → Customers); sequence `WH/OUT/`.*

**FR-DLV-03 — Record product lines with demand quantities** · EARS: When · Essential · `[AS-BUILT]`
**When** the user adds or edits lines on a delivery, the system shall record one demand line per product with quantity and unit of measure.

- **Given** a draft delivery
- **When** the user adds a product line (e.g. *Four Person Desk* ×10)
- **Then** a demand move with that quantity appears on the delivery (cf. demo `WH/OUT/00019`).

*Source: `stock.move.product_uom_qty`; demo delivery lines.*

**FR-DLV-04 — Attribute the customer** · EARS: When · Conditional · `[AS-BUILT]`
**When** the user sets a customer partner on a delivery, the system shall store it on the document and use it as the addressee context of the shipment.

- **Given** a delivery in an editable state
- **When** the user sets Partner
- **Then** the header shows the customer (demo deliveries carry partner *Wood Corner*).

*Source: `stock.picking.partner_id`; demo `WH/OUT` records.*

**FR-DLV-05 — Confirm a delivery and reserve stock** · EARS: When · Essential · `[STD + AS-BUILT config]`
**When** the user confirms a draft delivery, the system shall reserve the available stock for it.

- **Given** a draft delivery and available stock
- **When** the user clicks *Mark as To Do*
- **Then** quantities are reserved at the source location (reservation method *at confirmation*), and the delivery is *Ready* when the full demand is reserved.

*Source: `stock.picking.type.reservation_method = at_confirm`; reservation semantics per official docs (Appendix C).*

**FR-DLV-06 — Handle stock shortage at confirmation** · EARS: Complex · Essential · `[STD]`
**While** available stock is insufficient, **When** the delivery is confirmed (or re-reserved), the system shall keep the deliverable part reserved and mark the document *Partially Available* or *Waiting*, remaining reservable later as stock arrives.

- **Given** demand exceeding available stock (demo: 10 deliveries in *Waiting* state)
- **When** confirmation/reservation runs
- **Then** reserved quantities cover what is available; the rest stays demand; the document state reflects partial availability.

*Source: `stock.move.state` incl. `partially_available`; demo state mix (`confirmed` 10, `assigned` 15 across both types).*

**FR-DLV-07 — Re-run availability check** · EARS: When · Essential · `[STD]`
**When** new stock has arrived and the user clicks *Check Availability*, the system shall attempt to reserve again for the selected delivery.

- **Given** a waiting or partially available delivery
- **When** the user triggers the availability check
- **Then** any newly available quantities become reserved and the state updates.

*Source: standard Odoo action; reserved quantity semantics (`stock.quant.reserved_quantity`).*

**FR-DLV-08 — Reservation exclusivity** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall deduct reserved quantities from availability, so the same stock cannot be promised to two deliveries.

- **Given** stock reserved by one delivery (demo: 230 of 500 *Large Cabinets* reserved)
- **When** another delivery tries to reserve the same product
- **Then** only the unreserved remainder is available to it.

*Source: `stock.quant.reserved_quantity` vs `quantity`; demo figures.*

**FR-DLV-09 — Validate a full delivery and decrease stock** · EARS: When · Essential · `[STD]`
**When** the user validates a delivery whose quantities match the demand, the system shall complete it and decrease on-hand stock.

- **Given** a reserved delivery
- **When** the user clicks *Validate*
- **Then** the transfer becomes *Done* (completion timestamp set), stock leaves `WH/Stock → Customers`, and reserved quantities are released against the outgoing movement (lot-aware, see F5).

*Source: `stock.picking.state=done`, `.date_done`; quant semantics per §3.3.*

**FR-DLV-10 — Partial delivery creates a backorder** · EARS: When · Essential · `[AS-BUILT config]`
**When** the user validates fewer quantities than demanded, the system shall ask whether to create a backorder and, on confirmation, create a linked follow-up delivery for the remainder.

- **Given** the operation type's backorder policy is *Ask* (as-built)
- **When** the user validates a partial quantity
- **Then** a dialog offers the backorder; if accepted, a new delivery for the remainder is linked to the original.

*Source: `stock.picking.type.create_backorder = ask`; `stock.picking.backorder_id`.*

**FR-DLV-11 — Select existing lot/serial numbers on delivery** · EARS: Where · Essential · `[AS-BUILT config]`
**Where** lot/serial tracking is enabled for a product, **When** its delivery line is processed, the system shall require selecting the numbers from existing stock and reserve them at lot level.

- **Given** the delivery operation type uses existing numbers only (as-built: *create new* disabled, *use existing* enabled)
- **When** the user processes a tracked line (demo: *Drawer*, reserved 15 on one lot)
- **Then** the chosen lot/serial is recorded on the move line and its stock row shows the reservation.

*Source: operation type switches `use_existing_lots = true`, `use_create_lots = false`; `stock.move.line.lot_id`; demo reserved quantity on lot row `0000000000029`.*

**FR-DLV-12 — Warn when processing more than available** · EARS: If · Conditional · `[AS-BUILT]`
**If** the user attempts to process a quantity exceeding what is physically available, then the system shall present an insufficient-stock warning identifying the product, location and available quantity before the operation completes.

- **Given** a delivery line whose processed quantity exceeds available stock
- **When** the user proceeds
- **Then** the warning shows product / location / available quantity / unit, and requires explicit confirmation to continue.

*Source: warning wizard `stock.warn.insufficient.qty` (fields: product, location, available quantity, unit) — verified via API 2026-10-12. Dialog wording: residual R-1 (Appendix B.2).*

**FR-DLV-13 — Cancel a delivery, or refuse when already done** · EARS: Complex · Conditional · `[STD]`
**When** a delivery that is not done is cancelled by the user, the system shall cancel the document and release its reservations; **If** the delivery is already done, then the system shall refuse cancellation.

- **Given** a delivery in Draft/Ready/Partially Available state
- **When** the user clicks *Cancel*
- **Then** the document and moves become *Cancelled* and reserved quantities are freed; done deliveries cannot be cancelled directly.

*Source: `stock.picking.state` incl. `cancel`; standard done-document protection.*

**FR-DLV-14 — Print the delivery document** · EARS: When · Essential · `[DECIDED]`
**When** the user requests printing, the system shall produce a printable delivery document reflecting the delivery's current lines.

- **Given** a delivery
- **When** the user selects *Print*
- **Then** a PDF of the delivery document is generated.

*Source: standard Odoo report engine.*

#### 3.2.5 F5 — Lot / serial tracking

**FR-LOT-01 — Configure tracking per product** · EARS: When · Essential · `[AS-BUILT]`
**When** an administrator sets the tracking mode of a product (none / by lots / by unique serial number), the system shall apply that mode to all subsequent movements of the product.

- **Given** a storable product
- **When** its tracking mode is set (demo: 2 products tracked by lots — *Drawer*, *Cable Management Box*)
- **Then** future receipts/deliveries/adjustments of the product require or carry an identifier accordingly.

*Source: `product.template.tracking` (values `lot`/`serial`); demo products `[FURN_8855]`, `[FURN_5555]`.*

**FR-LOT-02 — Maintain lot/serial records** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall maintain identification records for lots and serial numbers, unique per product, with their on-hand quantity.

- **Given** tracked products have moved
- **When** the user views *Lots / Serial Numbers*
- **Then** each number is listed with its product and on-hand quantity (demo: `CM-BOX-00001`, `CM-BOX-00002`, `LOT-000001`, `0000000000029`).

*Source: `stock.lot` (name, product_id, product_qty); demo records.*

**FR-LOT-03 — Create numbers while receiving** · EARS: Where · Essential · `[AS-BUILT config]`
**Where** the receipt flow allows creating new numbers, **When** new stock of a tracked product arrives, the system shall record the new lot/serial on the receipt line and create the corresponding record upon validation.

- **Given** a tracked product on a receipt
- **When** the user enters a new number on the line (e.g. `CM-BOX-00003`)
- **Then** validation creates/links the lot record and the received stock is attributable to it.

*Source: operation type switches (create new numbers on receipts); `stock.move.line.lot_name`; lot creation semantics [STD].*

**FR-LOT-04 — Select and reserve numbers on delivery** · EARS: Where · Essential · `[AS-BUILT]`
**Where** a product is tracked, **When** it is shipped, the system shall deliver identified quantities — the reservation and the outgoing movement reference specific lot/serial numbers.

- **Given** tracked stock on hand
- **When** a delivery line for the product is processed
- **Then** the selected numbers (and only those) leave stock (demo: 15 units reserved against lot `0000000000029`).

*Source: `stock.move.line.lot_id`; reserved quantity on the demo lot row.*

**FR-LOT-05 — Lot-level stock visibility** · EARS: When · Essential · `[AS-BUILT]`
**When** the user views a lot/serial record, the system shall show where and how much of it is on hand.

- **Given** a lot record
- **When** the user opens it
- **Then** its per-location stock rows are listed (demo: *Cable Management Box* lots each held at *Shelf 2*).

*Source: `stock.lot.product_qty`; related stock rows per lot.*

**FR-LOT-06 — Lot identity persists through adjustments** · EARS: When · Essential · `[AS-BUILT]`
**When** stock of a tracked product is adjusted, the system shall keep the adjustment lot-specific rather than pooling it anonymously.

- **Given** a counted correction on a tracked row
- **When** the adjustment is applied
- **Then** the ledger rows and their virtual counterparts remain per lot (demo: negative adjustment rows per lot for both tracked products).

*Source: demo adjustment quants per lot at *Inventory adjustment*.*

**FR-LOT-07 — Serial numbers identify single units** · EARS: Where · Conditional · `[STD]`
**Where** the tracking mode is "by unique serial number", the system shall treat each number as one unit, so quantities per number are one.

- **Given** a serial-tracked product
- **When** it is received or delivered
- **Then** each unit requires its own number; quantity per number stays 1.

*Source: tracking mode semantics per official docs (Appendix C). No serial-tracked products in the demo dataset.*

**FR-LOT-08 — Expiration and alert dates** · EARS: Where · Conditional · `[DECIDED]`
**Where** the expiration feature is enabled (owner-decided: in scope for phase 1), the system shall track expiration and alert dates on lot records and surface them in stock views.

- **Given** the feature is enabled and dates are set on lots (demo lots currently carry no dates)
- **When** stock of those lots is viewed or dispatched
- **Then** expiration/alert information accompanies the lot per configuration (alerts, removal policies).

*Source: owner decision 2026-10-12 (Appendix B.1, OU-15); capability per Odoo documentation (Appendix C); enabling and date entry to be configured during phase-1 setup.*

#### 3.2.6 F6 — Replenishment

**FR-RPL-01 — Define a reordering rule (order point)** · EARS: When · Essential · `[AS-BUILT]`
**When** the user defines a minimum and maximum quantity for a product at a stock location, the system shall store a reordering rule with those thresholds, its trigger mode, and an optional route.

- **Given** a storable product
- **When** the user saves an order point (demo: 4 rules — Office Lamp 5–10, Flipover 5–28, Office Chair 3–5, Desk Organizer 75–225)
- **Then** the rule appears in Inventory ▸ Operations ▸ Procurement ▸ Replenishment with its trigger (Auto/Manual).

*Source: `stock.warehouse.orderpoint` demo records `OP/00001`, `OP/00002`, `OP/00003`, `OP/00005`.*

**FR-RPL-02 — Evaluate need and compute the order quantity** · EARS: When · Essential · `[STD + AS-BUILT]`
**When** the system evaluates a reordering rule, the system shall compare the product's forecast quantity with the rule's minimum, and compute how much must be ordered to reach the maximum.

- **Given** a rule whose forecast falls below its minimum
- **When** the replenishment evaluation runs
- **Then** a to-order quantity is shown for the rule (demo: Desk Organizer rule displays 225 to order).

*Source: order-point fields `qty_forecast`, `qty_on_hand`, `qty_to_order_computed` / `qty_to_order_manual`; demo values.*

**FR-RPL-03 — Order manually from the replenishment list** · EARS: When · Essential · `[AS-BUILT]`
**When** an operator clicks *Order* on a suggestion in the Replenishment list, the system shall create the procurement for the suggested quantity.

- **Given** a rule with a positive to-order quantity (demo: Desk Organizer rule, manual trigger)
- **When** the user clicks *Order* (shown while the to-order quantity is positive)
- **Then** the procurement is created (FR-RPL-04/06); a companion *Automate* action (manual rules only) converts the rule to automatic ordering.

*Source: replenishment list buttons `action_replenish` (*Order*) and `action_replenish_auto` (*Automate*) — verified 2026-10-12; Replenishment view server action 301.*

**FR-RPL-04 — Trigger ordering automatically in the scheduled run** · EARS: When · Essential · `[AS-BUILT]`
**When** the scheduler runs, the system shall process all rules whose trigger is *Auto* and whose forecast is below the minimum, creating the needed procurements.

- **Given** auto-triggered rules (demo: Office Lamp, Flipover, Office Chair) with forecasts below minimum
- **When** the scheduler ran on 2026-10-12 (first run after install)
- **Then** procurements were created for exactly those rules, and the resulting receipt `WH/IN/00008` carries their origin references.

*Source: demo `WH/IN/00008` origin `OP/00001,OP/00002,OP/00003`; rule `trigger = auto`; order-point write timestamps matching the scheduler run.*

**FR-RPL-05 — Run the scheduler daily and on demand** · EARS: When · Essential · `[AS-BUILT]`
**When** the scheduler's schedule fires (as-built: once per day), or **when** the user triggers it manually from the menu, the system shall execute the replenishment evaluation.

- **Given** the scheduler job exists and is active (last run and next run are recorded)
- **When** either trigger occurs
- **Then** rules are evaluated and the results are dated accordingly.

*Source: cron job `Procurement: run scheduler` (interval 1 day; last run 2026-10-12); menu action 210 `Procurement: run scheduler`.*

**FR-RPL-06 — Link procurements back to their rules** · EARS: When · Essential · `[AS-BUILT]`
**When** the scheduler creates stock movements for a rule, the system shall record on each movement which rule (and which source document set) produced it.

- **Given** the receipt generated by the scheduler
- **When** the user inspects its lines
- **Then** each move references its order point, and the document's origin lists the rule references.

*Source: `stock.move.orderpoint_id`; demo `WH/IN/00008` moves.*

**FR-RPL-07 — Consolidate a run into one transfer** · EARS: When · Essential · `[AS-BUILT]`
**When** several rules for the same location and route trigger in one evaluation, the system shall group their procurements into a single transfer document with one line per product.

- **Given** three triggered rules (Office Chair, Flipover, Office Lamp)
- **When** the scheduler ran
- **Then** one receipt (`WH/IN/00008`) contains all three demand lines with their individual quantities (62 / 168 / 200).

*Source: demo `WH/IN/00008` with 3 moves from 3 order points.*

**FR-RPL-08 — Demand-based min/max suggestion** · EARS: Where · Optional · `[AS-BUILT fields]`
**Where** a rule is configured to base its thresholds on demand, the system shall derive suggested minimum/maximum values from recent demand history with the configured factor.

- **Given** the demo rules are configured with a one-month demand basis at 100% factor
- **When** the rule is reviewed (with a recompute action)
- **Then** suggested min/max appear alongside the current manual values.

*Source: fields `min_max_based_on` (value `one_month`), `min_max_based_on_factor` (100), `daily_demand`; UI surface: residual R-2 (Appendix B.2).*

**FR-RPL-09 — Snooze a replenishment** · EARS: When · Optional · `[AS-BUILT]`
**When** an operator snoozes a manual rule's suggestion, the system shall suppress it until the chosen date.

- **Given** a manual-trigger rule with a suggestion (the *Snooze* button appears for manual rules only)
- **When** the operator applies snooze and picks a date (dialog *Snooze Orderpoint*: predefined period or explicit date)
- **Then** the rule is hidden from the replenishment list while snoozed (default *Not Snoozed* filter treats empty or past dates as active) and reappears once the date has passed.

*Source: list button → action 228 → wizard `stock.orderpoint.snooze`; search filter `filter_not_snoozed`; field `snoozed_until` — verified 2026-10-12.*

**FR-RPL-10 — Replenish without a purchasing application** · EARS: Where · Essential · `[AS-BUILT]`
**Where** no purchasing application is installed (as-built), the system shall realize replenishment as inbound transfers sourced from the vendor location — no purchase-order step is involved.

- **Given** the as-built module set (purchasing absent)
- **When** a rule procures stock
- **Then** the result is a receipt (FR-RPL-04) whose source is *Vendors*; no vendor document is created.

*Source: module list (no purchase module); demo receipt generated by scheduler with source *Vendors*.*

#### 3.2.7 F7 — Master data & configuration

**FR-CFG-01 — Maintain product master data** · EARS: When · Essential · `[AS-BUILT]`
**When** a user with product rights creates or edits a product, the system shall store its name, type (goods/service/combo), stock-tracking flag, unit of measure and category.

- **Given** product management rights
- **When** the user saves a product (demo: 35 templates / 45 variants, e.g. *[FURN_7777] Office Chair*, goods, track-inventory on, Units)
- **Then** the product is available for use in operations according to its flags.

*Source: `product.template` (type, is_storable, tracking, uom_id, categ_id); demo product records.*

**FR-CFG-02 — Maintain a product category hierarchy** · EARS: When · Essential · `[AS-BUILT]`
**When** categories are created with parent-child relations, the system shall organize products hierarchically.

- **Given** the category list (demo: Goods ▸ Furniture ▸ Office / Outdoor; Services; Expenses; Home Construction)
- **When** the user assigns a category to a product
- **Then** the product is reported under that path.

*Source: `product.category` (complete_name); demo 7 categories.*

**FR-CFG-03 — Maintain partner master data** · EARS: When · Essential · `[AS-BUILT]`
**When** partners (companies or individuals) are created, the system shall use them as vendors on inbound documents and customers on outbound documents.

- **Given** the partner list (demo: 60 partners; *Wood Corner* appears on all completed-example transfers)
- **When** a partner is referenced on an operation
- **Then** the document shows the partner; role usage is derived from the operation type in this configuration.

*Source: `res.partner`; demo `stock.picking.partner_id`. Note (verified 2026-10-12): no vendor/customer role fields exist in this configuration — roles are contextual (vendor from inbound use, customer from outbound use).*

**FR-CFG-04 — Configure warehouses and operation types** · EARS: When · Essential · `[AS-BUILT]`
**When** a warehouse is configured, the system shall manage its operation types (receipt, delivery, and the archived multi-step variants) with per-type defaults, numbering and behavior switches.

- **Given** the main warehouse (demo: one active warehouse + one for the second company)
- **When** the user opens Configuration ▸ Warehouse Management ▸ Operation Types
- **Then** each type shows its sequence, default source/destination, backorder policy, reservation method, and lot switches; 16 types exist (4 active; 12 archived multi-step types).

*Source: `stock.picking.type` (active counts; switches incl. `create_backorder=ask`, `reservation_method=at_confirm`); `stock.warehouse` (reception/delivery steps = one step).*

**FR-CFG-05 — Routes and rules define the paths** · EARS: When · Essential · `[AS-BUILT]`
**When** a warehouse is configured, the system shall install its logistics routes as rules connecting source locations, destination locations, and the operation type used for each leg.

- **Given** the one-step configuration
- **When** the user opens Configuration ▸ Routes / Rules
- **Then** the receipt route (Vendors → Stock) and delivery route (Stock → Customers) each contain their rule; a make-to-order route exists as a further option.

*Source: demo routes (receive/deliver per warehouse + MTO) and 5 rules; `stock.route` / `stock.rule` fields.*

**FR-CFG-06 — Automatic document numbering** · EARS: When · Essential · `[AS-BUILT]`
**When** a document of a given operation type is created, the system shall assign its number from that type's sequence.

- **Given** the configured sequences
- **When** documents are created
- **Then** numbers follow the sequence (receipts `WH/IN/…`, deliveries `WH/OUT/…`, rules `OP/…`; batch transfers `BATCH/…`); sequences for archived flows also exist (`WH/INT/`, `WH/PICK/`, `WH/PACK/`, `WH/QC/`, `WH/STOR/`, `WH/XD/`).

*Source: `ir.sequence` records; demo document names.*

**FR-CFG-07 — Units of measure catalogue** · EARS: Where · Conditional · `[AS-BUILT]`
**Where** products use units of measure, the system shall keep a units catalogue and stamp the unit on every quantity line.

- **Given** the unit catalogue (demo: 14 units incl. Units, Pack of 6, kg, m²)
- **When** operations record quantities
- **Then** quantities carry their unit; advanced conversion features exist as an option (currently off).

*Source: `uom.uom` demo list; products' `uom_id`; conversion setting group off.*

**FR-CFG-08 — Enforce access through user groups** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall grant inventory capabilities through role groups: operators (execute operations) and managers (configure), with administrative users holding the full set.

- **Given** the three demo users
- **When** a user without the manager role opens configuration areas
- **Then** configuration is not editable; operations remain executable per the operator role.

*Source: group set on the admin user (`stock` user + manager groups); standard group semantics [STD].*

**FR-CFG-09 — Settings govern optional capabilities** · EARS: Ubiquitous · Essential · `[AS-BUILT]`
The system shall gate optional capabilities behind settings, and the as-built configuration is: lot/serial tracking **on**; product variants **on**; multi-location, multi-warehouse, packages, owner tracking, batch transfers **off**.

- **Given** the settings state above
- **When** users operate the system
- **Then** only the enabled capabilities are exposed in daily flows (e.g. lot fields appear; package fields do not).

*Source: group membership of the demo admin; related FRs (STK-08, DLV-11, RCP-12).*

**FR-CFG-10 — Scheduled jobs are visible and configurable** · EARS: When · Optional · `[AS-BUILT]`
**When** an administrator opens the scheduled-actions list, the system shall show all active jobs (as-built: 24, including the daily replenishment scheduler) and allow adjusting their cadence.

- **Given** technical settings access
- **When** the list is opened
- **Then** each job shows its interval and last/next run.

*Source: cron records (2026-10-12); `ir.cron`.*
### 3.3 Data requirements

The system stores all inventory state in the following core entities. "Table" names are the Odoo model names on which the physical tables are based. Field lists are selective (the fields that participate in the requirements); the full stored-field inventory per table is in the evidence dumps (`evidence/fields_*.json`).

#### 3.3.1 Entity overview

```mermaid
erDiagram
    stock_picking_type }o--|| stock_warehouse : "belongs to"
    stock_warehouse }o--|| stock_location : "main stock location"
    stock_picking_type ||--o{ stock_picking : "classifies"
    stock_picking }o--|| stock_location : "source"
    stock_picking }o--|| stock_location : "destination"
    stock_picking }o--|| res_partner : "party (vendor/customer)"
    stock_picking ||--o{ stock_move : "contains"
    stock_move }o--|| product_product : "for product"
    stock_move }o--|| uom_uom : "unit"
    stock_move ||--o{ stock_move_line : "detailed by"
    stock_move_line }o--o| stock_lot : "identified by"
    stock_quant }o--|| product_product : "of"
    stock_quant }o--|| stock_location : "at"
    stock_quant }o--o| stock_lot : "per lot"
    stock_route ||--o{ stock_rule : "groups"
    stock_rule }o--|| stock_location : "source"
    stock_rule }o--|| stock_location : "destination"
    stock_rule }o--|| stock_picking_type : "creates"
    stock_warehouse_orderpoint }o--|| product_product : "for"
    stock_warehouse_orderpoint }o--|| stock_location : "at"
    stock_lot }o--|| product_product : "of product"
    product_template ||--o{ product_product : "variants"
    product_template }o--|| product_category : "categorized"
    product_template }o--|| uom_uom : "unit"
```

#### 3.3.2 Core table catalog

**T1. `stock_picking` — Transfer document** *(UI: Transfer; demo: 29 records)*
The header document of every receipt/delivery/internal movement.

| Field | Type | Role / note |
|---|---|---|
| `name` | char | Sequence number (`WH/IN/00001…`, `WH/OUT/…`) |
| `state` | selection | `draft` → `waiting` (blocked/chained) → `confirmed` (waiting availability) → `assigned` (ready) → `done` / `cancel` |
| `picking_type_id` | m2o → picking type | Classifies direction & behavior |
| `location_id` / `location_dest_id` | m2o → location | Source / destination (defaults from type) |
| `partner_id` | m2o → partner | Vendor (receipts) / customer (deliveries) |
| `origin` | char | Source document text (e.g. `OP/00001,…` for scheduler-made receipts) |
| `scheduled_date` / `date_deadline` | datetime | Planning dates |
| `date_done` | datetime | Completion timestamp |
| `backorder_id` / `backorder_ids` | m2o / o2m | Link between an original and its remainder |
| `move_ids` / `move_line_ids` | o2m | Lines and detailed lines |
| `is_locked` | bool | Post-completion lock against edits |
| `printed`, `note`, chatter fields | mixed | Printing flag, internal note, message log |

**T2. `stock_move` — Demand / execution line** *(demo: 53 records, 20 done = opening balances)*

| Field | Type | Role / note |
|---|---|---|
| `product_id` / `product_uom_qty` | m2o / float | Product and demand quantity |
| `quantity` | float | Actually processed quantity |
| `picked` | bool | Marks a line as (partially) processed |
| `state` | selection | as transfer, plus `partially_available` (partially reserved) |
| `location_id` / `location_dest_id` | m2o | Movement path |
| `picking_id` | m2o → transfer | Parent document (empty for inventory adjustments) |
| `orderpoint_id` | m2o → order point | Set when generated by replenishment |
| `rule_id` / `route_ids` | m2o / m2m | Logistics rule that produced the move |
| `procure_method` | selection | `make_to_stock` (default) / `make_to_order` |
| `is_inventory` / `is_scrap` | bool | Flags an adjustment / a scrap movement (scrap lives on moves in v20) |
| `reference` / `origin` | char | Display reference & origin |
| `move_orig_ids` / `move_dest_ids` | m2m | Chaining links between moves |
| `date` / `date_deadline` | datetime | Effective / planned |
| `warehouse_id`, `company_id` | m2o | Ownership context |

**T3. `stock_move_line` — Detailed execution line** *(demo: 39 records)*

| Field | Type | Role / note |
|---|---|---|
| `move_id` / `picking_id` | m2o | Parent move & transfer |
| `product_id` / `quantity` | m2o / float | Product and detailed quantity (lot-splittable) |
| `lot_id` | m2o → lot | Lot/serial actually handled |
| `lot_name` | char | Entry field for a *new* lot at receipt time |
| `location_id` / `location_dest_id` | m2o | Path per line |
| `picked` / `state` / `date` | mixed | Processing flags, state, time |
| `package_id` / `result_package_id` | m2o | (Dormant feature) packages |

**T4. `stock_quant` — Stock ledger row** *(demo: 20 rows)*
One row per product × location × lot (+ nullable owner/package), holding current quantities.

| Field | Type | Role / note |
|---|---|---|
| `product_id` / `location_id` | m2o | Identity of the row |
| `lot_id` | m2o → lot | Nullable; set for tracked products |
| `quantity` | float | On-hand quantity (negative allowed on virtual locations) |
| `reserved_quantity` | float | Reserved for pending transfers |
| `available_quantity` | float (computed) | quantity − reserved |
| `inventory_quantity` / `inventory_diff_quantity` | float | Counted value / difference (counting mode) |
| `inventory_date` / `inventory_quantity_set` | date / bool | Scheduled count date; count entered flag |
| `in_date`, `user_id`, `company_id` | mixed | Ledger timestamps & ownership |

**T5. `stock_location` — Stock point** *(demo: 17 non-view + 2 structural)*

| Field | Type | Role / note |
|---|---|---|
| `name` / `complete_name` | char | Own and full path name (`WH/Stock/Shelf 2`) |
| `usage` | selection | `internal`, `supplier` (vendor), `customer`, `inventory`, `production`, `transit`, `view` |
| `location_id` | m2o (self) | Parent for hierarchy |
| `warehouse_id`, `company_id` | m2o | Ownership |
| `barcode`, `active` | char, bool | Barcode-ready naming, archivable |
| `replenish_location` | bool | Marks replenishable points |
| `removal_strategy_id`, `storage_category_id` | m2o | Dormant capabilities (putaway/removal) |
| `cyclic_inventory_frequency`, inventory dates | int/date | Counting cadence (dormant) |

**T6. `stock_warehouse` — Warehouse**

| Field | Type | Role / note |
|---|---|---|
| `name` / `code` | char | Warehouse name and short code |
| `view_location_id`, `lot_stock_id` | m2o | Structural view node and main stock location |
| `in_type_id`, `out_type_id`, `int_type_id`, (`pack_/pick_/qc_/store_/xdock_type_id`) | m2o | Its operation types (most archived in 1-step) |
| `reception_steps`, `delivery_steps` | selection | As-built: `one_step` both sides |
| `reception_route_id`, `delivery_route_id` | m2o | Its logistics routes |
| `resupply_wh_ids` | m2m | Inter-warehouse resupply (dormant) |

**T7. `stock_picking_type` — Operation type** *(demo: 16, of which 4 active)*

| Field | Type | Role / note |
|---|---|---|
| `name` / `code` | char / selection | `incoming` / `outgoing` / `internal` |
| `sequence_code` / `sequence_id` | char / m2o | Numbering (`WH/IN/`, `WH/OUT/`) |
| `warehouse_id`, `company_id` | m2o | Ownership |
| `default_location_src_id` / `default_location_dest_id` | m2o | Defaults applied to new documents |
| `reservation_method` | selection | `at_confirm` (as-built) / `manual` / `by_date` |
| `create_backorder` | selection | `ask` (as-built) / `always` / `never` |
| `use_create_lots` / `use_existing_lots` | bool | Lot entry semantics per type (receipts: create; deliveries: existing) |
| `return_picking_type_id` | m2o | Return target type |
| `active`, `color`, `barcode` | mixed | Visibility & convenience |

**T8. `stock_route` — Logistics route**

| Field | Type | Role / note |
|---|---|---|
| `name` | char | e.g. *Receive in 1 step*, *Deliver in 1 step*, *Replenish on Order (MTO)* |
| `rule_ids` | o2m → rule | The ordered steps |
| `warehouse_ids` | m2m | Warehouses the route serves |
| `product_selectable`, `product_categ_selectable`, `warehouse_selectable` | bool | Where the route can be attached |

**T9. `stock_rule` — Route step** *(demo: 5 rules)*

| Field | Type | Role / note |
|---|---|---|
| `name`, `action` | char, selection | e.g. `pull` (procure into stock) |
| `location_src_id` / `location_dest_id` | m2o | e.g. Vendors → Stock |
| `picking_type_id` | m2o | Operation type created for the leg |
| `route_id`, `sequence` | m2o, int | Route membership & order |
| `procure_method` | selection | `make_to_stock` / `make_to_order` |
| `auto` | selection | `transparent` / `manual` trigger semantics |
| `delay`, `warehouse_id` | int, m2o | Lead time & ownership |

**T10. `stock_warehouse_orderpoint` — Reordering rule** *(demo: 4 records)*

| Field | Type | Role / note |
|---|---|---|
| `name` | char | Sequence (`OP/00001…`) |
| `product_id`, `location_id`, `warehouse_id` | m2o | Scope of the rule |
| `product_min_qty` / `product_max_qty` | float | Trigger threshold / top-up target |
| `trigger` | selection | `auto` (scheduler) / `manual` (operator order) |
| `route_id` | m2o | Optional preferred route |
| `qty_forecast`, `qty_on_hand` | float (computed) | Evaluation inputs |
| `qty_to_order_computed` / `qty_to_order_manual` | float | Suggested quantities (v20: replaces legacy multiple field) |
| `daily_demand`, `min_max_based_on`, `min_max_based_on_factor` | float / selection / int | Demand-based threshold suggestion |
| `snoozed_until`, `active` | date, bool | Suppression and archiving |

**T11. `stock_lot` — Lot / serial number** *(demo: 4 records)*

| Field | Type | Role / note |
|---|---|---|
| `name` | char | Identifier (unique per product) |
| `product_id` | m2o | Tracked product |
| `product_qty` | float (computed) | On-hand across locations |
| `location_id` | m2o | Primary location hint |
| `ref`, `note`, chatter fields | mixed | Optional metadata & log |

**T12. Master data: `product_template` / `product_product` / `product_category` / `uom_uom` / `res_partner`**

| Entity | Key fields | Role |
|---|---|---|
| product template | `name`, `type` (goods/service/combo), `is_storable`, `tracking` (none/by lots/by serial), `uom_id`, `categ_id`, `purchase_ok`/`sale_ok` | Product definition; 35 templates |
| product variant | `product_tmpl_id`, attribute values, `default_code` | Sellable/storable variant; 45 records |
| product category | `name`, `complete_name`, parent | Reporting/grouping (7 categories) |
| UoM | `name` | Units catalogue (14 units) |
| partner | `name`, `is_company`, addresses, contacts | Vendors/customers (60 records) |

#### 3.3.3 State enumerations (as-built)

| Enum | Values | Used on |
|---|---|---|
| Transfer status | Draft · Waiting Another Operation · Waiting · Ready · Done · Cancelled | `stock.picking.state` |
| Move status | as transfer + **Partially Available** | `stock.move.state`, `stock.move.line.state` |
| Operation code | Receipt · Delivery · Internal Transfer | `stock.picking.type.code` |
| Location usage | Vendor · Virtual(view) · Internal · Customer · Inventory Loss · Production · Transit | `stock.location.usage` |
| Tracking mode | None · By Lots · By Unique Serial Number | `product.template.tracking` |
| Order-point trigger | Auto · Manual | `stock.warehouse.orderpoint.trigger` |
| Backorder policy | Ask · Always · Never | `stock.picking.type.create_backorder` |
| Reservation method | At Confirmation · Manually · Before Scheduled Date | `stock.picking.type.reservation_method` |

Transfer state flow (one-step configuration; `[STD]`):

```mermaid
stateDiagram-v2
    [*] --> Draft : create
    Draft --> Ready : confirm (auto-reserve OK)
    Draft --> Waiting : confirm (no stock, delivery)
    Draft --> Ready : check availability later
    Ready --> Done : validate full quantity
    Ready --> Done : validate partial → backorder asked (FR-RCP-09 / FR-DLV-10)
    Draft --> Cancelled : cancel
    Ready --> Cancelled : cancel
    Done --> [*]
    Cancelled --> [*]
```

Note: *Waiting Another Operation* applies to chained multi-step moves (not used in the 1-step as-built configuration).

#### 3.3.4 Numbering sequences (as-built)

| Sequence | Prefix | Used by |
|---|---|---|
| Receipts | `WH/IN/` | Inbound transfers |
| Deliveries | `WH/OUT/` | Outbound transfers |
| Internal, Pick, Pack, QC, Store, Cross-dock | `WH/INT/`, `WH/PICK/`, `WH/PACK/`, `WH/QC/`, `WH/STOR/`, `WH/XD/` | Archived multi-step flows (dormant) |
| Reordering rules | `OP/` | Order points |
| Batches | `BATCH/…` | Batch transfers |

#### 3.3.5 Schema notes (v20 differences observed during recovery)

- The UI term is **Transfer**; internally documents remain `stock.picking`.
- **Scrap is not a separate document model in v20**: it is a flag (`is_scrap`) on stock moves; a scrap-reason tag model exists.
- Order points no longer carry the legacy `qty_multiple` field; v20 exposes computed/manual to-order quantities and demand-based threshold suggestions (FR-RPL-08).
- The partner model carries **no vendor/customer rank fields** in v20 (API rejects `supplier_rank`); role is inferred from usage (Appendix B).
- A new lightweight `stock.reference` model links moves/pickings to named references (menu: Procurement ▸ References; out of scope).
- Move-line-level `picked` flags drive partial processing records in the UI.
### 3.4 Non-functional requirements

| ID | EARS mode | Requirement | Tag |
|---|---|---|---|
| NFR-SEC-01 | Ubiquitous | The system shall govern access to inventory operations and configuration through role groups (operator / manager / administrator). | `[AS-BUILT]` |
| NFR-SEC-02 | Where multiple companies are enabled | The system shall segregate data visibility by company. | `[STD]` |
| NFR-USE-01 | Ubiquitous | The system shall present its interface in the user's language — Chinese as configured, English available. | `[AS-BUILT]` |
| NFR-USE-02 | Ubiquitous | The system shall drive workflow actions from document status, offering only valid actions rather than free-form status editing. | `[STD]` |
| NFR-AUD-01 | Ubiquitous | The system shall record creation/modification timestamps and users for documents and movements, and keep a message log on operational documents. | `[AS-BUILT]` |
| NFR-AUD-02 | When a transfer is completed | The system shall allow locking the document against further edits. | `[STD]` |
| NFR-REL-01 | Ubiquitous | The system shall apply reservation and validation transactionally: quantities either fully apply or the operation is rejected without partial ledger effects. | `[STD]` |
| NFR-REL-02 | When a partial operation is validated | The system shall preserve the unprocessed remainder (backorder) rather than silently dropping it. | `[STD]` |
| NFR-DATA-01 | Ubiquitous | The system shall respect the unit of measure's precision when storing quantities, and shall never over-reserve beyond availability. | `[STD]` |
| NFR-DATA-02 | Ubiquitous | The system shall keep the stock ledger balanced: every quantity change carries its virtual-location counterpart (FR-STK-05). | `[AS-BUILT]` |
| NFR-LOC-01 | Ubiquitous | The system shall store datetimes in UTC and display them in the user's timezone; number/date formats follow the active language (owner-decided 2026-10-12: deployment timezone/locale to be adjusted from current defaults — Appendix B.1, OU-13). | `[AS-BUILT]` |
| NFR-MAINT-01 | Ubiquitous | The behaviors specified shall be attainable through configuration of the platform without custom code (as-built: no customizations present). | `[AS-BUILT]` |
| NFR-PERF-01 | Ubiquitous | The system shall meet the response-time targets in §3.4.1 (owner-finalized 2026-10-12, relaxed tier). | `[DECIDED]` |

#### 3.4.1 Performance targets (NFR-PERF-01 — owner-finalized 2026-10-12, relaxed tier)

| Scenario | Target (upper bound) | Data-scale condition | Measurement |
|---|---|---|---|
| List / kanban views open | ≤ 3 s | ≤ 5,000 transfers; ≤ 20,000 stock rows | Browser timing |
| Transfer form opens | ≤ 3 s | ≤ 100 lines per transfer | Browser timing |
| Add / edit a line and save | ≤ 2 s | single line | Browser timing |
| Confirm / Reserve | ≤ 5 s | ≤ 100 lines | Browser timing |
| Validate (full, or partial → backorder) | ≤ 5 s | ≤ 100 lines | Browser timing |
| Apply physical-inventory counts | ≤ 10 s | ≤ 1,000 rows | Browser timing |
| Replenishment scheduler — full run | ≤ 120 s | ≤ 1,000 active rules | Manual run; record start/end timestamps |
| Concurrency | Targets above hold with ≤ 5 concurrent operators; beyond 5 not committed | — | Concurrent sessions |

Notes. (1) Tier: owner-selected **relaxed** tier — one notch above the initial draft, consistent with common interaction guidelines (≈1 s feels instant; ≈2–3 s feels responsive; ≈10 s attention limit). (2) Baseline measured 2026-10-12 at demo scale: read-path operations ≈ 90–115 ms through an adjacent host — ample headroom; the targets govern behavior as data grows. (3) Acceptance: re-run the same measurement method at the stated data-scale condition; first-page loads may add a one-time ≤ 3 s asset load.

### 3.5 Traceability & coverage

#### 3.5.1 State × event coverage matrix (transfers)

Coverage follows the EARS completeness check: every valid state × event combination maps to at least one requirement; "-" means the combination is not possible or not applicable in the as-built configuration.

| State \ Event | Create | Confirm | Reserve / Check Avail. | Record qty | Validate (full) | Validate (partial) | Cancel | Print |
|---|---|---|---|---|---|---|---|---|
| **Draft** | FR-RCP-02 / FR-DLV-02 | FR-RCP-06 / FR-DLV-05 | - | FR-RCP-03 / FR-DLV-03 (line edits) | - (confirm first) | - | FR-RCP-10 / FR-DLV-13 | FR-RCP-13 / FR-DLV-14 |
| **Waiting** (no stock) | - | - | FR-DLV-07 | - | - | - | FR-RCP-10 / FR-DLV-13 | as above |
| **Ready** | - | - | FR-DLV-07 (re-check) | FR-RCP-07 | FR-RCP-08 / FR-DLV-09 | FR-RCP-09 / FR-DLV-10 | FR-RCP-10 / FR-DLV-13 | as above |
| **Partially Available** (move level, FR-DLV-06) | - | - | FR-DLV-07 | FR-RCP-07 | FR-RCP-08 / FR-DLV-09 | FR-RCP-09 / FR-DLV-10 | FR-RCP-10 / FR-DLV-13 | as above |
| **Done** | - | - | - | - | - (terminal) | - | **refused** (If-clause of FR-RCP-10 / FR-DLV-13); lock per NFR-AUD-02 | FR-RCP-13 / FR-DLV-14 |
| **Cancelled** | - | - | - | - | - | - | - (terminal) | - |

Additional event coverage outside the matrix: scheduler-generated creation → FR-RCP-11 / FR-RPL-04; replenishment ordering → FR-RPL-03; lot capture / selection cross-cuts at "Record qty" and "Validate" (FR-RCP-12, FR-DLV-11); insufficient-quantity warning guards "Validate" (FR-DLV-12).

#### 3.5.2 Feature → source traceability summary

| Feature | Primary tables | Primary menus (as-built) | Anchor evidence |
|---|---|---|---|
| F1 Receipts | `stock_picking`, `stock_move`, `stock_move_line` | Transfers ▸ Receipts; Replenishment | `WH/IN/00001…00008`; `WH/IN/00008` origin OP/* |
| F2 Stock & locations | `stock_quant`, `stock_location`, `product_*` | Products; Configuration ▸ Locations; Overview | 22 stock rows; location tree incl. dormant sub-locations |
| F3 Adjustments | `stock_quant`, `stock_move` | Adjustments ▸ Physical Inventory | 20 opening-balance moves; per-lot adjustment rows |
| F4 Deliveries | `stock_picking`, `stock_move`, `stock_move_line` | Transfers ▸ Deliveries | `WH/OUT/00001…00021`; reserved rows |
| F5 Lot tracking | `stock_lot`, `stock_quant`, `stock_move_line` | Products ▸ Lots / Serial Numbers | 4 lots; per-lot reservations |
| F6 Replenishment | `stock_warehouse_orderpoint`, `stock_move` | Procurement ▸ Replenishment; run scheduler | 4 rules; scheduler run 2026-10-12 |
| F7 Master data & config | `product_*`, `res_partner`, `stock_warehouse`, `stock_picking_type`, `stock_route`, `stock_rule`, `ir_sequence` | Configuration; Settings | 35 products; 16 operation types; 5 rules; sequences |

#### 3.5.3 Requirement counts

70 functional requirements (F1: 13 · F2: 9 · F3: 6 · F4: 14 · F5: 8 · F6: 10 · F7: 10) and 13 non-functional requirements. Provenance mentions across the requirement headers: `[AS-BUILT]` ×56, `[STD]` ×13, `[DECIDED]` ×3; open `[VERIFY]` flags: none (all closed — Appendix B).

---

## Appendix A — Evidence & verification guide

### A.1 How the evidence was captured

All inspection was **read-only** through the JSON-RPC API of the running instance (login as an administrator on 2026-10-12). No records were created, changed, or deleted during this study. Raw dumps are stored beside this document in `evidence/`.

### A.2 Demo dataset inventory (baseline population)

| Item | Count | Notes |
|---|---|---|
| Products (templates / variants) | 35 / 45 | Wholesale office furniture; 2 lot-tracked |
| Partners | 60 | Vendor/customer companies |
| Transfers | 29 | 8 receipts (`WH/IN/*`), 21 deliveries (`WH/OUT/*`); states: draft 4, waiting-for-availability 10, ready 15; none done |
| Posted detail moves | 20 done | Opening balances from *Inventory adjustment*, 2026-10-12 |
| Stock rows (internal) | 20 | 18 at `WH/Stock`, 2 lot-split at `Shelf 2` (90 units at Shelf 2) |
| Lots / serials | 4 | `0000000000029`, `CM-BOX-00001/2`, `LOT-000001` |
| Order points | 4 | 3 auto + 1 manual; created with demo; evaluated by first scheduler run |
| Batch transfers | 2 | Each contains 2 deliveries (feature group off; dormant) |
| Scheduled jobs | 24 | Including daily `Procurement: run scheduler` (last run 2026-10-12 12:34) |
| Database created | 2026-10-12 12:26 UTC | Apps + demo data loaded 12:33; first scheduler run 12:34 |

### A.3 Menu → model quick map

| Menu | Model |
|---|---|
| Operations ▸ Transfers ▸ Receipts / Deliveries / Internal | `stock.picking` (server-filtered) |
| Operations ▸ Adjustments ▸ Physical Inventory | `stock.quant` (counting mode) |
| Operations ▸ Adjustments ▸ Scrap | `stock.move` (`is_scrap`) |
| Operations ▸ Procurement ▸ Replenishment | `stock.warehouse.orderpoint` |
| Products ▸ Products / Lots / Packages | `product.template` / `stock.lot` / `stock.package` |
| Reporting ▸ Stock / Moves History / Moves Analysis | `product.product` / `stock.move.line` / `stock.move` |
| Configuration ▸ Warehouses / Operation Types / Locations / Routes / Rules | `stock.warehouse` / `stock.picking.type` / `stock.location` / `stock.route` / `stock.rule` |

### A.4 Verification recipes

Log in and query (replace `PWD` with the database password):

```bash
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"call","params":{"service":"common","method":"login",
       "args":["aisep","<login>","<password>"]}}' http://<host>:8069/jsonrpc
```

Example checks (using `uid` from login):

- **FR-RCP-11** — receipts created by replenishment:
  `stock.picking.search_read(domain=[("origin","like","OP/")], fields=["name","origin"])` → `WH/IN/00008`.
- **FR-DLV-08** — reservation exclusivity: read `stock.quant` where `product_id = [E-COM07] Large Cabinet` → `quantity 500`, `reserved_quantity 230`.
- **FR-LOT-04** — lot reservation: read the quant of lot `0000000000029` → `reserved_quantity 15`.
- **FR-RPL-04** — scheduler evidence: read `ir.cron` where name ilike `schedul` → last-run timestamp matching receipts creation.

### A.5 Evidence file index (`evidence/`)

`installed_modules.json`, `menus_all.json`, `stock_menu_tree.json`, `stock_actions.json`, `picking_types.json`, `internal_locations.json`, `product_templates.json`, `pickings.json`, `moves_sample.json`, `quants.json`, `routes.json`, `rules.json`, `orderpoints_full.json`, `stock_models.json`, `fields_summary.json`, `fields_stock_*.json` (per-table stored fields).

---

## Appendix B — Decisions & residuals

### B.1 Owner decisions (2026-10-12 — all items closed)

| # | Item | Resolution |
|---|---|---|
| OU-01 | Insufficient-quantity warning (FR-DLV-12) | **Verified programmatically**: dedicated warning wizard exists (product / location / available quantity / unit); FR updated |
| OU-02 | Partner roles (FR-CFG-03) | **Verified**: no role fields in this configuration; roles are contextual (vendor ↔ inbound usage, customer ↔ outbound usage) |
| OU-03 | Demand-based min/max (FR-RPL-08) | Fields verified (`min_max_based_on = one_month`, factor 100, `daily_demand`); UI surface: residual R-2 |
| OU-04 | Replenishment snooze (FR-RPL-09) | **Verified**: *Snooze* button (manual rules only) → wizard `stock.orderpoint.snooze`; default *Not Snoozed* filter; FR updated |
| OU-05 | Counting schedule (FR-ADJ-05) | **Verified**: *Request a Count* → wizard `stock.request.count` (date, assignee, quants); location cadence fields (*Inventory Frequency / Last Inventory / Next Expected*); FR updated |
| OU-06 | Backorder dialog (FR-RCP-09 / FR-DLV-10) | **Verified**: wizard `stock.backorder.confirmation` with per-line *To Backorder* checkboxes; wording: residual R-1 |
| OU-07 | Printing receipts/deliveries | **Owner: in scope for phase 1** — FR-RCP-13 / FR-DLV-14 upgraded to Essential |
| OU-08 | Performance targets | **Finalized (relaxed tier, 2026-10-12)** — targets and measurement method in §3.4.1 |
| OU-09 | Effect of enabling multi-location | **Owner note**: equivalent to parallel warehouses with the same functions (iteration 2) |
| OU-10 | References model | **Owner: iteration 2** |
| OU-11 | Returns | **Owner: iteration 2** (Return actions verified on transfers) |
| OU-12 | Second company (Chicago) | **Owner note**: a duplicated company shell; concrete role decided in the multi-company iteration |
| OU-13 | Timezone / localization | **Owner: settings to be adjusted** from current defaults (interface Chinese, timezone Europe/Brussels) — noted on NFR-LOC-01 |
| OU-14 | Barcode flows | **Owner: configure in iteration 2** |
| OU-15 | Lot expiration / alert dates | **Owner: required in phase 1** — FR-LOT-08 upgraded to in-scope |

### B.2 Residual items (minor, optional)

| R | Item | Nature |
|---|---|---|
| R-1 | Exact dialog wording (backorder; insufficient-stock) | Cosmetic; dialog structure verified |
| R-2 | Demand-based recompute visualization (FR-RPL-08) | Optional visual confirmation when reviewing replenishment |

## Appendix C — References & methodology

**Official (source behavior):**
- Odoo 20 Inventory documentation (links in §1.4); one-step receipts/deliveries, reservation methods, reordering rules, physical inventory, locations, lots/serials.

**Community skills consulted (requirement decomposition & SRS structuring):**
- [write-ears-prd-skill](https://github.com/82030615/write-ears-prd-skill) — **provided by the project owner**; this SRS adopts its EARS sentence patterns (When/While/If/Where + bold keywords), the *If-for-abnormal-only* rule, and the state × event coverage matrix (its Step 6).
- [chwezi-sdlc-documentation](https://github.com/peterbamuhigire/chwezi-sdlc-documentation) — 159-skill SDLC family; source of the IEEE 830 SRS layout, the atomic FR shape with Given/When/Then acceptance stubs, importance ranking, and the `[AS-BUILT]` / `[VERIFY]` provenance-tag practice for as-built recovery.
- [kiwi4814/software-dev-ai-workflow](https://github.com/kiwi4814/software-dev-ai-workflow) — Chinese AI-driven SDLC skills; Gherkin-style acceptance orientation and quality-gate framing.
- [joeseesun/qiaomu-ai-prd](https://github.com/joeseesun/qiaomu-ai-prd) — Chinese PRD skill; "at-a-glance" opening card, hard-constraints vs defaults separation, explicit known-unknowns section.
- [GitHub Spec Kit](https://github.com/github/spec-kit) — spec-driven development reference (spec → plan → tasks).
- [farfarfun/funagent](https://github.com/farfarfun/funagent), [specifications-engineer](https://skills.rest/skill/specifications-engineer), [requirements-analyst](https://claude-plugins.dev/skills/@nahisaho/musubi/requirements-analyst) — further prompt/skill collections reviewed.

**Standards orientation:** SRS section layout follows IEEE Std 830-1998 conventions (Introduction / Overall Description / Specific Requirements / appendices); requirement phrasing follows EARS (Easy Approach to Requirements Syntax). ISO/IEC/IEEE 29148 alignment for quality characteristics is a candidate refinement for the AISEP methodology workstream.

---

## Appendix D — Review checklist (owner walkthrough)

- [x] Scope confirmed for the first validation case (§2.7 — owner decisions 2026-10-12)
- [x] `[VERIFY]` items resolved (Appendix B.1; programmatic verification pass 2)
- [ ] Optional spot-checks: dialog wording (R-1) and demand-based recompute surface (R-2)
- [x] Performance targets finalized (§3.4.1 — relaxed tier, owner 2026-10-12)
- [x] Iteration-2 extensions confirmed: internal / batch transfers, returns, References, barcode flows
- [ ] Decide Chinese full translation or bilingual item-level version for the team
- [x] **v1.0 baseline frozen 2026-10-12**

---

*End of document — baseline v1.0 (frozen 2026-10-12).*
