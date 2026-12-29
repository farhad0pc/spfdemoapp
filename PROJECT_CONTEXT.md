# Caesar Purchasing Sub-Ledger & Procurement Ecosystem — Project Context
**Version:** v3.0.0 (Enterprise `@supabase/ssr` Auth, 48h Session Ceiling, WebAuthn Passkeys, TOTP Fallback & 3NF Org Hierarchy)  
**Live Production URL:** https://spfdemoapp.vercel.app  
**Last Updated:** 2026-12-02  
**Lead Systems Architect:** Farhad Mokhtari  
**Stack:** Next.js 16 (App Router), React 19, Tailwind CSS v4, Supabase (PostgreSQL 15 + Supabase SSR Auth + Supabase Storage `inventory-media`)  
**Status:** Compilation Clean (Exit Code 0: 0 errors, 0 warnings) — Milestone v3.0.0 Production Ready  

---

## 1. Executive Summary & Operational Scope

The **CAESAR CENTRAL HUB (Internal Operations Portal — Procurement & Inventory Ecosystem)** is an enterprise procurement, predictive intake calculation, warehouse inventory ledger, and fiduciary governance platform designed for Caesar Group / Afik Group construction operations.

### Scope Boundaries & Anti-Collision Mandate
- **Purchasing & Inventory System (This Repository):** Governs construction material requisitions, predictive volume/consumption calculations, supplier quotation containment, purchasing sub-ledgers, warehouse inventory handovers, serialized asset custody, 2D RBAC governance, universal catalog taxonomy (construction + furnishing/equipment), multi-photo SKU media albums, RBAC-gated user profile avatars, hardened multi-barcode staging, full-schema executive CSV export, intent-driven pre-authentication module launcher, and executive capital exposure.
  - Tables: `public.inventory_catalog`, `public.inventory_item_media`, `public.purchase_requisitions`, `public.requisition_approvals`, `public.corporate_users`, `public.user_invitations`, `public.portfolio_projects`, `public.portfolio_buildings`, `public.depot_locations`, `public.depot_stock_balances`, `public.depot_transactions`, `public.asset_register`.
  - Storage Bucket: `inventory-media` (Public CDN bucket, 5 MB limit for SKU media / 2 MB limit for `avatars/{user_id}/{uuid}.webp`, WebP/JPEG/PNG, 1-year `cacheControl: '31536000'`).
  - Identifier Taxonomy: `REQ-[YYYYMM]-[HEX]`, `MOV-[YYYYMM]-[HEX]`, `AST-[YYYY]-[HEX]`.
- **Daily Reporting System (Distinct Platform):** Governs daily construction progress, labor headcount shifts, heavy machinery hours, and quality control punch-lists (`master_logs`, `tasks_log`, etc.). Schema, table names, and ticket IDs are strictly partitioned to prevent context bleeding.

---

## 2. Operational Triad & Workspace Hygiene Protocols

Development is governed by a strict operational protocol across three actors: Farhad (Lead Architect) <-> Gemini (System Architect) <-> Antigravity IDE (Execution Agent).

### Operational Modes
- **MODE A: Terminal-First Workspace Execution (Default for Surgical Work):** Used for 1-3 known files, compiler fixes, and deterministic DDL scripts. Executed via single-quoted Zsh heredocs ending in the mandatory verification gate.
- **MODE B: Antigravity IDE Agent Handoff Protocol (Complex / Multi-File Work):** Used for tasks spanning 4+ files, deep AST refactorings, or exploratory diagnostics. Enclosed strictly within a single, uninterrupted four-backtick block with zero outer chatter.

### Workspace Hygiene Invariants
1. **Zero Markdown on Disk:** Physical markdown (`.md`) files are strictly prohibited on disk with the sole exception of `PROJECT_CONTEXT.md`, `README.md`, and `AGENTS.md`. All diagnostic audits, review walkthroughs, and proposals must be output exclusively as interactive UI Artifact panels in the Antigravity chat or managed in external cloud documentation.
2. **Mandatory Verification Gate:** Every workspace modification must conclude with:
   ```zsh
   find . -maxdepth 2 -type f -name "*.md" ! -iname "project_context.md" ! -iname "readme.md" ! -iname "agents.md" ! -path "*/node_modules/*" -delete && \
   find . ! -path "./.git/*" -name "._*" -delete && \
   npx tsc --noEmit && \
   npm run lint
   ```
   Must achieve Exit Code 0 (0 errors, 0 warnings).

---

## 3. Relational Database Architecture (Supabase PostgreSQL 15)

### A. public.inventory_catalog (Universal Multi-Domain Taxonomy)
Houses authoritative construction material definitions (`DEPOT-PRJ02-CONST`), furnishing/equipment assets (`DEPOT-PRJ02-MAIN`), reference base costs in EUR (benchmarked against 1 EUR = 55.74 TRY currency parity), engineered consumption coefficients, and warehouse metadata:
- `item_id` (UUID, Primary Key)
- `legacy_code` (TEXT, Deterministic SKU code: `MAT-XXXX` / `WH-XXXX` / `DEP-XXXX`)
- `item_name_tr` (TEXT, Authoritative Turkish nomenclature)
- `item_name_en` (TEXT, English nomenclature)
- `specification` (TEXT, Technical standard / physical spec)
- `category` (TEXT, Trade classification)
- `subcategory` (TEXT, Sub-trade classification)
- `unit_of_measure` (TEXT, `m3`, `kg`, `ton`, `adet`, `set`, `m2`, `m`)
- `base_cost_eur` (NUMERIC, Reference unit cost in EUR)
- `consumption_rate` (NUMERIC, Rate per architectural volume)
- `consumption_metric` (TEXT, Unit ratio)
- `record_status` (TEXT, `active` / `archived`)
- `review_status` (TEXT, `approved` / `pending`)
- `barcode_ean` (TEXT, 8-14 digit global standard or internal barcode)
- `is_trackable_asset` (BOOLEAN, Flag for serialized asset registration)
- `packaging_unit_type` (TEXT, `SINGLE_ITEM` or `ATOMIC_SET`)
- `set_piece_count` (INTEGER, Pieces per set)
- `commercial_markup_pct` (NUMERIC, Commercial markup percentage, default 15%)
- `product_domain` (TEXT, `CONSTRUCTION_MATERIALS` or `FURNISHING_AND_EQUIPMENT`)
- `supplier_name` (TEXT, Primary supplier or manufacturer)
- `brand_model` (TEXT, Brand and model designation)
- `manufacturer_article` (TEXT, Manufacturer article / part number)
- `source_currency` (TEXT, Original currency: EUR, USD, TRY, etc.)
- `source_unit_price` (NUMERIC, Original quoted price in source currency)
- `product_url` (TEXT, Supplier / manufacturer reference link)
- `lifecycle_status` (TEXT, Product lifecycle stage)
- `attributes` (JSONB, Structured snake_case dimensional specifications + locked migration provenance keys)
- `primary_image_url` (TEXT, Denormalized primary album photo URL synced by `/api/depot/media` for zero-N+1 table thumbnail rendering)

### B. public.inventory_item_media (SKU Photo Album — Max 5 Photos/SKU)
- `id` (UUID, Primary Key, `gen_random_uuid()`)
- `catalog_item_id` (UUID, Foreign Key -> `inventory_catalog.item_id ON DELETE CASCADE`)
- `storage_path` (TEXT, Unique object key inside Supabase Storage `inventory-media` bucket)
- `public_url` (TEXT, Public CDN URL)
- `is_primary` (BOOLEAN, Primary photo flag)
- `display_order` (INTEGER, Ordering index)
- `source_type` (TEXT, `CAMERA`, `LOCAL`, or `GOOGLE_DRIVE`)
- `file_size_bytes` (INTEGER, Compressed payload size in bytes)
- `uploaded_by` (TEXT, Authenticated actor email)
- `created_at` (TIMESTAMPTZ)

### C. public.depot_locations
- `depot_id` (TEXT, Primary Key, e.g. `DEPOT-PRJ02-MAIN`, `DEPOT-PRJ02-CONST`)
- `project_id` (TEXT, Foreign Key -> `portfolio_projects.project_id`)
- `depot_name` (TEXT, Physical site name)
- `depot_category` (TEXT, `CENTRAL_CONSTRUCTION_DEPOT`, etc.)
- `is_active` (BOOLEAN)

### D. public.depot_stock_balances
- `balance_id` (UUID, Primary Key)
- `depot_id` (TEXT, Foreign Key -> `depot_locations.depot_id`)
- `catalog_item_id` (UUID, Foreign Key -> `inventory_catalog.item_id`)
- `quantity_on_hand` (NUMERIC, Physical stock on hand)
- `quantity_reserved` (NUMERIC, Dispatched stock pending receipt confirmation)
- `min_stock_threshold` (NUMERIC, Safety reorder trigger)
- `last_scanned_at` (TIMESTAMPTZ, Timestamp of latest barcode activity)

### E. public.depot_transactions
- `transaction_id` (UUID, Primary Key)
- `transaction_code` (TEXT, Format: `MOV-[YYYYMM]-[HEX]`)
- `depot_id` (TEXT, Foreign Key -> `depot_locations.depot_id`)
- `catalog_item_id` (UUID, Foreign Key -> `inventory_catalog.item_id`)
- `movement_type` (TEXT, `INBOUND_RECEIPT`, `OUTBOUND_HANDOVER`, `STOCK_ADJUSTMENT`, `AFTERSALES_RETURN`)
- `quantity` (NUMERIC)
- `requisition_id` (TEXT, Optional FK)
- `target_building_id` (TEXT, Optional Block)
- `target_unit_label` (TEXT, Unit/Room designator)
- `irsaliye_number` (TEXT, Dispatch note number)
- `invoice_number` (TEXT, Invoice number)
- `supplier_name` (TEXT)
- `unit_cost_eur` (NUMERIC)
- `final_valued_cost_eur` (NUMERIC)
- `has_missing_docs` (BOOLEAN, GENERATED ALWAYS AS `(irsaliye_number IS NULL OR invoice_number IS NULL)` STORED)
- `delivery_confirmed` (BOOLEAN)
- `confirmed_by_uuid` (UUID)
- `confirmed_at` (TIMESTAMPTZ)
- `created_at` (TIMESTAMPTZ)

### F. public.asset_register
- `asset_id` (UUID, Primary Key)
- `asset_tag` (TEXT, Format: `AST-[YYYY]-[HEX]`)
- `catalog_item_id` (UUID, Foreign Key -> `inventory_catalog.item_id`)
- `barcode_ean` (TEXT)
- `serial_number` (TEXT, Unique manufacturer S/N)
- `current_depot_id` (TEXT)
- `deployed_building_id` (TEXT)
- `deployed_unit_label` (TEXT)
- `custody_status` (TEXT, `IN_DEPOT`, `HANDED_OVER_TO_AFTERSALES`, `INSTALLED_IN_UNIT`, `UNDER_MAINTENANCE`, `RETIRED`)
- `inbound_transaction_id` (UUID)
- `outbound_transaction_id` (UUID)
- `warranty_expiry_date` (DATE)
- `created_at` (TIMESTAMPTZ)

### G. public.corporate_users & public.user_invitations (2D RBAC Governance, Avatars & Hard Auth Gate)
- 2D RBAC architecture: 5 Departments (`SYSTEM`, `EXECUTIVE`, `TECH_OFFICE`, `PURCHASING`, `DEPOT`) across 5 Authority Tiers (0=God, 1=Executive/Director, 2=Manager/Lead, 3=Officer/Specialist, 4=Field/Junior).
- Profile Avatars: `avatar_url` (TEXT) and `avatar_storage_path` (TEXT) on `public.corporate_users`, backed by `inventory-media` Storage under `avatars/{user_id}/{uuid}.webp` and strictly gated to Tiers 0–1 (`SYSTEM_ADMIN`, `EXECUTIVE`) via `/api/users/avatar`.
- 48-Hour Cryptographic Self-Service Invitations with SHA-256 token hashing, token rotation, and strict downward-only delegation limits.
- Hard Route Gate via `proxy.ts` (Next.js 16 native convention) + unified `/api/auth/login` (stealth developer fail-safe + Supabase Auth with signed HTTP-only `caesar_session` cookie) and `/api/auth/logout`.

---

## 4. Component Tree & Directory Structure

```
spfdemoapp/
├── proxy.ts                           # Next.js 16 hard auth gate for / and protected /api/* routes
├── supabase/
│   └── migrations/
│       ├── 20261124_inventory_item_media.sql    # Idempotent DDL for inventory_item_media, primary_image_url & inventory-media bucket
│       └── 20261124_corporate_users_avatar.sql  # Idempotent DDL adding avatar_url & avatar_storage_path to corporate_users
├── app/
│   ├── layout.tsx                     # Global HTML metadata (CAESAR CENTRAL HUB), Oswald font loader, SplashOverlay & GlobalUtilityFab mount
│   ├── page.tsx                       # Live session binding (including avatar_url), ?module= routing, onOpenDepot bridge & post-auth RBAC Access Denied screen
│   ├── login/
│   │   └── page.tsx                   # 2-Step intent-driven login: Step 1 ModuleLauncher -> Step 2 Credentials -> /?module=
│   ├── auth/
│   │   └── accept-invite/
│   │       └── page.tsx               # Self-service onboarding & password creation (<Suspense> wrapped)
│   └── api/
│       ├── auth/
│       │   ├── login/route.ts         # Unified stealth fail-safe + Supabase Auth login & session hydration (returns avatar_url)
│       │   ├── logout/route.ts        # Strict HTTP-only auth cookie termination
│       │   ├── invite/route.ts        # 48h invitation generation, SHA-256 token hashing, delegation validation
│       │   ├── accept-invite/route.ts # Token validation & account activation via Supabase Admin
│       │   ├── resend-invite/route.ts # 48h clock reset & token rotation
│       │   ├── revoke-invite/route.ts # Invitation cancellation
│       │   └── failsafe-login/route.ts# Legacy fail-safe endpoint
│       ├── depot/
│       │   ├── barcode-lookup/route.ts# Read-only public barcode proxy with URL/non-GTIN guard (UPCitemdb -> Open Products Facts)
│       │   ├── catalog/route.ts       # Authenticated POST (new item + balance) & Tier 0-2 gated PATCH
│       │   └── media/route.ts         # Atomic Storage + DB media API (GET, POST 5-photo cap + Drive mirror, PATCH primary, Tier 0-2 DELETE)
│       ├── users/
│       │   ├── route.ts               # User roster queries (with avatar_url) & account management (Suspend/Activate/Change Role)
│       │   └── avatar/route.ts        # Tier 0-1 gated atomic user avatar upload (POST) & removal (DELETE) in inventory-media
│       ├── requisition/route.ts       # Purchase requisition intake API
│       └── approve/route.ts           # Requisition approval state engine
├── components/
│   ├── AttributesEditor.tsx           # Structured snake_case Key-Value matrix, domain quick-chips & locked provenance pills
│   ├── CatalogMaterialPicker.tsx      # Full-title centered domain tabs, category-grouped, Turkish-locale searchable material selector with inline ✕ resets & Depot jump
│   ├── CorporateHeader.tsx            # CONTROL CENTER / KONTROL MERKEZİ header, circular user avatar / initial fallback, red Sign Out button
│   ├── DesktopSidebar.tsx             # CAESAR CENTRAL HUB v2.9.7 hierarchical collapsible module groups & Tier 0-only Database & Dev Tools footer
│   ├── GlobalUtilityFab.tsx           # Persistent route/viewport-aware Language (EN/TR) + Light/Dark glassmorphic FAB
│   ├── ModuleLauncher.tsx             # Pre-auth 6-tile prioritized module launcher (3x2 grid) driven by lib/moduleRegistry.ts
│   ├── SplashOverlay.tsx              # Root client wrapper mounting createCaesarSplash (6.5s Canvas 2D atomic orbit splash) with session/skip/failsafe guards
│   ├── StickyControlsFAB.tsx          # Legacy controls component
│   ├── Toast.tsx                      # Non-intrusive notification toast for module & catalog alerts
│   ├── TechnicalIntakeModule.tsx      # Full-screen 3-tier cascading location (h-10 + inline ✕ resets) & CatalogMaterialPicker predictive volume intake engine
│   ├── RequisitionWorkspace.tsx       # Sub-ledger table with O(1) canonical portfolio lookup, batch controls, drawer
│   ├── ExecutiveTelemetryStrip.tsx    # Board-level fiduciary KPI metrics strip (Executive only)
│   ├── WebcamCaptureModal.tsx         # Cross-device getUserMedia live camera viewfinder + WebP shutter capture
│   ├── ItemMediaUploadModal.tsx       # Responsive desktop modal / mobile bottom sheet (Live Camera / Local / Google Drive + Preview & Confirm)
│   ├── MobileBarcodeScannerModal.tsx  # Top-mounted 128x128 Reference Photo hero + multi-barcode staging tray + single-barcode guardrail
│   ├── ItemDetailsModal.tsx           # Top-left 180x180 album hero + 5-slot strip + lightbox + split RBAC media controls & Tier 0-2 edit mode
│   ├── DepoManagementWorkspace.tsx    # 40x40px lazy-loaded thumbnails, dark-orange Inbound / yellow Outbound hero buttons, light-blue table headers & Export CSV
│   └── UserManagementWorkspace.tsx    # Personnel roster with circular avatars, Tier 0-1 Update User Photo modal, 48h invitation table & dev role preview
├── types/
│   └── requisition.ts                 # Schema interfaces (InventoryCatalogItem, InventoryItemMedia, CorporateUserProfile with avatar_url, 2D RBAC)
├── lib/
│   ├── authSession.ts                 # Server-side HMAC-SHA256 session cookie signing & verification
│   ├── caesarSplashEngine.ts          # Dependency-free TypeScript 6.5s Canvas 2D perspective ribbon/electron splash renderer
│   ├── csvExport.ts                   # Client-side RFC-4180 CSV serializer with UTF-8 BOM, formula-injection guard, dynamic attr_* & Tier 0-2 masking
│   ├── imageCompression.ts            # Client-side Canvas WebP compressor (1024px SKU media / 256px user avatars, JPEG fallback)
│   ├── i18n.ts                        # Centralized symmetric TR/EN dictionary (v2.9.7) with clean UTF-8 Turkish diacritics
│   ├── moduleRegistry.ts              # Centralized single-source-of-truth config for modules, sub-sections, launcher order, sidebar hierarchy & RBAC allowedTiers
│   ├── supabaseClient.ts              # Client-safe Supabase anon instance
│   ├── supabaseAdmin.ts               # Server-isolated service-role Supabase admin instance
│   ├── rbac.ts                        # 2D RBAC delegation matrix, role metadata, config-driven module/view clearance helpers
│   └── emailService.ts                # Transactional email service & invitation email dispatch templates
└── public/
    └── wasm/
        └── zxing_reader.wasm          # Local WebAssembly binary for high-speed offline barcode decoding
```

