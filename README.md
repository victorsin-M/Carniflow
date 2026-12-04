# CarniFlow

**Order and price management for traditional butcher shops: real-time, multi-tenant and built with Kiro.**

**Live demo:** https://carniflow-seven.vercel.app

---

## The problem

Traditional butcher shops still run on paper notebooks, phone calls and memory. On a busy day this causes recurring problems:

- Orders taken by phone or at the counter get lost, duplicated or misread.
- Staff members cannot see what a colleague has already prepared, so work is repeated or forgotten.
- Delivery and pickup orders are mixed, and nobody knows which zone to dispatch first.
- Prices change often and live in someone's head or on a whiteboard, with no record of who changed what and when.
- Owners have no safe way to let employees consult prices without also letting them change them.

## Our solution

CarniFlow is a web application for the daily operation of a butcher shop. Employees register and track orders from any browser and see each other's changes in real time. Administrators maintain a product catalog with prices in Mexican pesos, and every price change is recorded in a history that client roles cannot edit or delete.

Each business works in its own isolated space: one database serves many butcher shops, and PostgreSQL Row Level Security keeps their data apart. The user interface is in Spanish, for its target users in Mexico.

## Live demo

- **Application:** https://carniflow-seven.vercel.app
- **Demo business:** an independent business with fictional data, separate from any real business. See [Demo environment](#demo-environment).
- **Credentials:** available to the judges through a private evaluation channel. They are not published in this repository.
## Key features

### Order management
- Register orders with customer name, products and quantities, delivery type, payment method, optional amount and notes.
- Delivery orders require an address and a zone; pickup orders do not.
- Each business gets sequential order numbers (folios), generated atomically in the database.
- Edit pending orders and mark them as prepared from the list. The database allows only one status transition: `pending → prepared`.

### Real-time synchronization
- The order list updates when another staff member creates, edits or prepares an order (Supabase Realtime).
- New and changed orders are announced to screen readers.

### Search and filtering
- Orders: search by customer name (accent- and case-insensitive, words in any order) or by exact folio (`7`, `007`, `#7`). Filter by status and by delivery zone, including in-store pickup.
- Catalog: search by product name or internal SKU and filter by category. Administrators can also filter by active or inactive status.

### Connectivity and reconnection handling
- A visible connection indicator combines the Realtime channel status with the browser's online and offline events.
- When the connection returns, the order list resynchronizes automatically with a debounced reload.

### Product catalog and categories
- Products have a sale unit (kilogram, piece or package), a price, an optional category, a description and an optional unique SKU.
- Names are unique among a business's active products, compared after normalizing case, accents and spacing.
- Products are deactivated and reactivated instead of deleted, so their history is preserved. Reactivation is blocked when an active product already uses the same name.
- Each business defines its own categories.

### Price management and immutable price history
- Prices are stored as `NUMERIC(10,2)` in MXN and validated as text before conversion, so they are never rounded silently.
- A price change and its history record are written in one transaction, with a row lock that serializes concurrent changes to the same product.
- Each history record stores the previous price, the new price, the user, the date and an optional reason. Client roles cannot write to the history table directly, and database triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on it, including from the table owner. A database administrator could still disable those triggers with DDL, so the history is protected against changes through the application and the API, not against a privileged database administrator.
- Administrators view each product's history, newest first.

### Administrator and employee roles
- **Administrator:** manages products, categories, prices and the price history, and handles orders.
- **Employee:** handles orders and consults active products and current prices in read-only mode.
- Roles are enforced in PostgreSQL, not only hidden in the interface: catalog write functions reject employees with an explicit error code.

### Multi-tenant data isolation
- Every order, catalog and membership row belongs to a business, and RLS policies limit reads to the user's own business.
- Client roles have no direct `INSERT`, `UPDATE` or `DELETE` privileges. All writes go through `SECURITY DEFINER` functions with an empty `search_path` that read the user from `auth.uid()`. The catalog functions and the order edit and status functions derive the business from the user's membership. `crear_pedido` receives the business identifier from the client, but rejects the call unless the authenticated user has a membership in that business.
- A resource from another business returns the same error as one that does not exist, so its existence is not revealed.

### Responsive interface
- Tailwind CSS layout that adapts to desktop and mobile screens.
- Keyboard navigation, visible focus, labeled controls and live regions for status messages.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS 4 |
| Backend | Supabase: PostgreSQL 17, Auth, PostgREST (RPC) and Realtime |
| Data access | `@supabase/supabase-js` with the public (anon) key only |
| Testing | Vitest, Testing Library, jsdom, fast-check (property-based tests) |
| Quality | ESLint |
| Hosting | Vercel (static SPA) |
## System architecture

```mermaid
flowchart LR
  U["Staff browser<br/>React SPA on Vercel"] -->|"Sign in"| A["Supabase Auth"]
  U -->|"Reads and RPC calls<br/>public key + user JWT"| R["PostgREST"]
  R --> DB[("PostgreSQL<br/>RLS, SECURITY DEFINER functions,<br/>immutable price-history triggers")]
  DB -->|"Order changes"| RT["Supabase Realtime"]
  RT -->|"Live updates"| U
```

- The browser reads data through RLS-filtered queries and writes only through database functions such as `crear_pedido`, `editar_pedido`, `marcar_pedido_preparado`, `crear_producto` and `cambiar_precio_producto`.
- Business rules run in PostgreSQL: authorization, validation, folio generation, name uniqueness, price precision and history immutability. The frontend repeats validations only for immediate feedback.
- The schema is defined by versioned SQL migrations in `supabase/migrations` (`001` to `007`).

## Built with Kiro

CarniFlow was developed with Kiro's Spec-Driven Development workflow. Each of its two modules has a full spec in `.kiro/specs/`:

- `gestion-de-pedidos`: order management, real-time sync, connectivity and accessibility.
- `catalogo-de-productos`: catalog, categories, prices, price history, roles and isolation.

**Requirements.** Each spec starts with user stories and acceptance criteria in EARS notation ("WHEN … THE system SHALL …"). Ambiguous points became explicit decisions before any code was written, for example whether product names are unique only among active products, how prices are validated, and whether the catalog uses Realtime.

**Design.** The design documents define the data model, the RLS policies, every SQL function with its error codes, the frontend components and hooks, and a set of correctness properties. Those properties became property-based tests, for example that price parsing round-trips exactly and that the price history forms an unbroken chain.

**Implementation tasks.** Each design was turned into an ordered task list: database, services and logic, interface, and integration with manual validation. Kiro executed the tasks one at a time, linked each one to the requirements it satisfies and kept its status up to date.

**Iterative development.** The specs evolved with the project. Bugs found in manual testing became new acceptance criteria and were then implemented: a missing visible disconnection notice, offline detection through `navigator.onLine`, browser auto-translation breaking the page, and a layout overflow. Review rounds on the SQL migrations added hardening that is now in the code, such as execute privileges checked through ACLs, `TRUNCATE` blocked on the history table, and history ordered by sequence with `clock_timestamp()`.

**Automated testing and debugging.** Kiro ran the test suite, lint and build after each change and diagnosed failures until they passed. It also produced the SQL verification scripts and the browser test procedures used against the real Supabase project. The diagnostic and behavior-test scripts only read data or run inside a transaction that is rolled back. The administrative procedures (applying the migrations, assigning the first administrator, and creating and cleaning up test data) make persistent changes: each runs in a single transaction, checks the expected state first, aborts on any mismatch, and was run only with the developer's explicit authorization. All scripts use placeholders instead of real identifiers.

The developer reviewed every document, made the product decisions and authorized every action on the real database. Kiro did the specification, implementation, testing and verification work.

## Testing and quality assurance

| Check | Result |
|---|---|
| Automated tests (unit, component and property-based) | 1473/1473 passing across 62 files |
| Lint | 0 errors, 0 warnings |
| Production build | Successful |
| REST and SQL verification against the real database (roles, isolation, rejected direct writes) | 79/79 |
| Concurrency and integrity (concurrent reactivation and concurrent price changes) | 65/65 conforming, including 2 informational checks |
| Essential manual catalog checks and order regression | 19/19 |
| Final test-data cleanup verification | 13/13 |
| Original production smoke test | 6/6 |
| Demo database verification | 12/12 |
| Demo functional verification in production | 12/12 |

The original business's orders were checked with a content hash before and after every database operation, and they remained unchanged.

These results cover only the checks listed above. They are not a security certification, an accessibility conformance claim or exhaustive concurrency testing. See [Current limitations](#current-limitations-and-future-roadmap).
## Local installation

**Requirements:** Node.js 24 LTS (the project was tested with Node.js 24.15.0), npm, and a Supabase project on PostgreSQL 17 or later (migration `006` checks the server version).

```bash
git clone https://github.com/victorsin-M/Carniflow.git
cd Carniflow
npm install
cp .env.example .env.local   # Windows PowerShell: Copy-Item .env.example .env.local
```

Edit `.env.local`:

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
```

Use only the public anon (publishable) key. Every `VITE_` variable is bundled into the browser code, so never put a `service_role` or secret key there; data security depends on RLS in PostgreSQL. `.env.local` is ignored by Git.

**Database:** run the migrations in `supabase/migrations` one at a time and in order (`001` to `007`) in the Supabase SQL Editor, as the project owner. Each migration verifies its prerequisites and rolls back if a check fails. Migration `004` adds `pedidos` to the `supabase_realtime` publication, which Supabase projects include by default.

Some setup is not covered by the migrations and must be done manually:

- **Users:** create staff accounts in Supabase Authentication. The app has a sign-in screen but no sign-up screen.
- **Businesses and memberships:** there is no in-app function to create a business or assign staff. Insert the business into `negocios` and each user's row into `empleados_negocios` with SQL as the project owner. Each user can belong to only one business.
- **First administrator:** new memberships default to the `empleado` role. Use the guarded template `supabase/admin/asignar_primer_administrador.sql` to promote a business's first administrator.
- **Auth URLs:** set the Site URL and Redirect URLs in Supabase Authentication to your deployment URL.

**Scripts:**

```bash
npm run dev       # development server
npm test          # run the test suite once (Vitest)
npm run lint      # ESLint
npm run build     # production build
npm run preview   # preview the production build locally
npm run test:coverage  # tests with a coverage report
```

## Demo environment

The live demo includes an independent business with fictional data, fully separate from any real business.

| Item | Content |
|---|---|
| Categories | 4: Res, Cerdo, Pollo, Embutidos |
| Products | 12 active products, priced per kilogram or per piece in MXN |
| Price history | 15 records: 12 initial prices and 3 price changes |
| Orders | 8 fictional orders, 5 pending and 3 prepared, mixing home delivery and in-store pickup |

| Role | What to try |
|---|---|
| Administrator | Create or edit products, change a price and open its history, manage categories, deactivate and reactivate a product, work with orders |
| Employee | Register, search, filter, edit and prepare orders; consult the catalog in read-only mode |

The demo accounts are shared and can change their own business's data. Business isolation, verified by the checks listed in [Testing and quality assurance](#testing-and-quality-assurance), keeps them from reading or changing other businesses. Credentials are available to the judges through a private evaluation channel.

## Current limitations and future roadmap

### Current limitations
- There is no password recovery in the interface; password resets are handled by an administrator in Supabase.
- The catalog does not use Realtime. It reloads when opened, after the user's own changes and from a refresh button. Orders do sync in real time.
- The interface is available in Spanish only.
- Migration idempotence (running `006` and `007` a second time on an existing schema) has not yet been verified in an isolated environment.
- Concurrency was tested with simultaneous requests from one authenticated session. Two independent sessions were not tested, and transaction overlap inside PostgreSQL was not confirmed directly.
- Accessibility was checked with automated tests and manual checks. Screen readers such as NVDA, and the Safari browser, have not been tested.
- The production bundle is larger than 500 kB and is not yet code-split.

### Roadmap
- Inventory and stock control linked to the catalog.
- Order intake through WhatsApp with AI assistance.
- Payments and cash management.
- Supplier management.
- Password recovery from the interface.
- Real-time updates for the catalog.

## License

CarniFlow is released under the [MIT License](LICENSE).