---

## 5. Current System State & Milestone Verification

Milestone v2.9.4 is completed and verified clean:
- **Caesar Emblem Restoration on Module Launcher (`components/ModuleLauncher.tsx`):** COMPLETED. Replaced the generic `CO` text box with the official Caesar Group emblem image (`https://i.ibb.co/p6CSmYL7/CAESAR-EMBLEM-NO-TEXT.png` with automatic `onError` fallback to `https://res.cloudinary.com/iczztnnz/image/upload/v1793015175/CAESAR_EMBLEM_NO_TEXT.png`), matching the Login card and Desktop Sidebar emblem styling.
- **Sidebar `NEW` Badge Cleanup (`components/DesktopSidebar.tsx`):** COMPLETED. Removed the yellow `NEW` / `YENİ` badge pill next to `Personnel & RBAC` (`Personel & Yetki Matrisi`) while keeping all 4 roadmap `SOON` / `YAKINDA` badges intact.
- **RBAC-Gated User Profile Avatars (`supabase/migrations/20261124_corporate_users_avatar.sql`, `app/api/users/avatar/route.ts`, `components/UserManagementWorkspace.tsx`, `components/CorporateHeader.tsx`, `app/page.tsx`):** COMPLETED. Added `avatar_url` and `avatar_storage_path` to `public.corporate_users`, created atomic `POST`/`DELETE /api/users/avatar` strictly gated to Tiers 0–1 (`SYSTEM_ADMIN`, `EXECUTIVE`), integrated circular `w-9 h-9` avatars with alphabet-initial fallback across `UserManagementWorkspace` and `CorporateHeader`, and added the **Update User Photo (`Fotoğrafı Güncelle`)** modal supporting live camera capture (`WebcamCaptureModal`) and device upload with client-side `256×256px` WebP compression.
- **Workspace Hygiene:** COMPLETED. 0 unauthorized physical markdown files on disk. Compilation clean with 0 errors and 0 warnings.

Milestone v2.9.5 is completed and verified clean:
- **Centralized Config-Driven Module Registry (`lib/moduleRegistry.ts`, `lib/rbac.ts`):** COMPLETED. Created `lib/moduleRegistry.ts` as the single source of truth for modules, nested sub-sections, `launcherOrder`, `sidebarOrder`, and RBAC `allowedTiers`. Removed `Master Catalog Admin` from top-level navigation, aligned `Requisition Workspace` to Tiers `0–3`, `User Management & RBAC` to Tiers `0–2`, and restricted `Database & Dev Tools` strictly to Tier `0` (`SYSTEM_ADMIN`).
- **Prioritized 6-Tile Pre-Auth Module Launcher (`components/ModuleLauncher.tsx`):** COMPLETED. Refactored to a symmetrical 3×2 desktop grid and centered `200×200px` mobile stack driven by `lib/moduleRegistry.ts` with active clickable modules in Row 1 (`Purchasing & Orders`, `Depot & Stock Management`, `User Management & RBAC`), upcoming modules in Row 2 (`Aftersales`, `Caesar Project Portfolio`, `Executive Dossiers & Reports`), and `Database & Dev Tools` permanently excluded.
- **Hierarchical Collapsible Sidebar & Strict RBAC Routing (`components/DesktopSidebar.tsx`, `app/page.tsx`):** COMPLETED. Refactored `DesktopSidebar.tsx` to render expandable parent module groups (`Purchasing & Orders`, `Depot & Stock Management`, `Aftersales`, `Caesar Project Portfolio`), clean `User Management & RBAC` (Tiers `0–2`), and a dedicated bottom utility footer slot for `Database & Dev Tools` visible exclusively to Tier `0` (`SYSTEM_ADMIN`), while preserving strict post-auth `Access Denied` gating in `app/page.tsx` and 100% zero mutation of Depot operational files.
- **Caesar Operations 4.4s Startup Splash Animation (`components/SplashOverlay.tsx`, `app/globals.css`, `app/layout.tsx`):** COMPLETED. Implemented a pure SVG + CSS/Tailwind v4 4.4s startup splash screen mounted at root DOM (`fixed inset-0 z-[999999]`) featuring dual Caesar Gold/Cobalt sweeping ribbons, radial halo + 5 geometric accents, official Caesar Emblem unveil, responsive horizontal desktop / vertical mobile wordmark clip-path reveal, stepped corner brackets, `sessionStorage` once-per-session persistence (`caesar_splash_seen_v295`), `Skip`/`Atla` pill after `1.2s`, `prefers-reduced-motion` support, and a hard `6.0s` failsafe auto-unmount timer.
- **Localization & Version Sync (`lib/i18n.ts`):** COMPLETED. Bumped version to `v2.9.5` across EN and TR with clean UTF-8 Turkish diacritics for all reorganized modules, sub-sections, and splash controls.

Milestone v2.9.6 is completed and verified clean:
- **Canvas 2D Atomic Orbit Splash Engine (`lib/caesarSplashEngine.ts`, `components/SplashOverlay.tsx`, `app/globals.css`, `app/layout.tsx`):** COMPLETED. Ported the dependency-free 6500ms Canvas 2D perspective ribbon/electron splash renderer (`createCaesarSplash`) with quintic smootherstep easing, 3 corner strands curling into tilted 3D orbits (`tilt = [-0.65, 0.65, 1.57]`), 3 electrons with 28-segment `1px` fine trails, crisp unboxed Caesar emblem emergence (`ctx.shadowBlur = 0`, zero glow/container), complete orbit/electron render pass skip after `5.20s`, React 19 Strict Mode `destroy()` teardown, `sessionStorage` guard (`caesar_splash_seen_v296`), `Skip`/`Atla` pill after `1.2s`, and an `8.5s` hard failsafe auto-unmount timer.
- **Global "CAESAR CENTRAL HUB" Rebrand (`app/layout.tsx`, `components/ModuleLauncher.tsx`, `components/DesktopSidebar.tsx`, `app/login/page.tsx`, `lib/i18n.ts`):** COMPLETED. Rebranded all primary brand headers, metadata, sidebar lockup, and login headers from `CAESAR OPERATIONS` to **`CAESAR CENTRAL HUB`** (`font-bold` 700) and **`INTERNAL OPERATIONS PORTAL`** / **`DAHİLİ OPERASYON PORTALI`** (`font-light` 300) with version badge **`v2.9.6`**.
- **Categorized & Searchable Material Catalog Picker (`components/CatalogMaterialPicker.tsx`, `components/TechnicalIntakeModule.tsx`):** COMPLETED. Created `CatalogMaterialPicker.tsx` with domain segmented filtering (`CONSTRUCTION_MATERIALS`, `FURNISHING_AND_EQUIPMENT`, `ALL` — defaulting to `CONSTRUCTION_MATERIALS` in `TechnicalIntakeModule.tsx` with live SKU counts), dynamic `h-10` category dropdown + sticky category headers, Turkish-locale-aware search (`toLocaleLowerCase('tr-TR')`) across SKU/names/brand/spec/barcode, selected material summary bar, and standardized `h-10` cascading location controls while preserving `item_id` PK binding and `Number()` volume/budget calculations.
- **Depot Protection & Workspace Hygiene:** COMPLETED. Zero modifications to any Depot operational files or database schemas, 0 unauthorized `.md` files on disk, and 100% clean `npx tsc --noEmit && npm run lint` verification.

Milestone v2.9.7 is completed and verified clean:
- **Full-Title Center-Aligned Domain Containers & Inline Reset (`✕`) Controls (`components/CatalogMaterialPicker.tsx`, `components/TechnicalIntakeModule.tsx`, `app/page.tsx`):** COMPLETED. Removed `truncate` on the 3 domain selector buttons (`Construction Materials`, `Furnishing & Equipment`, `All Domains` / `İnşaat Malzemeleri`, `Mobilya ve Ekipman`, `Tüm Alanlar`) so all titles and live SKU counts render centered and 100% visible in both EN and TR; added inline `h-10 w-10` `✕` reset buttons on all 3 cascading location dropdowns (`Project Selection *`, `Building Type *` / `Yapı Türü *`, `Building Block Selection *`), Category `<select>`, search input, and Selected Catalog Material summary card; prevented intake header clipping (`min-w-0 break-words leading-tight`); and wired the **`Open Depot & Catalog` / `Depo ve Kataloğu Aç`** quick jump button directly to `DEPOT_WORKSPACE`.
- **Depot Hero Action Button Colors & Light Blue Table Headers (`components/DepoManagementWorkspace.tsx`):** COMPLETED. Applied strictly CSS-only class updates: updated hero `Inbound` (`Giriş`) button to dark orange (`bg-orange-600 hover:bg-orange-700 text-white`), hero `Outbound` (`Çıkış`) button to yellow with high-contrast dark slate text (`bg-yellow-400 hover:bg-yellow-500 text-slate-950`), and all 3 Depot ledger `<thead>` surfaces to light blue (`bg-blue-50/95 dark:bg-blue-950/45 border-b border-blue-200 dark:border-blue-800/60 text-blue-950 dark:text-blue-100`) while keeping the primary scanner button and 100% of Depot operational logic untouched.
- **Localization & Version Sync (`lib/i18n.ts`):** COMPLETED. Bumped version to `v2.9.7` across EN and TR with clean UTF-8 Turkish diacritics.


Milestone v2.9.8 is completed and verified clean:
- **Global Viewport, Safe-Area & iOS Safari Touch Foundation (`app/layout.tsx`, `app/globals.css`, `app/page.tsx`):** COMPLETED. Exported Next.js `Viewport` (`width: 'device-width'`, `initialScale: 1`, `viewportFit: 'cover'`), enforced `overflow-x: hidden; max-width: 100%` on `html, body`, added `.touch-scroll-x` (`-webkit-overflow-scrolling: touch`), added `@media (max-width: 767px) { input, select, textarea { font-size: 16px; } }` to prevent iOS Safari auto-zoom, and wired `isMobileDrawerOpen` state and `min-w-0 overflow-x-hidden` shell in `app/page.tsx`.
- **Mobile Top Header, Fixed Slide-Over Overlay Drawer & Non-Colliding Utility FAB (`components/CorporateHeader.tsx`, `components/DesktopSidebar.tsx`, `components/GlobalUtilityFab.tsx`):** COMPLETED. Refactored `< md` top header to a crisp single-row `h-14 px-3` bar with `44×44px` hamburger button, compact role/tier badge, inline `EN/TR` & `Theme` toggle, circular avatar, and reachable red **Sign Out (`Oturumu Kapat`)** button; converted `< md` sidebar into a `fixed inset-y-0 left-0 z-[70] w-[285px] max-w-[85vw]` slide-over overlay drawer with translucent backdrop (`z-[65]`), top-right `✕` close button, auto-close on navigation/backdrop tap, and bottom profile + full-width red Sign Out footer; anchored `GlobalUtilityFab` bottom-center with safe-area padding on `/login` (`z-40`) and hid it on `< md` inside authenticated `/` routes.
- **Mobile-Safe `/login`, Module Launcher, Responsive Mobile Cards & Safe-Area Modals (`app/login/page.tsx`, `components/ModuleLauncher.tsx`, `components/RequisitionWorkspace.tsx`, `components/DepoManagementWorkspace.tsx`, `components/TechnicalIntakeModule.tsx`, `components/CatalogMaterialPicker.tsx`, `components/UserManagementWorkspace.tsx`, `components/ItemDetailsModal.tsx`, `components/MobileBarcodeScannerModal.tsx`, `components/ItemMediaUploadModal.tsx`, `components/WebcamCaptureModal.tsx`):** COMPLETED. Added safe-area top/bottom padding and wrapping `← Modül Değiştir` header on `/login`; added dedicated `md:hidden` mobile summary card lists for Requisitions, Live Stock Balances, Personnel Roster, and Invitations alongside `hidden md:block` `.touch-scroll-x` desktop tables; converted the Depot filter popover into a viewport-clamped mobile bottom sheet on `< sm`; and standardized all modals to `max-h-[90dvh]` bottom-sheet / clamped containers with `min-h-[44px]` touch targets and `pb-[max(...,env(safe-area-inset-bottom))]` while preserving 100% of existing business logic, dark-orange Inbound / yellow Outbound buttons, and light-blue table headers.
- **Localization & Version Sync (`lib/i18n.ts`):** COMPLETED. Bumped version to `v2.9.8` across EN and TR with clean UTF-8 Turkish diacritics.


---

## Milestone v2.9.9 — Enterprise User Governance, Root Security Vault, Team Hierarchy & Personal Profile Window
- **Immutable Protected Root (`farhadmokhtari22@gmail.com`)**: Locked permanently at Tier 0 (`SYSTEM_ADMIN`) via database trigger (`trg_protect_root_developer`) and application-layer guardrails (`isProtectedRootUser`, `canViewProtectedRoot`). Hidden from Tiers 1–4 rosters and safeguarded from suspension or demotion.

---

## Milestone v3.0.0 — Security Hardening, `@supabase/ssr` Auth, WebAuthn Passkeys & TOTP MFA
- **Stage 1 (3NF Org Hierarchy & RLS)**: Applied `supabase/migrations/20261201_security_rbac_3nf_hardening.sql` (`auth_user_id`, `supervisor_id`, `mfa_enforced`, `departments`, `teams`, `user_team_memberships`, `department_module_access`, `user_passkeys` with domain-scoped `rp_id`, `auth_audit_logs`, and `SECURITY DEFINER` RLS helpers).
- **Stage 2 (`@supabase/ssr` & 48h Session Ceiling)**: Replaced custom HMAC session cookies and runtime failsafe/dev-verify bypasses with `@supabase/ssr` server/browser clients, strict `48h` session lifetime enforcement in `proxy.ts` and `lib/authSession.ts`, isolated `/auth/accept-invite` onboarding, `LOGOUT` audit ordering, single Tier 0 enforcement, and Tier 0–1 admin override endpoints (`admin-activate`, `admin-reset-password`).
- **Stage 3 (WebAuthn Passkeys, TOTP Fallback & Mandatory Tier 0–1 MFA Gate)**: Implemented domain-scoped `@simplewebauthn/server` / `@simplewebauthn/browser` passkey registration/login (`register-options`, `register-verify`, `login-options`, `login-verify`, `DELETE /api/auth/passkey/[id]`), Supabase TOTP 2FA fallback (`POST /api/auth/mfa/verify-totp`), Tier 0 MFA reset (`POST /api/auth/admin-reset-mfa`), blocking `MandatoryMfaGateModal` for Tiers 0–1, and Organization & Supervisor hierarchy visibility in `My Profile`.
- **Developer Security Vault (`/api/auth/dev-verify` & `DevVaultModal.tsx`)**: Step-up PIN verification using `crypto.scryptSync` and `crypto.timingSafeEqual` against `DEV_SECURITY_PIN_HASH`, issuing a 15-minute `HttpOnly` `caesar_dev_elevated` cookie with 5-attempt rate limiting and `user_audit_logs` telemetry.
- **Option 1 Status & Suspension Matrix**:
  - Account Access (`account_status`: `'ACTIVE' | 'SUSPENDED'`) is restricted strictly to Tier 0 (`SYSTEM_ADMIN`) and Tier 1 (`EXECUTIVE`).
  - Operational Duty Status (`operational_status`: `'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED'`) allows Tier 2 Team Leaders / Division Managers to toggle `'ACTIVE'` / `'ON_LEAVE'` for Tier 3–4 members within their own team/department.
- **Asana/ClickUp-Style Team Hierarchy & Governance Drawer (`UserManagementWorkspace.tsx` & `UserDetailDrawer.tsx`)**: Added Team Hierarchy view grouping personnel by `public.teams`, team filter controls, operational status badges, and a slide-over governance drawer.
- **Self-Service Personal Profile Window (`UserProfileModal.tsx` & `/api/users/me`)**: Accessible to all tiers (`0–4`) from `CorporateHeader.tsx` and `DesktopSidebar.tsx` to view corporate clearance and update own `full_name`, `phone_number`, and `avatar_url` without privilege escalation.

---

### Milestone v3.0.0 — Complete Security, Passkey MFA & Pre-Board Addendum (`2026-12-02`)

- **Stage 1 (`supabase/migrations/20261201_security_rbac_3nf_hardening.sql`)**:
  - Provisioned `public.user_passkeys` (`rp_id` domain-scoped WebAuthn credentials), `public.auth_audit_logs`, `public.departments`, `public.teams`, `public.user_team_memberships`, and `public.department_module_access`.
  - Extended `public.corporate_users` with `auth_user_id`, `account_status`, `mfa_enforced`, `supervisor_id`, and `last_login_at`, enforcing single-root `Tier 0 SYSTEM_ADMIN` governance (`trg_protect_root_developer`).
- **Stage 2 (`@supabase/ssr`, 48h Session Ceiling & Governance Hardening)**:
  - Migrated session authority from custom cookies to genuine `@supabase/ssr` sessions bounded by a hard 48-hour ceiling (`caesar_session_started_at`, `172800s`, `HttpOnly`, `SameSite=Lax`, `Secure` in production) across `proxy.ts` and `lib/authSession.ts`.
  - Retired legacy failsafe/vault surfaces (`dev-verify`, `failsafe-login`, `DevVaultModal`, `DEV_SECURITY_PIN_HASH`) and purged legacy orphaned `auth_user_id IS NULL` rows.
  - Added Tier 0–1 Admin Override endpoints (`POST /api/auth/admin-activate` & `POST /api/auth/admin-reset-password`) with automatic `auth.users` identity provisioning (`createUser` + `auth_user_id` backfill) and copyable recovery links inside `UserDetailDrawer.tsx`.
  - Enforced invite session isolation (`signOut({ scope: 'local' })`) on `/auth/accept-invite`, ordered `LOGOUT` audit logging ahead of client `signOut()`, and enabled self-service **Forgot Password** (`type=recovery`) in `app/login/page.tsx`, `app/auth/accept-invite/page.tsx`, and `app/api/auth/accept-invite/route.ts` for `ACTIVE` users.
- **Stage 3 (WebAuthn Passkeys, TOTP Fallback, Mandatory Tier 0–1 MFA Gate & Profile Hierarchy)**:
  - Implemented domain-scoped Touch ID / Face ID Passkeys (`@simplewebauthn/server` & `@simplewebauthn/browser` v14, `WEBAUTHN_RP_ID=spfdemoapp.vercel.app`, `WEBAUTHN_ORIGIN=https://spfdemoapp.vercel.app`, `lib/webauthn.ts`) backed by stateless 5-minute HMAC-SHA256 challenge cookies (`register-options`, `register-verify`, `login-options`, `login-verify`, `DELETE /api/auth/passkey/[id]`).
  - Implemented Supabase TOTP Authenticator App fallback (`aal1` → `aal2` via `POST /api/auth/mfa/verify-totp`), blocking `MandatoryMfaGateModal.tsx` enforcement for Tiers 0–1, Tier 0-only `POST /api/auth/admin-reset-mfa`, and **Organization & Supervisor** (`departments[]`, `teams[]`, `supervisor`) + **Security & Biometric MFA** management in `UserProfileModal.tsx` (`GET`/`PATCH /api/users/me`).
- **4-Pillar Automated Security Audit & Remediation (`supabase/migrations/20261202_rls_and_security_hardening.sql`)**:
  - Dynamically dropped all legacy permissive `TO anon` / `TO public` and recursive `pg_policies` rules across `public.depot_stock_balances`, `public.inventory_catalog`, `public.corporate_users`, and `public.user_invitations`, enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` with non-recursive `TO authenticated` policies (`auth_user_id = auth.uid()` self-row access on `corporate_users`; `authenticated` read access on depot balances/catalog; zero `anon` policies).
  - Added `/api/approve` to `PUBLIC_API_PREFIXES` in `proxy.ts` so HMAC-signed email approval links resolve cleanly through `verifyApprovalToken()`.
  - Added defense-in-depth `getSessionFromRequest()` checks in `POST /api/requisition` (blocking Tier 4 `authorityTier >= 4` with HTTP `403`) and `GET /api/depot/barcode-lookup`, and removed the hardcoded HMAC secret fallback in `lib/tokenService.ts`.
  - Configured strict HTTP security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `Content-Security-Policy` with `frame-ancestors 'none'`) in `next.config.ts`.
- **Pre-Board UI Polish & Single Branded Invitation Pipeline**:
  - Added a circular cobalt-blue **Depot Barcode Scanner Quick-Trigger FAB** (`w-10 h-10 rounded-full bg-blue-600`) stacked directly above the bottom-right utility pill in `components/GlobalUtilityFab.tsx`, wired via custom events to open `MobileBarcodeScannerModal.tsx` directly from `app/page.tsx` (strictly respecting RBAC `depot` access).
  - Hydrated `currentUserFullName` from `GET /api/users/me` into `app/page.tsx` and updated `components/CorporateHeader.tsx` to display `full_name` next to the avatar and Sign Out button (falling back to `userEmail` only when unavailable).
  - Eliminated duplicate unstyled Supabase invite emails by switching `app/api/auth/invite/route.ts` and `app/api/auth/resend-invite/route.ts` from `inviteUserByEmail` to `generateLink({ type: 'invite', email, options: { redirectTo } })`, prioritizing `(process.env.NEXT_PUBLIC_SITE_URL || process.env.WEBAUTHN_ORIGIN || request.nextUrl.origin).replace(/\/+$/, '')`, and upgrading `lib/emailService.ts` to the dark executive **Caesar Central Hub v3.0.0** bilingual template with the hosted Caesar Hub emblem (`https://res.cloudinary.com/iczztnnz/image/upload/v1796022626/caesar_hub_B_no_BG.png`).

---

## 6. Resolved Defect & Security Ledger (`v3.0.0`)

- **`RLS-ANON-LEAK-01` (Unauthenticated Table Exposure via Legacy Policies):** Legacy `TO anon` / `TO public` policies allowed unauthenticated PostgREST reads on inventory and stock tables. Fixed in `20261202_rls_and_security_hardening.sql` by dynamically dropping every policy in `pg_policies` across all four sensitive tables and recreating `FORCE ROW LEVEL SECURITY` + `TO authenticated` policies only.
- **`PG-42P17` (Infinite Recursion in `corporate_users` RLS):** Self-referential subqueries querying `corporate_users` inside its own RLS policy triggered PostgreSQL error `42P17`. Resolved via `SECURITY DEFINER` helpers (`20261201`) and direct non-recursive `auth_user_id = auth.uid()` predicates (`20261202`).
- **`AUTH-ORPHAN-01` (Unlinked `auth_user_id` & Stale Invites):** Legacy `corporate_users` records with `auth_user_id IS NULL` failed password reset and activation flows. Resolved by purging orphaned test rows and adding transparent `auth.users` auto-provisioning + `auth_user_id` persistence in `admin-reset-password` and `admin-activate`.
- **`SEC-PROXY-APPROVE-01` (Edge Gate Blocking Signed Email Approvals):** `proxy.ts` intercepted `/api/approve` GET links with login redirects. Resolved by whitelisting `/api/approve` in `PUBLIC_API_PREFIXES` so `verifyApprovalToken()` validates HMAC-SHA256 signatures independently.
- **`SEC-DEFENSE-DEPTH-01` (Missing Route-Level Auth & Hardcoded Secret Fallback):** `POST /api/requisition`, `GET /api/depot/barcode-lookup`, and `lib/tokenService.ts` relied solely on edge middleware or static fallback strings. Resolved with route-level `getSessionFromRequest()` checks (Tier 4 `403` block) and strict env-backed secret requirements.
- **`MAIL-DUP-ORIGIN-01` (Duplicate Unstyled Emails & `localhost:3000` Fallback):** `inviteUserByEmail` dispatched unstyled Supabase emails alongside branded Nodemailer emails and prior origin helpers prioritized `APP_BASE_URL` / `localhost:3000`. Resolved by migrating to `generateLink({ type: 'invite' })`, unifying origin priority (`NEXT_PUBLIC_SITE_URL || WEBAUTHN_ORIGIN || request.nextUrl.origin`), and dispatching a single branded `v3.0.0` bilingual template.
- **`IDE-SAVE-HANG-01` (Oversized File Mutation & Orphaned Block Artifacts):** Full-file writes across large files risked partial edits or leftover orphaned return lines. Resolved by applying scoped edits paired with an immediate `npx tsc --noEmit && npm run lint` verification gate after every mutation.

---

## 7. Living Ledger Governance Rule (Permanent)

> **MANDATORY LIVING LEDGER RULE:** Every future code change, SQL migration, RLS/security hardening pass, API route modification, environment variable change, RBAC matrix update, or UI behavior change **MUST** be appended to `PROJECT_CONTEXT.md` (updating version metadata, adding new architectural milestones, and recording resolved defect IDs). Maintainers and AI agents are **STRICTLY FORBIDDEN** from deleting, truncating, or overwriting historical records in `PROJECT_CONTEXT.md`.


---

## Milestone v3.0.1 — Depot Trial Readiness: Hero Balance, Category Pie Chart, Faint-Red Alerts Card, Unified Modification Logging & Monitoring & Reports (`2026-12-03`)

- **Stage 1 (`supabase/migrations/20261203_depot_transactions_mod_logging.sql`)**:
  - Extended `public.depot_transactions` with `actor_name TEXT`, `changed_fields JSONB NOT NULL DEFAULT '{}'::jsonb`, `'CATALOG_MODIFICATION'` in `depot_transactions_movement_type_check`, `quantity >= 0` in `depot_transactions_quantity_check`, and `idx_depot_transactions_type_created (movement_type, created_at DESC)`.
  - Rebuilt `has_missing_docs` (`GENERATED ALWAYS ... STORED`) so `'CATALOG_MODIFICATION'` always evaluates to `FALSE` without creating document compliance false positives.
- **Track 1 — Unified Stock Modification Logging (`types/requisition.ts`, `app/api/depot/catalog/route.ts`, `app/api/depot/media/route.ts`)**:
  - Extended `DepotMovementType` with `'CATALOG_MODIFICATION'` and `DepotTransaction` with `actor_name` and `changed_fields`.
  - Updated `POST` & `PATCH` in `app/api/depot/catalog/route.ts` and `POST`, `PATCH`, `DELETE` in `app/api/depot/media/route.ts` to log `'CATALOG_MODIFICATION'` (`MOD-YYYYMM-HEX`) audit entries with `quantity: 0`, `actor_name`, and structured `changed_fields` diffs without ever writing `has_missing_docs`.
  - Updated `components/ItemDetailsModal.tsx` Item History tab to render `'CATALOG_MODIFICATION'` audit entries cleanly with actor and field diff summaries.
- **Track 2 — Hero Balance, Interactive Category Pie Chart, Faint-Red Alerts & Tab Cleanup (`components/DepotCategoryPieChart.tsx`, `components/DepoManagementWorkspace.tsx`)**:
  - Upgraded the `DepoManagementWorkspace.tsx` hero card with a balanced 3-line left stack (`LIVE STOCK & MOVEMENTS` / `CANLI STOK VE HAREKETLER`, `Authorized Access Only` / `Yalnızca Yetkili Erişim`, and `Last Inventory Modification` / `Son Envanter Güncellemesi` computed strictly from `MAX(created_at)` of `'CATALOG_MODIFICATION'` rows).
  - Built zero-dependency interactive SVG donut/pie chart (`components/DepotCategoryPieChart.tsx`) with dynamic category colors, hover tooltips, click-to-filter category interaction, and an `On-Hand Stock` / `Catalog SKUs` toggle (automatically falling back to `Catalog SKUs` whenever total on-hand stock across the filtered scope is `0`).
  - Arranged desktop (`lg:+`) overview with **Pie Chart Left + 2×2 KPI Grid Right** and mobile (`< lg`) with **2×2 KPI Grid Top + Pie Chart Underneath**.
  - Styled the **Doc & Compliance Alerts** card with a faint-red container (`bg-red-50/75 dark:bg-red-950/25`) and glowing red alert dot when active alerts `> 0`.
  - Removed the `Movement & Dispatch Ledger` sub-tab from `Inventory & Stock`, retaining `Live Stock Balances` and `Serialized Asset Register`, and added a `Monitoring & Logs →` (`Hareket ve Kayıtlar →`) shortcut button.
- **Track 3 — `Monitoring & Reports` Sub-Module Activation & CSV Export (`lib/moduleRegistry.ts`, `components/DesktopSidebar.tsx`, `components/DepotMonitoringWorkspace.tsx`, `app/page.tsx`, `lib/csvExport.ts`)**:
  - Promoted `monitoring_reports` (`view: 'DEPOT_MONITORING'`) in `lib/moduleRegistry.ts` to `ACTIVE` for `allowedTiers: [0, 1, 2, 3]` (Tiers 0–2 full financial & document-resolution access; Tier 3 read-only with financial amounts masked).
  - Created `components/DepotMonitoringWorkspace.tsx` with `← Inventory & Stock` (`← Envanter ve Stok`) return pill, telemetry summary strip, unified movement & modification ledger table (with mobile summary cards + touch-scrollable desktop table), Turkish-locale search, unified `Filters` popover (Log Type, Project, Depot, Category, Date Range, Missing Docs Only), and `Export CSV` wired to `lib/csvExport.ts`.
  - Updated `exportDepotTransactionsCsv` in `lib/csvExport.ts` to include `category`, `actor_name`, and formatted `changed_fields` summaries while preserving UTF-8 BOM `\uFEFF`, formula-injection protection, and Tier 0–2 financial masking.
- **Track 4 — Version Sync (`v3.0.1`) & Bilingual Localization (`package.json`, `lib/i18n.ts`)**:
  - Bumped application version to `v3.0.1` across `package.json`, `lib/i18n.ts`, and sidebar/login/devtools badges with clean UTF-8 Turkish diacritics.


---

## Milestone v3.0.2 — Database-Only Session Duration & Device Telemetry + Multi-Device Depot Realtime CDC Sync (`2026-12-03`)

- **Stage 1 (`supabase/migrations/20261203_session_telemetry_and_realtime.sql`)**:
  - Extended `public.auth_audit_logs` with `session_id UUID`, `login_at TIMESTAMPTZ`, `logout_at TIMESTAMPTZ`, `session_duration_seconds INTEGER`, `device_type TEXT`, `browser TEXT`, `os TEXT`, `'SESSION_EXPIRED'` in `auth_audit_logs_event_type_check`, and `idx_auth_audit_logs_session_id (session_id, created_at DESC)`.
  - Added `public.depot_stock_balances`, `public.depot_transactions`, and `public.inventory_catalog` to the `supabase_realtime` publication.
- **Track 1 — Zero-Dependency Device & Browser Parser (`lib/deviceParser.ts`)**:
  - Created `parseUserAgent()` classifying `Desktop`, `Mobile`, `Tablet`, and `Unknown` devices alongside `os`, `browser`, and `device_label` for database-only telemetry.
- **Track 2 — Exact Session Lifecycle & Multi-Device Isolation (`lib/authSession.ts`, `proxy.ts`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/passkey/login-verify`, `/api/auth/mfa/verify-totp`)**:
  - Added `caesar_session_id` (`HttpOnly`, `SameSite=Lax`, `maxAge: 172800`) paired with `caesar_session_started_at` on fresh authentication (`PASSWORD`, `PASSKEY`, `TOTP`).
  - Preserved existing `caesar_session_id` and `caesar_session_started_at` untouched on normal page reloads and JWT refreshes in `proxy.ts`.
  - Recorded `logout_at`, `session_duration_seconds`, `session_id`, `device_type`, `browser`, and `os` on explicit `LOGOUT` (`/api/auth/logout`) and 48-hour expiry (`SESSION_EXPIRED` in `proxy.ts`) before clearing cookies, using `supabase.auth.signOut({ scope: 'local' })` so signing out on one device never revokes active sessions on other devices.
  - Strict UI exclusion maintained: session duration and device/browser telemetry are persisted solely in `public.auth_audit_logs` with zero UI exposure.
- **Track 3 — Multi-Device Realtime CDC Sync (`components/DepoManagementWorkspace.tsx`, `components/DepotMonitoringWorkspace.tsx`)**:
  - Added debounced (`300ms`) Supabase Realtime `postgres_changes` subscriptions across `depot_stock_balances`, `depot_transactions`, and `inventory_catalog` (plus `asset_register` in Depot Workspace) alongside `document.visibilitychange` wake-up refreshes for silent cross-device synchronization without flashing spinners or closing active modals.
- **Track 4 — Version Sync (`v3.0.2`)**:
  - Bumped application version to `v3.0.2` in `package.json` and `lib/i18n.ts` (`sidebar.version` in both `en` and `tr`).


---

### Milestone v3.0.3 — Multi-Camera Switcher & Cross-Device "Use Your Phone Camera" QR Realtime Bridge

#### Implemented Changes
- **Zero-Dependency QR SVG Encoder (`lib/qrSvg.ts`)**:
  - Implemented an ISO/IEC 18004 Byte-mode Level-L QR matrix and SVG generator (`generateQrSvgDataUri` / `renderQrMatrix`) supporting Versions 1–14 (up to 458 bytes) with zero external packages.
- **Signed Cross-Device Pairing Endpoint (`app/api/depot/scan-bridge/route.ts`)**:
  - Added authenticated `POST /api/depot/scan-bridge` (minting 15-minute HMAC-SHA256 pairing tokens, channel IDs, and `?scan_bridge=` pairing URLs) and `GET /api/depot/scan-bridge?token=...` (verifying token signature and expiration for companion phones).
  - Enforces strict session checks via `getSessionFromRequest(request)` and signs with `process.env.APPROVAL_TOKEN_SECRET?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()` with no hardcoded secret fallback.
- **Multi-Camera Switcher & Realtime QR Bridge (`components/MobileBarcodeScannerModal.tsx`)**:
  - Added `navigator.mediaDevices.enumerateDevices()` video-input discovery, `localStorage` persistence (`caesar_preferred_camera_id`), active `MediaStreamTrack` setting synchronization, safe `track.stop()` release before switching sensors or closing streams, stale-device fallback, and a quick-flip camera button when multiple cameras are available.
  - Added Desktop `"Use Phone Camera"` QR pairing panel over Supabase Realtime Broadcast (`scan-bridge:<channelId>`) streaming decoded barcodes directly into the Desktop 5-Symbol Staging Tray.
  - Added Mobile Companion Remote Phone Camera mode (`remoteBridge` prop) with 2.5s duplicate cooldown and instant `"Sent to Desktop"` confirmation, sharing unified launcher parity across both the Hero scanner button (`DepoManagementWorkspace.tsx`) and the cobalt-blue QR FAB (`GlobalUtilityFab.tsx` -> `app/page.tsx`).
- **Deep-Link Auth Preservation & Version Sync (`proxy.ts`, `app/login/page.tsx`, `app/page.tsx`, `lib/i18n.ts`, `package.json`)**:
  - Preserved `?module` and `?scan_bridge` query parameters across unauthenticated `/login` redirects and authenticated redirects in `proxy.ts`, as well as Password, TOTP, and Passkey login flows in `app/login/page.tsx`.
  - Validated incoming `?scan_bridge=` tokens on `app/page.tsx`, stripped `scan_bridge` from the address bar, and launched `MobileBarcodeScannerModal` in Remote Phone Camera mode.
  - Bumped application version to `v3.0.3` (`package.json`, `lib/i18n.ts`) and added symmetric EN/TR labels with UTF-8 Turkish diacritics.


---

### Milestone v3.0.4 — Unified 3-Path Password Recovery & In-App Password Change Architecture

#### Schema & Database Migrations
- **`supabase/migrations/20261203_password_reset_tokens.sql`**:
  - Created `public.password_reset_tokens` storing strictly SHA-256 hashed single-use recovery tokens (`ADMIN_LINK` and `SELF_EMAIL`), `expires_at`, `used_at`, and `revoked_at` timestamps with RLS enabled exclusively for `service_role`.
  - Expanded `public.auth_audit_logs.event_type` check constraint (`auth_audit_logs_event_type_check`) to allow `'ADMIN_RECOVERY_LINK_ISSUED'`, `'PASSWORD_RESET_REQUESTED'`, `'PASSWORD_RESET_COMPLETED'`, and `'PASSWORD_CHANGED'`.

#### Implemented Changes
- **Shared Recovery Engine & Public Proxy Allowlist (`lib/passwordRecovery.ts`, `app/api/auth/reset-password/route.ts`, `lib/authSession.ts`, `proxy.ts`)**:
  - Added `/api/auth/reset-password` and `/api/auth/forgot-password` to `PUBLIC_API_PREFIXES` in `proxy.ts` and expanded `AuthAuditEventType` in `lib/authSession.ts`.
  - Implemented `GET /api/auth/reset-password?token=` as a strictly read-only token check so link-preview bots and email security scanners never consume recovery tokens, plus `POST /api/auth/reset-password` to atomically claim the token, update `supabaseAdmin.auth.admin.updateUserById`, revoke prior open tokens, and record `PASSWORD_RESET_COMPLETED`.
- **Path A — Admin 24h Recovery Link & Temp Password (`app/api/auth/admin-reset-password/route.ts`, `components/UserDetailDrawer.tsx`)**:
  - Upgraded `POST /api/auth/admin-reset-password` (Tiers 0–1 + Single Root Tier 0 lockout) to issue 24-hour `ADMIN_LINK` tokens with optional branded corporate email delivery alongside temporary password assignment.
  - Upgraded the Tier 0–1 drawer panel in `components/UserDetailDrawer.tsx` with tabbed `24h Link` (1-click Copy Link + optional email toggle) and `Temp Password` controls.
- **Path B — Self-Service Forgot Password & Unified Landing (`app/api/auth/forgot-password/route.ts`, `lib/emailService.ts`, `app/login/page.tsx`, `app/auth/accept-invite/page.tsx`)**:
  - Added `sendPasswordRecoveryEmail` in `lib/emailService.ts` using the bilingual dark-executive Caesar Central Hub card and wired `POST /api/auth/forgot-password` (with 15-minute / 3-request per-email rate limit and non-enumerating responses) to bypass Supabase's 2/hr built-in mailer cap.
  - Updated `app/login/page.tsx` Forgot Password modal to call `/api/auth/forgot-password` and `app/auth/accept-invite/page.tsx` to validate and redeem `?reset_token=` on the branded recovery screen.
- **Path C — Authenticated In-App Password Change (`app/api/auth/change-password/route.ts`, `app/api/users/me/route.ts`, `components/UserProfileModal.tsx`)**:
  - Added `POST /api/auth/change-password` verifying `currentPassword` (or Passkey-verified session via `isPasskeyVerifiedSession`) without disturbing active 48h session cookies, and added an **Account Password / Security** section inside `components/UserProfileModal.tsx`.
- **Version Sync (`package.json`, `lib/i18n.ts`)**:
  - Bumped application version to `v3.0.4`.


---

### Milestone v3.0.5 — Unified Depot Barcode Search, Role-Locked Catalog Deletion, Table Sorting, Sensitive-Action Confirmation Guards & Symmetric TR/EN Localization

#### Implemented Changes
- **Unified Barcode Scanner Trigger & Global Search Integration (`components/DepoManagementWorkspace.tsx`, `app/page.tsx`)**:
  - Added an inline, right-aligned barcode scan trigger icon button inside the Global Search Input (`Scan Barcode` / `Barkod Tara`) sharing the exact same `MobileBarcodeScannerModal` instance used by the Header scan button and the Global QR FAB.
  - Wired `View Item` from both the Depot workspace scanner and the Global QR FAB (`pendingDepotInspectItem` handoff in `app/page.tsx`) to populate the search bar and open `ItemDetailsModal` directly.
- **Role-Locked, FK-Safe Catalog Item Deletion (`app/api/depot/catalog/route.ts`, `components/ItemDetailsModal.tsx`)**:
  - Added `DELETE /api/depot/catalog` protected by `getSessionFromRequest(request)` and strictly restricted to `['SYSTEM_ADMIN', 'EXECUTIVE', 'DEPOT_MANAGER']` (explicitly rejecting `TECH_OFFICE_MANAGER` and Tiers 3–4 with bilingual `403 Forbidden`).
  - Verified referential and operational safety prior to deletion: blocks with `409 Conflict` if `on_hand > 0`, `reserved > 0`, real stock movements in `depot_transactions` (`movement_type !== 'CATALOG_MODIFICATION'`), `purchase_requisitions`, or `asset_register` rows exist. For clean erroneous/0-stock items, deletes associated `inventory-media` Storage files, `inventory_item_media` rows, metadata-only audit rows, zero-balance `depot_stock_balances` rows, and the `inventory_catalog` record (`item_id`), logging a `CATALOG_ITEM_DELETED` entry in `user_audit_logs`.
  - Added a destructive red **Delete Item** (`Öğeyi Sil`) footer action inside `components/ItemDetailsModal.tsx` visible strictly to `SYSTEM_ADMIN`, `EXECUTIVE`, and `DEPOT_MANAGER` (never on table rows).
- **Table Re-Ordering & CSV Export Alignment (`types/requisition.ts`, `components/DepoManagementWorkspace.tsx`)**:
  - Extended `InventoryCatalogItem` and `DepotStockBalance` with optional `created_at` and `updated_at` timestamps.
  - Added a compact `h-10` sort selector beside `Filters` supporting `Alphabetical (A–Z)` (`Alfabetik (A–Z)`, Turkish locale-aware) and `Last Modified` (`Son Güncelleme`) modes, driving both the Live Stock cards/table and `exportDepotBalancesCsv`.
- **Reusable Confirmation Guard (`components/ConfirmActionModal.tsx`) & Symmetric TR/EN Localization (`lib/i18n.ts`, `package.json`)**:
  - Built `components/ConfirmActionModal.tsx` (`danger` / `warning` / `primary` variants, Oswald typography, dual Light/Dark surfaces, `h-10` buttons, Escape-key dismiss) and eliminated all native `window.confirm()` / `confirm()` calls.
  - Wired `ConfirmActionModal` across Sign Out (`app/page.tsx` covering `CorporateHeader` & `DesktopSidebar`), Catalog Deletion / Edit Save / Photo Deletion (`components/ItemDetailsModal.tsx`), Final Inbound & Outbound Stock Movements (`components/DepoManagementWorkspace.tsx`), Batch / Executive Requisition Approval & Rejection (`components/RequisitionWorkspace.tsx`), Admin Governance Saves & MFA Reset (`components/UserDetailDrawer.tsx`), and Invite Revocation (`components/UserManagementWorkspace.tsx`).
  - Added symmetric EN/TR labels in `lib/i18n.ts` and bumped application version to `v3.0.5` (`package.json`, `lib/i18n.ts`).


---

### Milestone v3.0.6 — Pie Chart Stability, Item-Level Monitoring Deep-Link, Cross-Device PWA Installability, Clean Lifecycle & Opening Stock Tracking, CSV Report Builder, Category Contingency Layer & Active-Session Launcher Reset (`2026-12-04`)

#### Schema & Database Migrations
- **`supabase/migrations/20261204_depot_lifecycle_opening_stock.sql`**:
  - Added `receipt_document_url TEXT` to `public.depot_transactions`.
  - Extended `depot_transactions_movement_type_check` additively to support `'OPENING_STOCK'`, `'CATALOG_CREATED'`, and `'CATALOG_UPDATED'` alongside existing types.
  - Rebuilt `has_missing_docs` (`GENERATED ALWAYS ... STORED`) so `'CATALOG_CREATED'`, `'CATALOG_UPDATED'`, and `'CATALOG_MODIFICATION'` evaluate to `FALSE`, and `'OPENING_STOCK'` evaluates to `TRUE` when both `receipt_document_url` and `irsaliye_number` are empty (surfacing `DOCS PENDING`, never `DELIVERED`).
  - Extended `inventory-media` storage bucket `allowed_mime_types` to permit `'application/pdf'` receipts alongside `'image/webp'`, `'image/jpeg'`, and `'image/png'`.

#### Implemented Changes
- **Track 1 — Pie Chart Hover Stability (`components/DepotCategoryPieChart.tsx`)**:
  - Eliminated the conditional hover banner layout-shift loop by rendering a fixed-height (`h-9`) reserved readout slot above the legend list and applying GPU-composited `transform: scale(1.045)` + `opacity` transitions (`transition-all duration-150 ease-out`) with constant SVG donut arc geometry.
- **Track 2 — Item-Level Monitoring Deep-Link & Contextual Return Flow (`components/DepoManagementWorkspace.tsx`, `components/DepotMonitoringWorkspace.tsx`, `app/page.tsx`)**:
  - Removed the top-of-table `Monitoring & Logs →` pill button and added a compact per-item history icon button on both desktop rows and mobile cards (Tiers 0–3).
  - Clicking an item's activity icon opens `DepotMonitoringWorkspace` filtered strictly to `catalog_item_id`, displaying a slim bilingual context bar (`SKU • Name`) with **`← Return to Inventory & Stock`** (`← Envanter & Stok Listesine Dön`, restoring the prior search/sort/filter snapshot) and **`Clear Filter`** (`Filtreyi Temizle`).
- **Track 3 — Cross-Device PWA Installability & Guided Install Modal (`proxy.ts`, `app/manifest.ts`, `public/sw.js`, `components/InstallPwaModal.tsx`, `components/CorporateHeader.tsx`, `app/layout.tsx`)**:
  - Updated `proxy.ts` bypass rules and `config.matcher` so `/manifest.webmanifest`, `/manifest.json`, `/sw.js`, `/favicon.ico`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`, and `/icons/*` return `200 OK` without unauthenticated login redirects.
  - Updated `app/manifest.ts` with `id`, `scope: "/"`, `start_url: "/"`, `display: "standalone"`, and `192×192` / `512×512` `any` + `maskable` PNG icons; added lightweight network-first root Service Worker `public/sw.js`.
  - Built dismissible bilingual `components/InstallPwaModal.tsx` (`localStorage` suppression + standalone detection) providing one-tap `beforeinstallprompt` install for Android/Desktop Chrome, a 2-step Redmi/Xiaomi MIUI/HyperOS shortcut permission note, and an iOS Safari 2-step Share → Add to Home Screen guide, plus a non-standalone header re-open button in `CorporateHeader.tsx`.
- **Track 4 — Clean Lifecycle Events, Opening Stock Document Tracking & CSV Report Builder (`types/requisition.ts`, `app/api/depot/catalog/route.ts`, `app/api/depot/media/route.ts`, `components/MobileBarcodeScannerModal.tsx`, `components/ItemDetailsModal.tsx`, `components/DepotMonitoringWorkspace.tsx`, `lib/csvExport.ts`)**:
  - Separated catalog creation (`CATALOG_CREATED`), catalog/media updates (`CATALOG_UPDATED`), and initial legacy stock (`OPENING_STOCK`) from supplier `INBOUND_RECEIPT` workflows.
  - Enabled optional WebP photo or PDF opening stock receipt upload (`purpose: 'OPENING_STOCK_RECEIPT'` stored under `receipts/{catalog_item_id}/...` in `inventory-media`); omitted receipts mark `OPENING_STOCK` as **`DOCS PENDING`** (`Evrak Eksik`) rather than `DELIVERED`.
  - Added a compact inline **CSV Report Builder** filter bar above the Monitoring table (Date Range presets + Custom From/To, Location/Depot/Project, Event Type, Document Status `All` / `Complete` / `Docs Pending`) wired directly to `exportDepotTransactionsCsv` (**CSV only** for `v3.0.6`).
- **Track 5 — Category Taxonomy Contingency Layer (`lib/depotCategories.ts`)**:
  - Implemented `DEPOT_CATEGORY_REGISTRY`, `DEPOT_CATEGORY_MERGE_ALIASES`, `resolveCanonicalCategory`, `getCategoryDisplayLabel`, and `getCanonicalDepotCategories` without altering live database category strings today.
- **Track 6 — Active-Session Launcher Landing, 5-Tier RBAC Barrier & Version Sync (`lib/moduleRegistry.ts`, `app/page.tsx`, `components/ModuleLauncher.tsx`, `components/DesktopSidebar.tsx`, `lib/i18n.ts`, `package.json`)**:
  - Added `'LAUNCHER'` to `PortalView` and defaulted authenticated `/` initial load, browser refresh, and app reopen to `ModuleLauncher` (`3×2` hub) while preserving the active 48h session and explicit deep-links (`/auth/accept-invite`, `?scan_bridge=`).
  - Enforced 5-Tier RBAC barriers on Launcher tiles with explicit bilingual (`TR`/`EN`) unauthorized access warnings, made the sidebar brand banner return to the Launcher, synced UTF-8 Turkish diacritics, and bumped version to `3.0.6` / `v3.0.6`.

#### Deferred Roadmap Items
- **Dedicated PDF Executive Summary Template for Monitoring & Reports**: Deferred to a future reporting milestone; `v3.0.6` Monitoring & Reports exports are strictly CSV-only.


---

### Milestone v3.0.7 — Audited Direct Stock-on-Hand Adjustment (Tier 0–2 Only) & Reason-Backed Hard-Delete with Independent Audit Preservation (`2026-12-04`)

#### Implemented Changes
- **Track 1 — Audited Direct Stock-on-Hand Adjustment (`components/ItemDetailsModal.tsx`, `app/api/depot/catalog/route.ts`, `components/DepoManagementWorkspace.tsx`, `components/DepotMonitoringWorkspace.tsx`, `lib/csvExport.ts`)**:
  - Restricted direct `Quantity On Hand` editing strictly to `CAN_ADJUST_OR_DELETE_CATALOG_ROLES = ['SYSTEM_ADMIN', 'EXECUTIVE', 'DEPOT_MANAGER']` (explicitly excluding `TECH_OFFICE_MANAGER` and all Tier 3–4 roles in both UI and server API with bilingual `403 Forbidden`).
  - Added editable `Quantity On Hand` (`min={0}`, `step="any"`) and optional `Stock Adjustment Reason` controls in `ItemDetailsModal.tsx` Edit mode, displaying exact stock deltas (`oldQty → newQty (+delta / -delta)`) in `ConfirmActionModal`.
  - Upgraded `PATCH /api/depot/catalog` to update/upsert `depot_stock_balances.quantity_on_hand` and automatically insert an audited `STOCK_ADJUSTMENT` (`MOV-YYYYMM-HEX`) row into `public.depot_transactions` (`quantity: Math.abs(delta)` satisfying `depot_transactions_quantity_check`, `delivery_confirmed: true`, signed `quantity_delta` and `reason` inside `changed_fields`, zero `DOCS PENDING` false positive).
  - Updated `DepotMonitoringWorkspace.tsx`, `ItemDetailsModal.tsx`, and `lib/csvExport.ts` to render signed `STOCK_ADJUSTMENT` deltas (`+X` / `-X`) and adjustment reasons accurately, and synced `DepoManagementWorkspace.tsx` `onSaved` state immediately.
- **Track 2 — Reason-Backed Hard-Delete with Independent Audit Preservation (`components/ConfirmActionModal.tsx`, `components/ItemDetailsModal.tsx`, `app/api/depot/catalog/route.ts`, `components/DepoManagementWorkspace.tsx`)**:
  - Extended `ConfirmActionModal.tsx` additively with `requireReason`, `minReasonLength` (default `3`), `reasonLabel`, `reasonPlaceholder`, `reasonErrorText`, and `onConfirm(reason?: string)` while keeping all existing callers unchanged.
  - Wired `ItemDetailsModal.tsx` `Delete Item` confirmation to require a deletion reason (`>= 3` chars) and send it to `DELETE /api/depot/catalog`.
  - Upgraded `DELETE /api/depot/catalog` (strictly `['SYSTEM_ADMIN', 'EXECUTIVE', 'DEPOT_MANAGER']`) to require a non-empty `reason` (`400`), preserve Active Order Protection (`409 Conflict` if `quantity_reserved > 0`, `purchase_requisitions` > 0, or `asset_register` > 0), record an independent `CATALOG_ITEM_HARD_DELETED` snapshot in `public.user_audit_logs` (including `target_resource`, full SKU snapshot, `purged_on_hand_qty`, `purged_transaction_count`, `purged_media_count`, and mandatory `reason`), and execute deterministic FK-safe cleanup (`inventory-media` Storage WebP/PDF objects + `inventory_item_media` → `depot_stock_balances` → `depot_transactions` → `inventory_catalog`).
  - Updated `DepoManagementWorkspace.tsx` `onDeleted` callback to purge both `balances` and `transactions` for the deleted item and refresh live depot metrics, pie chart, and KPIs.
- **Track 3 — Symmetric `TR`/`EN` Localization & Version Sync (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped application version to `3.0.7` / `v3.0.7`.


#### Hotfix Addendum (`v3.0.7` — `2026-12-08`)
- **`DELETE-AUDIT-500-01` (`app/api/depot/catalog/route.ts`)**: Resolved `500` error (`"Deletion aborted because independent audit preservation failed."`) during authorized Tier 0–2 catalog hard-deletion by passing a non-null `target_user_id: session.userId` into `public.user_audit_logs`, adding an alternate schema column fallback (`actor_id` / `target_id` / `action` / `details`), and replacing the hard `500` abort with structured `console.error('[CATALOG_DELETE_AUDIT_FALLBACK]', ...)` logging so authorized hard-deletes always complete deterministic FK-safe cleanup while preserving all RBAC (`403`), reason (`400`), and active-order (`409`) guards.


---

### Milestone v3.0.8 — Ledger-Visible Hard-Delete (`CATALOG_DELETED`), 5-Second Abortable Deletion Grace Timer, Color-Coded Event Tags, Minimalist Accordion Monitoring Table & Unredacted CSV Export (`2026-12-08`)

#### Schema & Database Migrations
- **`supabase/migrations/20261208_depot_catalog_deleted_ledger.sql`**:
  - Altered `public.depot_transactions.catalog_item_id` to `DROP NOT NULL` so standalone deletion audit rows survive catalog record removal.
  - Extended `depot_transactions_movement_type_check` additively to permit `'CATALOG_DELETED'`.
  - Rebuilt `has_missing_docs` (`GENERATED ALWAYS ... STORED`) so `'CATALOG_DELETED'` evaluates to `FALSE`.

#### Implemented Changes
- **Track 1 — Ledger-Visible Hard-Delete (`types/requisition.ts`, `app/api/depot/catalog/route.ts`)**:
  - Extended `DepotMovementType` with `'CATALOG_DELETED'` and typed `DepotTransaction.catalog_item_id` as `string | null`.
  - Updated `DELETE /api/depot/catalog` (strictly restricted to `['SYSTEM_ADMIN', 'EXECUTIVE', 'DEPOT_MANAGER']` with mandatory `reason` and active-order `409` protections) to purge Storage media, `inventory_item_media`, `depot_stock_balances`, prior `depot_transactions`, and `inventory_catalog`, and insert a standalone `'CATALOG_DELETED'` ledger row (`DEL-YYYYMM-HEX`, `catalog_item_id: null`, `quantity: 0`, `actor_name`, `notes: reason`, and `changed_fields.item_snapshot`), while retaining `public.user_audit_logs` as secondary governance redundancy.
- **Track 2 — Two-Stage 5-Second Abortable Deletion Grace Timer (`components/ItemDetailsModal.tsx`, `components/DepoManagementWorkspace.tsx`)**:
  - Updated `ItemDetailsModal.tsx` (`onScheduleDelete`) to close immediately after reason confirmation and hand off deletion to a 5-second countdown toast bar in `DepoManagementWorkspace.tsx` (`100ms` progress bar + `5s → 1s` countdown + **`Abort Deletion` / `Silmeyi İptal Et`**).
  - Clicking `Abort Deletion` cancels the timer with zero API mutation and reopens `ItemDetailsModal` untouched; reaching `0s` commits `DELETE /api/depot/catalog` and refreshes balances, KPIs, pie chart, and Monitoring logs.
- **Track 3 — Color-Coded Event Tag Bar & Minimalist Accordion Monitoring Table (`components/DepotMonitoringWorkspace.tsx`)**:
  - Replaced wide text filter pills with a macOS Finder / ClickUp / Asana-style **Color-Coded Event Tag Bar** (`All` pill + 7 circular dots with hover tooltips, active ring, and active-filter label chip synchronized with the `Event Type` dropdown).
  - Streamlined desktop Monitoring table to **5 single-line columns** (`Event & Code`, `Material / Item`, `Qty / Action`, `Performed By`, `Status & Expand`) and mobile cards to **2 compact lines**, paired with **strict single-row accordion expansion** (`expandedRowId`) displaying full targets, change diffs / deleted item snapshots, deletion reasons, prices, docs, receipt links, and action buttons.
- **Track 4 — Unredacted CSV Export, Localization & Version Sync (`lib/csvExport.ts`, `lib/i18n.ts`, `package.json`)**:
  - Updated `exportDepotTransactionsCsv` to export all unredacted fields (including `legacy_code`, resolved `CATALOG_DELETED` `changed_fields.item_snapshot` metadata, full deletion reasons, prices, docs, receipt URLs, actor names, and timestamps).
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.0.8` / `v3.0.8`.


---

### Milestone v3.0.9 — GBP (`£`) Database & Calculation Baseline, Official Public FX Engine + Global Currency Toggle FAB, Live Valuation & Stock Health KPI Audit, and Overlapping Accordion Color Tags (`2026-12-08`)

#### Schema & Database Migrations
- **`supabase/migrations/20261208_depot_gbp_baseline_currency.sql`**:
  - Added `base_cost_gbp NUMERIC(14,4)`, `valued_unit_price_gbp NUMERIC(14,4)`, `fx_rate_to_gbp NUMERIC(14,6) DEFAULT 1`, and `fx_source TEXT DEFAULT 'ECB/Frankfurter'` on `public.inventory_catalog`.
  - Non-destructively backfilled legacy items from `source_unit_price` + `source_currency` (and synchronized `base_cost_eur` fallback) while defaulting empty commercial markups cleanly (`COALESCE(commercial_markup_pct, 30)`).

#### Implemented Changes
- **Track 1 — GBP (`£`) Database Baseline & Catalog API Calibration (`lib/fxRates.ts`, `types/requisition.ts`, `app/api/depot/catalog/route.ts`)**:
  - Created `lib/fxRates.ts` with canonical currency helpers (`DisplayCurrency`, `convertCurrencyToGbp`, `convertCurrencyFromGbp`, `formatCurrencyAmount`, `resolveItemUnitCostGbp`, `resolveItemValuedPriceGbp`) anchored to `GBP`.
  - Updated `POST` and `PATCH` in `app/api/depot/catalog/route.ts` to persist `base_cost_gbp`, `valued_unit_price_gbp`, `fx_rate_to_gbp`, and `fx_source` while synchronizing legacy `base_cost_eur` and gracefully falling back if remote DB schema has not yet applied the migration.
- **Track 2 — Official Public FX Engine, Global Currency Toggle FAB & KPI Fixes (`app/api/fx/rates/route.ts`, `proxy.ts`, `lib/currencyContext.tsx`, `components/CurrencyToggleFab.tsx`, `app/layout.tsx`, `components/DepoManagementWorkspace.tsx`, `components/ItemDetailsModal.tsx`, `components/MobileBarcodeScannerModal.tsx`, `components/DepotMonitoringWorkspace.tsx`, `components/TechnicalIntakeModule.tsx`, `components/RequisitionWorkspace.tsx`, `components/ExecutiveTelemetryStrip.tsx`, `lib/csvExport.ts`)**:
  - Built `/api/fx/rates` querying public Frankfurter (`https://api.frankfurter.app/latest?from=GBP&to=EUR,TRY,USD`) with 6-hour server caching and deterministic fallback (`GBP: 1, EUR: 1.17, USD: 1.27, TRY: 44.5`), whitelisted on public API routes in `proxy.ts`.
  - Added `CurrencyProvider` (`caesar_display_currency_v309`, default `'GBP'`) and global `CurrencyToggleFab` (`£ GBP` / `€ EUR` / `₺ TRY` / `$ USD`) mounted cleanly beside `GlobalUtilityFab` in `app/layout.tsx`.
  - Fixed **Stock Health** KPI in `DepoManagementWorkspace.tsx` (`inStockCount`: `qty > 0`, `lowStockCount`: `0 < qty < min_stock_threshold`, `outOfStockCount`: `qty <= 0`) and fixed **Live Valuation** KPI to compute live sums in `GBP` across active `filteredBalances` and render reactively in the chosen display currency.
  - Updated Depot rows/cards, `ItemDetailsModal`, `MobileBarcodeScannerModal` (default source currency `'GBP'`), `DepotMonitoringWorkspace`, `TechnicalIntakeModule`, `RequisitionWorkspace`, `ExecutiveTelemetryStrip`, and unredacted CSV exports (`exportDepotBalancesCsv`, `exportDepotTransactionsCsv`) to include GBP baseline columns (`base_cost_gbp`, `valued_unit_price_gbp`, `total_stock_value_gbp`, `fx_rate_to_gbp`, `fx_source`, `display_currency`, `display_total_value`).
- **Track 3 — Overlapping Horizontal Accordion Color Tags (`components/DepotMonitoringWorkspace.tsx`)**:
  - Removed the outer pill container box around the 7 circular event tags and replaced them with overlapping `h-6 w-6` (`-ml-1.5 first:ml-0`, `ring-2 ring-white dark:ring-[#0f172a]`) circular tags that expand smoothly horizontally (`transition-all duration-200 ease-out`) on hover or selection to show their colored dot and localized event title (`TR`/`EN`), synced with `All Types` and the `Event Type` filter dropdown.
- **Track 4 — Localization & Version Sync (`lib/i18n.ts`, `package.json`)**:
  - Updated `TR`/`EN` strings with clean UTF-8 currency symbols (`£`, `€`, `₺`, `$`) and Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.0.9` / `v3.0.9`.


---

### Milestone v3.0.10 — Crisp Non-Overlapping Accordion Color Tags & Clean Floating FAB Spacing (`2026-12-08`)

#### Implemented Changes
- **Crisp Non-Overlapping Accordion Event Tags (`components/DepotMonitoringWorkspace.tsx`)**:
  - Replaced overlapping `-ml-1.5` / `ring-2` dots with side-by-side non-overlapping circular tags (`gap-2`, `h-6`, `rounded-full`) using vivid, high-contrast solid colors (`emerald-500`, `amber-500`, `sky-500`, `blue-600`, `purple-600`, `fuchsia-600`, `rose-600`) with crisp `1px` edge definition (`border border-black/15 dark:border-white/25`) and zero blur.
  - Preserved smooth horizontal accordion expansion (`transition-all duration-200 ease-out`) on hover and active selection to reveal a crisp white inner dot (`w-2 h-2 rounded-full bg-white`) and localized `TR`/`EN` event title, pushing adjacent circles aside cleanly while staying synchronized with `All Types` and the `Event Type` dropdown.
- **Unified Non-Overlapping Bottom-Right Utility Dock (`components/CurrencyToggleFab.tsx`, `components/GlobalUtilityFab.tsx`, `app/layout.tsx`)**:
  - Eliminated mobile/desktop overlap between the `£ GBP` selector and the `TR`/`EN` + Dark-Mode floating pill by docking `CurrencyToggleFab` inside `GlobalUtilityFab`'s bottom-right flex row (`flex items-center gap-2.5`, matching `h-[54px]` height) on non-pre-auth routes, with the currency selector popover opening cleanly upward (`absolute bottom-full right-0 mb-2.5 z-50`).
- **Version & Localization Sync (`lib/i18n.ts`, `package.json`)**:
  - Bumped version to `3.0.10` / `v3.0.10` while maintaining clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`).


---

### Milestone v3.0.11 — Orthogonal IKEA Brand Tagging, Filters-Panel IKEA Toggle & Automated `IKEA-XXX` SKU Assignment (Zero SQL Migration) (`2026-12-09`)

#### Implemented Changes
- **Track 1 — Shared IKEA Detection & Sequential SKU Helper (`lib/catalogTags.ts`)**:
  - Created `isIkeaCatalogItem(item)` to identify IKEA items deterministically from existing `public.inventory_catalog` fields (`legacy_code` starting with `IKEA`, or `brand_model`/`supplier_name` containing `IKEA`) with zero SQL migrations.
  - Created `computeNextIkeaSku(items)` to scan `/^IKEA-(\d+)$/i` legacy codes and compute the next zero-padded sequential `IKEA-XXX` SKU.
- **Track 2 — Filters-Panel IKEA Filter & Subtle Row/Card Badges (`components/DepoManagementWorkspace.tsx`)**:
  - Added orthogonal `filterIkea` (`ALL` / `IKEA_ONLY` / `NON_IKEA`) inside the `Filters` dropdown panel (with live IKEA count) and wired it into `scopedBalancesWithoutCategory`, `activeFilterCount`, `handleResetFilters`, and `DepotInventoryFilterState` Monitoring snapshots so it compounds cleanly with Category, Project, Depot, Compliance, and Search while updating Live Valuation, Stock Health, Category Breakdown, and Export CSV.
  - Added compact high-contrast `IKEA` badges (`#0058A3` / `#FFDB00`) on desktop table rows and mobile cards while keeping primary categories completely orthogonal and intact.
- **Track 3 — IKEA Checkbox & Collision-Safe Auto-SKU on Creation (`components/MobileBarcodeScannerModal.tsx`, `components/ItemDetailsModal.tsx`, `app/api/depot/catalog/route.ts`)**:
  - Added an IKEA checkbox toggle + badge beside `Brand / Model` in `MobileBarcodeScannerModal.tsx`: checking sets `brand_model = 'IKEA'`, defaults `supplier_name = 'IKEA'` only if blank (preserving third-party suppliers), defaults `product_domain = 'FURNISHING_AND_EQUIPMENT'` only if unset while keeping Category freely selectable across all 11 categories, and auto-assigns the next sequential `IKEA-XXX` SKU.
  - Added collision-safe server-side `computeNextIkeaSku` generation in `POST /api/depot/catalog` when `is_ikea === true`.
  - Added the IKEA checkbox toggle + badge in `ItemDetailsModal.tsx` Edit mode and header while strictly preserving existing `legacy_code` values untouched on edit (`PATCH`).
- **Track 4 — Localization & Version Sync (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`, including `IKEA Dışı Ürünler`) and bumped version to `3.0.11` / `v3.0.11`.


---

### Milestone v3.1.0 — Portfolio Subsystem v1 (macOS Finder 3-Column Navigator, Stage 4 Inline Tier 0–3 Card Editing, Global 440-Asset Search & Clean Scaling Boundaries) (`2026-12-10`)

#### Schema & Database Sync
- **`supabase/migrations/20261210_portfolio_buildings_v310_sync.sql`**:
  - Externally prepared 440-building normalized sync across `PRJ-01`–`PRJ-08` with `PRJ-07` ID remapping and existing RLS coverage (`Tiers 0–4` authenticated SELECT, `Tiers 0–3` authenticated UPDATE via `20261201_security_rbac_3nf_hardening.sql`).

#### Implemented Changes
- **Track 1 — Portfolio API & Tier 0–3 Edit Governance (`app/api/portfolio/route.ts`, `app/api/portfolio/buildings/route.ts`, `types/requisition.ts`, `lib/rbac.ts`)**:
  - Added `GET /api/portfolio` (authenticated Tiers 0–4 via `getSessionFromRequest(request)`) returning sorted `portfolio_projects` (`PRJ-01`–`PRJ-08`) and `portfolio_buildings` without financial/budget fields.
  - Added `PATCH /api/portfolio/buildings` enforcing `getSessionFromRequest(request)`, strict Tier 0–3 clearance (`403 Forbidden` for Tier 4), numeric validation (`total_floors >= 0`, `total_units >= 0`, `0 <= overall_completion_pct <= 100`, nullable), `updated_at = NOW()` persistence, and non-blocking `user_audit_logs` diff entries (`PORTFOLIO_BUILDING_UPDATED`).
  - Added `PortfolioBuildingPatchPayload` to `types/requisition.ts` and `canEditPortfolioBuildings` + `'portfolio'` active module clearance in `lib/rbac.ts`.
- **Track 2 — Finder-Style Portfolio Workspace (`components/PortfolioWorkspace.tsx`)**:
  - Built Hero Overview Strip with dynamic KPIs (Projects, Buildings / Assets, Recorded Units, Average Completion %) toggleable between Active Scope and Full Portfolio, filtered CSV export, and `heroExtensionSlot`.
  - Built Global 440-Asset Instant Search Bar syncing Column 1 (Project), Column 2, Column 3 (Building), and Stage 4 on hit selection.
  - Built macOS Finder 3-Column Navigator (Column 1 Projects, Column 2 Dual Multi-Select Accordions with inline filter inputs and OR-within / AND-across logic, Column 3 Matching Buildings with status dots) plus mobile quick-step navigation.
  - Built Stage 4 Inspection Container with Pending Validation indicator (`[TYPE TO VALIDATE]` / `Unclassified`), structured `|`-delimited notes, per-card Tier 0–3 inline editing (hidden for Tier 4) with live state sync, and `stage4ExtensionSlot` for future Project Maps & Financials.
- **Track 3 — Navigation Wiring & Portfolio CSV Export (`lib/moduleRegistry.ts`, `components/DesktopSidebar.tsx`, `app/page.tsx`, `lib/csvExport.ts`)**:
  - Activated `'portfolio'` (`PORTFOLIO_WORKSPACE`, `portfolio_explorer`) in `lib/moduleRegistry.ts`, expanded `portfolio` in `DesktopSidebar.tsx`, wired `PORTFOLIO_WORKSPACE` in `app/page.tsx`, and added `exportPortfolioBuildingsCsv` with UTF-8 BOM and formula-injection protection in `lib/csvExport.ts`.
  - Kept all paused Depot Management (`v3.0.11`) files untouched.
- **Track 4 — Symmetric `EN`/`TR` Localization & Version Sync (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` `portfolio` localization strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.1.0` / `v3.1.0`.


---

### Milestone v3.1.1 — Portfolio Hero Banner Refinement, Sticky Header Top Padding & Responsive Global Dashboard Footer (`2026-12-10`)

#### Implemented Changes
- **Track 1 — Portfolio Hero Banner Refinement (`components/PortfolioWorkspace.tsx`, `lib/i18n.ts`)**:
  - Removed the manual Refresh and Export CSV buttons from the Portfolio Hero Overview header bar while preserving the Active/Full scope toggle, `heroExtensionSlot`, and `exportPortfolioBuildingsCsv` in `lib/csvExport.ts`.
  - Updated the Hero heading to `CAESAR PORTFOLIO EXPLORER` / `CAESAR PORTFÖY GEZGİNİ` and increased heading size to `text-[1.75rem] sm:text-[2.1rem] leading-tight`.
- **Track 2 — Sticky Header Top Breathing Room (`components/CorporateHeader.tsx`)**:
  - Added clean top/vertical padding (`pt-[max(0.85rem,env(safe-area-inset-top))] pb-2.5 sm:pt-4 sm:pb-3`) with `min-h-[48px] md:min-h-[56px]` so the sticky header sits comfortably off the top viewport edge on mobile and desktop.
- **Track 3 — Responsive Global Dashboard Footer & Bottom Clearance (`components/CorporateFooter.tsx`, `app/page.tsx`)**:
  - Created compact, dual Light/Dark `CorporateFooter.tsx` displaying `CAESAR CENTRAL HUB • v3.1.1 • © 2026` with localized portal subtitle and `pb-24 sm:pb-20` bottom clearance above floating bottom-right FABs.
  - Mounted `<CorporateFooter lang={lang} />` across all authenticated dashboard subsections in `app/page.tsx` with `pb-8 sm:pb-10` on `<main>`.
  - Kept all paused Depot Management (`v3.0.11`) files untouched.
- **Track 4 — Version Bump & Localization Sync (`lib/i18n.ts`, `package.json`)**:
  - Updated version labels to `3.1.1` / `v3.1.1` with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`).


---

### Milestone v3.1.2 — DesktopSidebar Layout, Height & Spacing Architecture, Darker Cool-Blue Surface & Desktop Hover Underline Animation (`2026-12-11`)

#### Implemented Changes
- **Track 1 — Desktop Sidebar Height (`>= 2000px`) & Bottom-Anchored Utility Stack (`>= 400px` Clearance) (`components/DesktopSidebar.tsx`, `app/page.tsx`)**:
  - Replaced `md:h-screen md:max-h-screen overflow-y-auto` clamping on desktop `<aside>` with `md:self-stretch min-h-screen lg:min-h-[2000px] flex-col justify-between` and added `items-stretch` on the root flex container in `app/page.tsx`.
  - Wrapped the bottom utility footer (`ROOT SYSTEM TOOLS (TIER 0)` / `Database & Dev Tools`, `My Profile`, `Collapse Sidebar`) in `mt-auto pt-[400px]` so at least `400px` of clean whitespace always separates primary navigation from the bottom-anchored utility stack in both expanded and collapsed modes.
- **Track 2 — Darker Cool-Blue Sidebar Surface (`components/DesktopSidebar.tsx`)**:
  - Upgraded desktop sidebar surface to cool-blue Light mode (`bg-[#e4edf8] border-blue-200/80`) and high-contrast Dark navy (`dark:bg-[#0b1324] dark:border-slate-800`) with harmonious cool-blue hover tints and crisp active pills.
- **Track 3 — Desktop-Only Animated Hover Underline (`components/DesktopSidebar.tsx`)**:
  - Added a left-to-right animated underline (`lg:group-hover:after:scale-x-100`, `pb-0.5` + `after:bottom-0` to prevent `truncate` clipping) on interactive desktop navigation links and bottom utility buttons, strictly excluding mobile/touch viewports and disabled `COMING_SOON` items.
- **Track 4 — Version Bump & Localization Sync (`lib/i18n.ts`, `package.json`)**:
  - Bumped version to `3.1.2` / `v3.1.2` with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) while keeping all paused Depot Management (`v3.0.11`) files untouched.


---

### Milestone v3.1.3 — Shell Grid Alignment (Top-to-Footer Sidebar, Full-Width Centered Stacked Footer & Above-Footer Sidebar Utility Stack) (`2026-12-11`)

#### Implemented Changes
- **Track 1 — Authenticated Shell Grid (`app/page.tsx`)**:
  - Restructured the root authenticated shell into `min-h-screen flex flex-col` with an upper `flex-1 w-full flex items-stretch` workspace row holding `<DesktopSidebar />` + `<CorporateHeader />` + `<main>`, and moved `<CorporateFooter />` directly below that row across the full `w-full` bottom width.
- **Track 2 — Top-to-Footer Sidebar & Above-Footer Utility Stack (`components/DesktopSidebar.tsx`)**:
  - Removed `min-h-screen lg:min-h-[2000px]` so desktop `<aside>` spans cleanly from the top of the viewport down to the top border of `<CorporateFooter />`.
  - Replaced `pt-[400px]` with balanced `mt-auto pt-24` so `ROOT SYSTEM TOOLS (TIER 0)` → `Database & Dev Tools` → `My Profile` → `Collapse Sidebar` sits anchored right above the footer border, preserving the cool-blue surface (`bg-[#e4edf8] dark:bg-[#0b1324]`) and desktop-only hover underline animation.
- **Track 3 — Full-Width Centered Stacked Footer (`components/CorporateFooter.tsx`)**:
  - Updated `<CorporateFooter />` to span `w-full` with centered, vertically stacked typography (`CAESAR CENTRAL HUB • v3.1.3 • © 2026` over `INTERNAL OPERATIONS PORTAL` / `DAHİLİ OPERASYON PORTALI`) and `pb-20 sm:pb-5` clearance above bottom-right floating FABs.
- **Track 4 — Version Bump & Localization Sync (`lib/i18n.ts`, `package.json`)**:
  - Bumped version to `3.1.3` / `v3.1.3` with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) while keeping all paused Depot Management (`v3.0.11`) files untouched.


---

### Milestone v3.1.4 — External Application Bridge ("Executive Dossiers & Reports" → Caesar Construction Reporting System) with Confirmation Barrier & Tier 0 Dev Tools Editor (`2026-12-11`)

#### Implemented Changes
- **Track 1 — Zero-SQL External Portal Config API & Strict HTTPS Validation (`lib/externalPortal.ts`, `lib/authSession.ts`, `app/api/system/external-portal/route.ts`)**:
  - Added `DEFAULT_EXTERNAL_PORTAL_CONFIG` (`Executive Dossiers & Reports` / `Yönetici Dosyaları ve Raporlar` → `https://caesar-web-app-script.vercel.app/`) and strict `validateHttpsExternalUrl` rejecting non-`https:` schemes (`javascript:`, `data:`, `http:`).
  - Built `GET /api/system/external-portal` (authenticated Tiers 0–4 via `getSessionFromRequest(request)`) and `PATCH /api/system/external-portal` (strictly Tier 0 `SYSTEM_ADMIN`, `403` for Tiers 1–4), persisting overrides cleanly in root `auth.users.app_metadata.caesar_external_portal_v1` without SQL DDL and logging `EXTERNAL_PORTAL_UPDATED` to `auth_audit_logs`.
- **Track 2 — Confirmation Barrier Modal (`components/ExternalLinkConfirmModal.tsx`)**:
  - Built a themed Light/Dark Oswald confirmation modal displaying the external application badge, configured localized title, explicit destination HTTPS URL preview, accidental-click warning, `Cancel`, and `Continue to Application` (`window.open(..., '_blank', 'noopener,noreferrer')`).
- **Track 3 — Active Sidebar & Module Launcher Integration (`lib/moduleRegistry.ts`, `components/DesktopSidebar.tsx`, `components/ModuleLauncher.tsx`, `app/page.tsx`)**:
  - Promoted `dossiers` (`isExternal: true`, `status: 'ACTIVE'`, `allowedTiers: [0, 1, 2, 3, 4]`) in `lib/moduleRegistry.ts`, removed the `SOON` badge, rendered crisp `ExternalLink` icons in both the Sidebar (with desktop hover underline) and Module Launcher, and routed clicks through `ExternalLinkConfirmModal`.
- **Track 4 — Tier 0 Dev Tools Editor, Localization & Version Sync (`components/ExternalPortalConfigCard.tsx`, `lib/i18n.ts`, `package.json`)**:
  - Mounted `<ExternalPortalConfigCard />` inside the Tier 0 `DEV_TOOLS` workspace to edit English Title, Turkish Title, Target HTTPS URL, or Reset to Default live.
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.1.4` / `v3.1.4` while keeping all paused Depot Management (`v3.0.11`) files untouched.

#### Hotfix v3.1.4 — External Link Tile RBAC Bypass & High-Contrast External Indicator (`2026-12-11`)
- Short-circuited `mod.isExternal === true` inside `hasModuleAccess` (`lib/rbac.ts`), included `'dossiers'` in `ActiveModuleKey` (`lib/moduleRegistry.ts`) and `getAuthorizedActiveModules` (`lib/rbac.ts`) across Tiers 0–4, and intercepted `modDef?.isExternal` in `handleSelectLauncherModule` & `handleChooseAuthorizedModule` (`app/page.tsx`) so clicking the external application tile opens `<ExternalLinkConfirmModal />` directly without firing `UNAUTHORIZED MODULE ACCESS`.
- Upgraded the `EXECUTIVE DOSSIERS & REPORTS` launcher tile top-right badge in `components/ModuleLauncher.tsx` to a crisp pill (`EXTERNAL ↗` / `HARİCİ ↗`) aligned with the `SOON` badge slot.








---

### Milestone v3.1.5 — Unified Item Card Receipts, All-Item Missing-Document Compliance & Custom Category/Subcategory Combobox (`2026-12-15`)

#### Implemented Changes (Zero SQL Migration)
- **Track 1 — Uniform "Inbound / Delivery Receipts & Documents" on Every Item Card (`app/api/depot/media/route.ts`, `components/ItemDetailsModal.tsx`, `components/MobileBarcodeScannerModal.tsx`)**:
  - Extended `POST /api/depot/media` (`purpose: 'ITEM_RECEIPT'` alongside `'OPENING_STOCK_RECEIPT'`) to upload PDF/JPG/PNG/WebP receipts up to 5 MB into the `inventory-media` bucket (`receipts/<item_id>/<uuid>.<ext>`) and record `depot_transactions` entries (`receipt_document_url`, optional `irsaliye_number` / Ref #, `delivery_confirmed: true`) for any item regardless of `quantity_on_hand === 0` or `> 0` (Tiers 0–3).
  - Extended `DELETE /api/depot/media` (`purpose: 'RECEIPT'`) strictly for Tiers 0–2 (`403` for Tiers 3–4) to purge receipt files from Storage, clear `receipt_document_url`, and log `RECEIPT_DELETED`.
  - Rendered a uniform **Inbound / Delivery Receipts & Documents** section in both View and Edit modes of `ItemDetailsModal.tsx` (attach with optional Ref #, preview/download, and Tier 0–2 delete confirmation), and unlocked receipt attachment at initial registration in `MobileBarcodeScannerModal.tsx` even when `initial_qty === 0`.
- **Track 2 — All-Item Missing-Document Compliance (`components/ItemDetailsModal.tsx`, `components/DepoManagementWorkspace.tsx`)**:
  - Added `hasItemReceiptDocument()` and `'MISSING_RECEIPT'` to `getItemComplianceIssues()` so every item lacking an inbound/delivery receipt or handover confirmation—including `quantity_on_hand === 0` entries—is flagged in KPI 4, the `missingDocsOnly` filter, item badges, and `ItemDetailsModal.tsx`'s **Catalog Compliance Alert** banner, clearing automatically once a receipt is attached.
- **Track 3 — Custom Searchable Category & Cascading Subcategory Combobox + Depot Category Manager (`components/CategoryCombobox.tsx`, `app/api/depot/catalog/route.ts`, `components/ItemDetailsModal.tsx`, `components/MobileBarcodeScannerModal.tsx`)**:
  - Replaced the broken `<datalist>` in `ItemDetailsModal.tsx` and native `<select>` + plain subcategory `<input>` in `MobileBarcodeScannerModal.tsx` with `CategoryCombobox.tsx` featuring dual Light/Dark high-contrast popovers, live search, SKU counts, cascading subcategories, and a Tier 0–2 **Manage Categories** panel (Add, Rename via `PATCH /api/depot/catalog` `RENAME_CATEGORY`, and Reassign/Remove via `REASSIGN_CATEGORY`).
- **Track 4 — Symmetric `EN`/`TR` Localization & Version Bump (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.1.5` / `v3.1.5`.


---

### Milestone v3.1.6 — Public Repository Barcode Autofill Waterfall & GS1 Turkey (868/869 — Stiller & Turkish Brands) Fast-Entry Accelerator (`2026-12-15`)

#### Implemented Changes (Zero SQL Migration)
- **Track 1 — Inventory-First & Multi-Provider Public Barcode Lookup (`app/api/depot/barcode-lookup/route.ts`)**:
  - Enforced strict in-handler `getSessionFromRequest(request)` (`401` if unauthenticated) and GTIN-8/12/13/14 normalization (preserving leading zeros while rejecting URLs and non-GTIN text).
  - Added an Inventory-First lookup against `public.inventory_catalog` before querying external providers.
  - Replaced the brittle sequential 2-provider call with a concurrent `Promise.allSettled` priority waterfall across optional `BARCODE_LOOKUP_API_KEY`, optional `EAN_SEARCH_TOKEN`, `Open Products Facts`, `Open Food Facts`, and `UPCitemdb` with `User-Agent: CaesarCentralHub/3.1.6` and `3500ms` per-provider `AbortSignal.timeout`.
  - Attached GS1 prefix origin metadata (`gs1CountryCode`, `isTurkishGs1` for `868`/`869`) and returned normalized `{ foundInCatalog, catalogItem, publicMatch: { found, source, barcode, title, brand, categoryHint, specification, imageUrl, gs1CountryCode, isTurkishGs1 } }`.
- **Track 2 — Scanner Modal Autofill Hydration & GS1 Turkey (`868`/`869`) Fast-Entry Accelerator (`components/MobileBarcodeScannerModal.tsx`)**:
  - Updated `stageAndResolveBarcode`, `triggerManualExternalLookup`, and `handleProceedToAddNewItem` to consume `publicMatch`, hydrate `regNameTr`, `regNameEn`, `regBrandModel`, and `regSpec`, auto-trigger lookup if transitioning from a `CHECKING` scan, and display the `Found in Public Repository • Autofilled` badge.
  - Added automatic GS1 Turkey (`868`/`869`) prefix detection and a 1-tap **Turkish Brand Quick-Fill Strip** highlighting **Stiller** alongside `Bürosit`, `Faber-Castell`, `Viko`, `Kale`, `Eczacıbaşı`, `Vitra`, and `Arçelik` to instantly populate `Brand / Model` and assist item titles for local Turkish SKUs.
- **Track 3 — Symmetric `EN`/`TR` Localization & Version Bump (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.1.6` / `v3.1.6`.


---

### Milestone v3.2.0 — Decoupled 4-Dimension RBAC, Granular Sub-Module Permissions, Dynamic Department/Role Catalog & Tier-Scoped User Management Barrier (`2026-12-15`)

#### Implemented Changes (Controlled Zero-Lockout SQL Migration)
- **Track 1 — Idempotent, Zero-Lockout SQL Migration (`supabase/migrations/20261215_v3_2_0_decoupled_rbac_departments.sql`)**:
  - Extended `public.departments` with `primary_module_key` and upserted the 5 canonical departments (`EXECUTIVE` / `Üst Yönetim`, `PURCHASING` / `Satın Alma ve Siparişler`, `DEPOT` / `Depo ve Envanter`, `AFTERSALES` / `Satış Sonrası`, `TECHNICAL_OFFICE` / `Teknik Ofis`).
  - Created `public.department_roles` (with `ENABLE + FORCE ROW LEVEL SECURITY`, zero `TO anon` policies, `TO authenticated` read policy, and Tier 0 write policy) and seeded all 14 canonical roles idempotently.
  - Added `department_id`, `department_role_id`, `role_title`, and `module_permissions JSONB` to `public.corporate_users` and `public.user_invitations`, safely backfilled existing `corporate_users` rows without breaking or locking out any existing account, passkey, TOTP factor, or session, and extended `auth_audit_logs.event_type` additively.
- **Track 2 — Granular 3-State Permission Model & Backward-Compatible RBAC Engine (`types/requisition.ts`, `lib/moduleRegistry.ts`, `lib/rbac.ts`, `lib/authSession.ts`)**:
  - Added `PERMISSION_MODULE_TREE`, `PermissionLevel` (`NONE | READ_ONLY | EDIT`), `getDefaultModulePermissions()`, `resolveEffectiveModuleAccess()` (prioritizing `module_permissions` with automatic legacy `role` fallback), and `validateTier2PermissionGrant()`.
  - Tightened Tier 1 authority barriers (`canSuspendAccount`, `canChangeUserRole`, `canEditUserDetails`, `canManageUser` strictly require `targetTier >= 2`, while `canInviteRole` allows Tier 1 to invite Tiers 1–4), and removed legacy Tier 3 delegation exceptions.
- **Track 3 — Dynamic Department/Role API & Hardened User Governance APIs (`app/api/system/departments/route.ts`, `app/api/users/route.ts`, `app/api/auth/invite/route.ts`, `app/api/auth/resend-invite/route.ts`, `app/api/auth/revoke-invite/route.ts`, `app/api/auth/accept-invite/route.ts`)**:
  - Created `GET/POST/PATCH/DELETE /api/system/departments` (`GET` for authenticated Tiers 0–4; `POST/PATCH/DELETE` strictly Tier 0 `SYSTEM_ADMIN` only).
  - Enforced `403` barriers across all User Management & Invite APIs for Tiers 3–4, prevented Tier 1 from mutating Tier 0/1 peers, enforced Tier 2 own-department + Tiers 3–4 scoping + own-module `EDIT` cap, and persisted `department_id`, `department_role_id`, `role_title`, and `module_permissions` across invite creation, resend, and acceptance.
- **Track 4 — Cascading 4-Step Assignment UI, Tier-Scoped Views & Tier 0 Developer Controls (`components/ModulePermissionsMatrix.tsx`, `components/DevDepartmentManagerCard.tsx`, `components/UserManagementWorkspace.tsx`, `components/UserDetailDrawer.tsx`, `app/page.tsx`)**:
  - Implemented the 4-step cascading Invite & Edit flow (`Access Tier` → `Department / Unit` → `Department Role / Title` + Custom Title → Granular Sub-Module Permission Matrix).
  - Added the **Executive Interdepartmental Overview** strip for Tiers 0–1, the **Department Team View** banner for Tier 2, and `<DevDepartmentManagerCard />` inside `view === 'DEV_TOOLS'` for Tier 0 (`SYSTEM_ADMIN`).
- **Track 5 — Symmetric `EN`/`TR` Localization & Version Bump (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.2.0` / `v3.2.0`.


---

### Milestone v3.2.1 — Eliminate Intertwined Desktop Scrollbars in Portfolio Explorer 3-Column Finder (`2026-12-15`)

#### Implemented Changes
- **Track 1 — Natural-Height Left & Middle Columns + Height-Matched Single-Scroll Right Column (`components/PortfolioWorkspace.tsx`)**:
  - Removed desktop fixed-height and overflow scroll constraints (`lg:overflow-visible lg:max-h-none`) on Column 1 (`1. PROJECTS`), Column 2 (`2. TYPE & CATEGORY FILTERS`), and both the `BUILDING TYPES` and `CATEGORIES` accordion lists so all projects and filter facets render at full natural height with zero intertwined scrollbars on desktop.
  - Wrapped Column 3 (`3. MATCHING BUILDINGS`) in an `lg:col-span-5 lg:relative min-w-0` grid cell with an inner `lg:absolute lg:inset-0 flex flex-col` card (`max-h-[460px] lg:max-h-none`), fixed `shrink-0` header, and `flex-1 min-h-0 overflow-y-auto` list so Column 3 matches the exact pixel height of Columns 1 & 2 and acts as the sole scrollable column on desktop.
- **Track 2 — Version Sync (`package.json`, `lib/i18n.ts`)**:
  - Bumped version to `3.2.1` / `v3.2.1` while preserving clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`).


---

### Milestone v3.2.2 — Tier 1 Access Elevation Fix, Strict Below-Caller Tier Delegation & Self-Lock, Unified Department + Team/Sub-Unit Assignment & Canonical Department Deduplication (`2026-12-16`)

#### Implemented Changes (Zero SQL Migration)
- **Track 1 — Strict Below-Caller Tier Hierarchy & Self-Modification Lock (`lib/rbac.ts`, `app/api/users/route.ts`, `app/api/auth/invite/route.ts`)**:
  - Added `getAssignableTiersForCaller(callerTier)` (`0 → [1,2,3,4]`, `1 → [2,3,4]`, `2 → [3,4]`, `3–4 → []`) and tightened `canInviteRole()` so non-Tier-0 callers can only invite or mutate tiers strictly below their own (`callerTier < targetTier`).
  - Enforced server-side `SELF_MODIFICATION_FORBIDDEN` (`403`) across `PATCH /api/users` whenever a caller attempts to alter their own `authority_tier`, `role`, `module_permissions`, or `account_status`/`operational_status`.
  - Fixed `PATCH /api/users` so explicit `authority_tier: 1` elevation persists cleanly via `getLegacyRoleForDepartmentAndTier()` without legacy role downgrading or wiping `module_permissions`, and synchronized `public.user_team_memberships` on `department_id` / `team_id` updates.
- **Track 2 — Unified Step 2 Department + Team/Sub-Unit, Tier 1 Hydration & Canonical Department Deduplication (`app/api/system/departments/route.ts`, `components/UserDetailDrawer.tsx`, `components/UserManagementWorkspace.tsx`)**:
  - Added `normalizeCanonicalDepartments()` in `lib/rbac.ts` (applied in `GET /api/system/departments`, `GET /api/users`, and `UserManagementWorkspace.tsx`) mapping legacy `DEPOT_STORAGE → DEPOT` and `TECH_OFFICE → TECHNICAL_OFFICE`, folding member/lead counts into canonical records, and excluding `DEPOT_STORAGE`, `TECH_OFFICE`, and `SYSTEM` from Executive Interdepartmental Overview cards and active department KPI counts.
  - Added `entity: 'team'` support in `POST /api/system/departments` for Tiers 0–1, removed the legacy `ASSIGNED TEAM / UNIT` (`— Unassigned (General) —`) dropdown from `UserDetailDrawer.tsx`, unified Department + department-filtered Team/Sub-Unit (+ inline `+ Add Team / Unit` creator) in Step 2 across both `UserDetailDrawer.tsx` and the Invitation Modal, fixed `1. ACCESS TIER *` to show `Tier 1` for Tier 0, added an explicit `Apply Tier Defaults` button to preserve custom permissions on department change, and locked/badged the logged-in user's own row/drawer (`Current Session (Self-Edit Locked)`).
- **Track 3 — Symmetric `EN`/`TR` Localization & Version Bump (`lib/i18n.ts`, `package.json`)**:
  - Added symmetric `TR`/`EN` strings with clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`) and bumped version to `3.2.2` / `v3.2.2`.
- **Pre-Push Headless RBAC Verification & `public.teams` Schema Alignment (`scripts/verify-rbac-v322.ts`, `app/api/system/departments/route.ts`, `app/api/users/route.ts`)**:
  - Added strictly typed, reusable headless regression suite (`scripts/verify-rbac-v322.ts`) covering Suites 1–6 (94 live assertions across Tier 0 elevation, strict below-caller hierarchy, self-modification lockout, Tier 2 department/module barriers, invite activation hydration & `user_team_memberships`, operational Read/Write enforcement, `anon` RLS leak checks across 7 tables, and 25-request concurrent burst testing) with zero-SMTP isolation and unconditional FK-safe teardown (`residualTotal: 0`).
  - Resolved live `public.teams` schema mismatch uncovered by Suite 1: updated `POST /api/system/departments` (`entity: 'team'`) to insert canonical columns (`code`, `name_en`, `name_tr`, `department`, `is_active`) and map `team_id` / `name_en` / `lead_user_id`, and updated `GET /api/users` (`normalizeTeamRow` and `.order('name_en')`) to hydrate teams cleanly without failing on absent `name` / `description` columns.


---

### Milestone v3.2.3 — Intake Engine Volume Input Fix & Portfolio Explorer Column 3 Conditional Group Dividers (`2026-12-18`)

#### Implemented Changes (Zero SQL Migration)
- **Track 1 — String-Backed Volume Input (`components/TechnicalIntakeModule.tsx`)**:
  - Replaced numeric `0`-coerced controlled state (`useState<number>(100)`) on `Target Execution Volume / Area *` with string-backed state (`targetVolumeInput = ''`, `placeholder="0"`, `type="text"`, `inputMode="decimal"`) accepting `''` or `/^\d*([.,]\d*)?$/` so `Backspace` clears cleanly without snapping back to `0`.
  - Added `parsedTargetVolume` derivation for calculations and enforced `parsedTargetVolume > 0` validation on ticket submission.
- **Track 2 — Conditional Sticky Group Dividers in Column 3 (`components/PortfolioWorkspace.tsx`)**:
  - Preserved the flat `3. MATCHING BUILDINGS` list when 0 or 1 filter is selected, and added `groupedBuildings` to render sticky group dividers (`sticky top-0 z-10`, Oswald uppercase, Light/Dark surface + asset count badge) grouped alphabetically by `building_type` when `selectedTypes.length > 1` or by `category` when `selectedCategories.length > 1`, keeping the v3.2.1 desktop single-scroll layout intact.
- **Track 3 — Version Sync (`package.json`, `lib/i18n.ts`)**:
  - Bumped version to `3.2.3` / `v3.2.3` while preserving clean UTF-8 Turkish diacritics (`Ş`, `Ğ`, `Ü`, `Ö`, `Ç`, `İ`, `ı`).


---

### Milestone v3.2.4 — Enhanced Multi-Tier Barcode Engine (IKEA `tr/tr` → `gb/en`, GS1 Turkey `868`/`869` + Stilevs, Zero-SQL Secondary Barcodes & Link-to-Item UX) (`2026-12-18`)

#### Implemented Changes (Zero SQL Migration)
- **Track 1 — IKEA Decoder & GS1 Turkey Brand Registry (`lib/gs1TurkeyBrands.ts`)**:
  - Added pure barcode normalization, GS1 Mod-10 check digit validation, GTIN-14 → EAN-13 unwrapping, and IKEA barcode decoding (`8`-digit, dotted `XXX.XXX.XX`, `14`-digit carton, and `18`-digit carton extracting `articleRaw`, `articleFormatted`, `supplierId`, and `YYWW` production week).
  - Added strictly verified GS1 Turkey (`868`/`869`) prefix mappings and expanded `TURKISH_BRAND_QUICK_DIRECTORY` featuring **Stilevs**, **Stiller**, Arçelik, Beko, Grundig, Altus, Vestel, Regal, Bosch, Siemens, Profilo, Kumtel, Arzum, Fakir, Karaca, Korkmaz, İstikbal, Bellona, Doğtaş, Yataş / Enza Home, Mondi, Silverline, Ferre, Simfer, Uğur, Bürosit, Viko, Kale, VitrA, Eczacıbaşı, and Faber-Castell.
- **Track 2 — 5-Layer Accuracy-First Barcode Lookup Waterfall (`app/api/depot/barcode-lookup/route.ts`)**:
  - Upgraded `GET /api/depot/barcode-lookup` with in-handler `getSessionFromRequest(request)` across 5 layers: Normalize & Classify → Inventory-First (`barcode_ean`, `legacy_code`, `manufacturer_article`, plus JSONB `attributes->alternate_barcodes`) → IKEA public enrichment (`tr/tr` primary → `gb/en` fallback with `3.0s` timeout and deterministic offline fallback) → GS1 Turkey (`868`/`869`) prefix intelligence → bounded `3.0s` free public provider waterfall.
- **Track 3 — Zero-SQL Secondary Barcode Linking (`app/api/depot/catalog/route.ts`)**:
  - Added `action: 'LINK_BARCODE'` to `PATCH /api/depot/catalog` gated strictly to Tiers 0–3 (`403` for Tier 4), populating `barcode_ean` if empty or merging deduplicated codes into `attributes.alternate_barcodes: string[]`.
- **Track 4 — Scanner Symbology Badges & Staging Tray Linking UX (`components/MobileBarcodeScannerModal.tsx`)**:
  - Added classification badges (`IKEA Article`, `IKEA Carton`, `GS1 TR (868/869)`, `GTIN-14 → EAN-13`), compact IKEA metadata preview card, expanded Turkish brand quick-fill chips (**Stilevs**), and staging tray **`+ Add New Item (Pre-Filled)`** + **`Link to Existing Catalog Item`** inline searchable picker.
- **Track 5 & Track 6 — Symmetric Localization, Version Sync & Headless Regression Suite (`lib/i18n.ts`, `package.json`, `scripts/verify-barcode-v324.ts`)**:
  - Added symmetric TR/EN scanner labels with clean UTF-8 Turkish diacritics, bumped version to `3.2.4` / `v3.2.4`, and added strictly typed `scripts/verify-barcode-v324.ts` verifying all 5 barcode regression suites with unconditional `finally` cleanup.




---

### Milestone v3.3.0 — Unified Purchasing Workspace, Central Catalog Duplicate Guard, Item Lifecycle History & One-Way Approval Governance (`2026-12-29`)

#### Implemented Changes
- **Track 1 — Strictly Additive SQL Migration (`supabase/migrations/20261229_purchasing_v330_lifecycle_and_governance.sql`)**:
  - Dynamically inspected `public.inventory_catalog(item_id)` via `pg_attribute`, verified `purchase_requisitions.catalog_item_id` FK (`ON DELETE SET NULL`), and added nullable Purchasing & lineage columns (`supplier_name`, `supplier_quote_currency`, `lead_time_days`, `urgency_level`, `requester_department`, `cloned_from_ticket_id`, `rejection_reason`) on `public.purchase_requisitions` plus nullable `origin_requisition_id` on `public.depot_transactions` (zero impact on Depot/Catalog columns, `has_missing_docs`, or RLS policies).
  - Created non-blocking relational & timeline indexes aligned to live column names (`live_status`, `catalog_item_id`) and added `BEFORE UPDATE` trigger `trg_prevent_rejected_requisition_reopen` (`ONE_WAY_REJECTION_LOCK`, `ERRCODE 23514`) blocking reopening of `REJECTED` requisitions.
- **Track 2 — Central Catalog Duplicate Detection & Smart Upsert Gate (`app/api/depot/catalog/route.ts`, `components/TechnicalIntakeModule.tsx`)**:
  - Added `GET /api/depot/catalog?action=check_duplicate` matching normalized `barcode_ean`, `attributes->alternate_barcodes`, `manufacturer_article`, `legacy_code`, and `item_name` + `brand`.
  - Added non-destructive `PATCH /api/depot/catalog` (`action: 'UPDATE_SUPPLIER_PARAMS'`) and inline 2-path duplicate alert in `TechnicalIntakeModule.tsx` allowing Purchasing to update existing supplier/commercial parameters without altering `item_id`, Depot balances, barcodes, or media, or register a net-new item.
- **Track 3 — Modernized Purchasing Form, Multi-Filter Ledger & Executive CSV (`components/TechnicalIntakeModule.tsx`, `components/RequisitionWorkspace.tsx`, `lib/csvExport.ts`)**:
  - Extended `TechnicalIntakeModule.tsx` with supplier name, quote currency, lead time days, urgency level, requester department, and pre-filled resubmission mode (`resubmitFrom` / `cloned_from_ticket_id`) while preserving the `v3.2.3` string-backed volume input.
  - Upgraded `RequisitionWorkspace.tsx` to an executive multi-filter Purchasing ledger (Search, Project, Domain/Category, Supplier, Status, Initiator/Approver, Date Range) with `Cloned from` lineage badges, `> €15,000 Internal Review` advisory badge, and RFC-4180 filter-aware `exportRequisitionsCsv()` (UTF-8 BOM, formula-injection guard, Tier 0–2 financial masking).
- **Track 4 — Unified Item Lifecycle History (`app/api/depot/item-history/route.ts`, `components/ItemDetailsModal.tsx`, `components/RequisitionWorkspace.tsx`)**:
  - Built read-only `GET /api/depot/item-history?item_id=...` aggregating Catalog, Purchasing Requisitions, Approvals, and Depot movements/receipts chronologically by `item_id`, surfaced inside both the Purchasing Ledger drawer and a non-intrusive timeline inside `ItemDetailsModal.tsx` (`HISTORY` tab).
- **Track 5 — RBAC-Aligned Approvals & Strict One-Way Rejection (`lib/rbac.ts`, `app/api/requisition/route.ts`, `app/api/approve/route.ts`, `app/page.tsx`)**:
  - Added `canApprovePurchaseRequisition()` authorizing **Purchasing Manager** (`PURCHASING_MANAGER` / Tier 2 `PURCHASING`) + **Tier 1 (`EXECUTIVE`)** + **Tier 0 (`SYSTEM_ADMIN`)** to approve all requisition amounts (including `> €15,000` with internal review advisory) while blocking unauthorized tiers with `403`.
  - Wired all Purchasing mutations through `/api/requisition` (`POST`/`PATCH`) and aligned `/api/approve` to live `live_status` & `requisition_approvals` columns with `409 Conflict` one-way rejection immutability and `Resubmit as New Request` cloning.
- **Track 6 — Localization, Version Bump & Verification Harness (`lib/i18n.ts`, `package.json`, `scripts/verify-purchasing-v330.ts`)**:
  - Added symmetric EN/TR labels with clean UTF-8 Turkish diacritics (`Ş, Ğ, Ü, Ö, Ç, İ, ı`), bumped version to `3.3.0` / `v3.3.0`, and authored `scripts/verify-purchasing-v330.ts` (`residualTotal: 0` cleanup).


---

### Milestone v3.3.1 — Barcode Detector Engine Upgrade (`zxing-wasm` Self-Hosted Web Worker, Center ROI Cropping & Two-Pass Damaged-Code Recovery) (`2026-12-29`)

#### Implemented Changes (Zero SQL Migration)
- **Self-Hosted `zxing-wasm` (`^3.1.7`) & Asset Sync (`package.json`, `public/wasm/zxing_reader.wasm`)**:
  - Declared `zxing-wasm` (`^3.1.7`) directly in `package.json`, added `sync:wasm` script, and synchronized `public/wasm/zxing_reader.wasm` from `node_modules/zxing-wasm/dist/reader/` (preserving strict CSP `'wasm-unsafe-eval'` + `worker-src 'self' blob:` compatibility in `next.config.ts` with zero external CDN requests).
- **Center ROI Cropping & Damaged-Code Preprocessing (`lib/barcodePreprocess.ts`)**:
  - Added `computeCenterRoi()` matching the centered `w-4/5 h-3/5` reticle, `enhanceRoiImageData()` (Rec. 709 grayscale + 2%–98% percentile contrast stretch on cropped ROI only), `flipRgbaHorizontally()` for mirrored webcams, and `normalizeZxingFormat()` preserving existing staging-tray symbology keys.
- **Dedicated Web Worker Two-Pass Decoder (`workers/barcodeDecoder.worker.ts`)**:
  - Offloaded `readBarcodes()` completely off the React main thread using zero-copy `ArrayBuffer` transfer and `prepareZXingModule` pointing to `/wasm/zxing_reader.wasm`.
  - **Pass 1 (`FAST`)**: `AllLinear` with `tryHarder: false` for fast laptop CPU frame decoding.
  - **Pass 2 (`BOOST`)**: Runs automatically every 4th empty frame or continuously via `"Damaged / Boost"` toggle (`AllLinear`, `QRCode`, `DataMatrix`, `tryHarder`, `tryRotate`, `tryDownscale`, `tryInvert`, `tryDenoise`, `returnErrors: false`, strict `isValid` filtering, ROI contrast stretch retry, and horizontal un-mirror fallback).
- **Laptop Camera UX & Still-Photo Fallback (`components/MobileBarcodeScannerModal.tsx`, `lib/i18n.ts`)**:
  - Added `workerBusyRef` backpressure guard, stale `requestId` response rejection on pause/close, clean worker termination + `track.stop()` teardown, optional continuous `focusMode` constraint attempt, `~3.5s` desktop positioning hint, **`"Damaged / Boost"`** toggle, and **`"Scan Still Photo"`** button routing sharp still images through Pass 2 (`BOOST`).
  - Added symmetric EN/TR labels with clean UTF-8 Turkish diacritics (`Ş, Ğ, Ü, Ö, Ç, İ, ı`) while leaving `barcode-lookup`, `gs1TurkeyBrands`, `LINK_BARCODE`, and database schema completely untouched.


---

### Milestone v3.3.2 — Barcode Scanner UX Polish (Auto-Adaptive Boost Engine, Ephemeral Zero-Storage Photo Decoding, Lucide Icons & Tailored Desktop/Mobile Layout) (`2026-12-29`)

#### Implemented Changes (Zero SQL & Zero Storage)
- **Auto-Adaptive Worker Escalation (`workers/barcodeDecoder.worker.ts`, `lib/barcodePreprocess.ts`)**:
  - Added `needsRoiContrastEnhancement()` (sampled Rec. 709 luminance check on the cropped ROI `<0.3ms`) so Pass 2 (`BOOST`) automatically runs `enhanceRoiImageData()` only when the ROI is dim, backlit, or low-contrast (`forceEnhancement` enabled for uploaded still photos).
  - Removed the manual `"Damaged / Boost"` toggle; `MobileBarcodeScannerModal.tsx` now auto-escalates from Pass 1 (`FAST`) to Pass 2 (`BOOST`) every 2 consecutive empty `FAST` frames.
- **Ephemeral Zero-Storage Photo Decoding (`components/MobileBarcodeScannerModal.tsx`)**:
  - Hardened `handleScanStillPhoto()` so uploaded images are decoded strictly in browser memory via `createImageBitmap()` + temporary offscreen `<canvas>` + zero-copy `ArrayBuffer` transfer to the worker, with an unconditional `finally` block calling `bitmap.close()`, resetting `tempCanvas.width = 0; tempCanvas.height = 0;`, and clearing `stillPhotoInputRef.current.value = ''`. Zero backend/Supabase Storage calls and zero image forwarding to `+ Manual Add`.
- **Lucide Icons, High-Contrast ROI & Tailored Desktop/Mobile Layouts (`components/MobileBarcodeScannerModal.tsx`, `lib/i18n.ts`)**:
  - Replaced all scanner emojis with crisp `lucide-react` icons (`ImagePlus`, `Smartphone`, `Pause`, `Play`, `Trash2`, `SwitchCamera`, `RefreshCw`, `Info`, `AlertTriangle`).
  - Upgraded the viewfinder to full-width (`w-full aspect-video`) with high-contrast corner brackets and dark exterior scrim (`shadow-[0_0_0_9999px_rgba(2,6,23,0.48)]`), tailored Desktop single-row `whitespace-nowrap` toolbar (`hidden md:flex`) vs. Mobile viewfinder-first 2-column action row (`md:hidden`), conditional `Clear Tray`, and symmetric EN/TR `Upload Photo` / `Fotoğraf Yükle` + ephemeral privacy hint (`lib/i18n.ts`).
