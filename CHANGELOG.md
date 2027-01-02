# Changelog & AI Handoff Summary — Current Version: `v1.5.8`

> **Versioning Policy (SemVer):** Every future code/bugfix release must bump `APP_VERSION` in `js/db.js` (`v1.3.1` for fixes, `v1.4.0` for new features) and document all changes under that version in `CHANGELOG.md`.

---

## `v1.5.8` — Sync Badge Label Changed to «Live»
- Replaced «Синхронизировано» with «Live» in `#sync-status-badge` (`index.html` and `js/app.js`).
- Bumped `APP_VERSION` and cache-busting `?v=1.5.8` query strings.

---

## `v1.5.7` — Sync Status Spinner & «Обновление...» Label
- Updated `#sync-status-badge` in `js/app.js` to display «Обновление...» with a spinning SVG loader icon (`animate-spin`) instead of «Сохранение...» and a static pulsing dot during sync/update operations.
- Bumped `APP_VERSION` and cache-busting `?v=1.5.7` query strings.

---

## `v1.5.6` — Role Display Shortened to «С-редактор»
- Renamed all UI role labels, status badges, toasts, and modal badges from «Супер-редактор» to «С-редактор».
- Bumped `APP_VERSION` and cache-busting `?v=1.5.6` query strings.

---

## `v1.5.5` — Responsive Desktop Nav Labels & Overflow-Free Header
- Added responsive short labels (`Свод`, `Ввод`, `Архив`, `Ревизия`, `Опции`) and `flex-wrap` inside the desktop `<nav>` so buttons never overflow their container at any desktop/tablet width (`sm`–`xl`), while keeping the mobile bottom bar unchanged.
- Changed header height to `min-h-13 sm:min-h-14` (`min-height: 46px; height: auto` in `html.compact`) so wrapped nav rows never clip.
- Bumped `APP_VERSION` and cache-busting `?v=1.5.5` query strings.

---

## `v1.5.4` — Camera Transition Fix, Zero Horizontal Overflow, Header Optimization & Faster DB Sync
- Fixed `Html5Qrcode` `"cannot transition to a new state, already under transition"` error by adding `qrScannerBusy` concurrency lock, atomic instance teardown (`_stopQrInstanceOnly()` with `getState()` check), and fixing `start()` first argument (`{ facingMode: "environment" }`).
- Eliminated horizontal page overflow (`overflow-x: clip` on `html, body`) and optimized header/top navigation buttons so all 6 tabs + sync/editor controls fit cleanly without horizontal scrolling; tightened `html.compact` vertical spacing.
- Sped up initial load & refresh: parallelized `inventories` + `inventory_items` inside `Promise.all` (for Super-Editors), deferred `html5-qrcode` (via jsDelivr) & `JsBarcode` script loading, and changed `renderAllViews()` to render only the active tab on load.
- Bumped `APP_VERSION` and cache-busting `?v=1.5.4` query strings.

---

## `v1.5.3` — IMEI-First Barcode Labels & Hardened Camera Scanner
- Switched `openPrintLabelsModal()` to encode **IMEI** in `CODE128` (falling back to `serial_number` only when IMEI is absent), with crisp unstretched SVG sizing and `IMEI ...XXXX` / `SN ...XXXX` footer.
- Hardened `openQrScanner()`: restricted to `CODE_128` and `QR_CODE` (removed noisy `CODE_39` / `EAN_13`), narrowed scan box (`260x95`), requested 1280×720 camera stream, filtered whitespace/URLs, and required 2 consistent frames for non-15-digit codes.
- Added `window.db.findEquipmentByCode(code)` so scanning an **IMEI** in Forms 2/3/4 automatically resolves to the device's `serial_number`, and batch continuous scanning places 15-digit IMEIs directly into the `imei` column.
- Bumped `APP_VERSION` and cache-busting `?v=1.5.3` query strings.

---

## `v1.5.2` — Compact Equipment Modal, Timeline-Only History & Warehouse Operator Lock
- Made `#modal-equipment-history` significantly more compact (`max-w-lg`, denser header, 3-column compact edit grid).
- Restricted `#form-equipment-card` strictly to Super-Editors (`.super-editor-only`); clicking Status or «История» always opens **timeline-only** view (`openEquipmentHistoryModal(sn, true)`), and non-super-editors always see only the timeline.
- Removed inline operator `<select>` dropdowns from the Warehouse tab (`#tab-warehouse`) so operator (`Altel` / `Kcell`) can only be changed inside the Super-Editor card modal.
- Bumped `APP_VERSION` and cache-busting `?v=1.5.2` query strings.

---

## `v1.5.1` — Dashboard Chart Fix, Full-Width Compact Forms & Cache Busting
- Fixed `renderStatusChart()` in `js/app.js` to read lowercase `altel` / `kcell` fields from `getDashboardAnalytics()` and display per-operator totals in the legend, plus explicit height (`h-[260px] sm:h-[300px] w-full`) on the canvas container in `index.html`.
- Tightened `html.compact` mode in `css/custom.css` (`max-width: 100%` on `main`, collapsed 2-column operation forms to full-width single-column without empty right-hand space, compact preview boxes).
- Bumped `APP_VERSION` and cache-busting `?v=1.5.1` query strings in `index.html`.

---

## `v1.5.0` — Subscriber Inflow, Native Pickers, Dashboard Breakdown, Super-Editor Card, Inventory, Camera Scanner & Label Printing

### 1. Inflow with Initial Status «у абонента» (Airtable Migration)
- Added dynamic `#inflow-subscriber-fields` in Form 1 (`#form-inflow`) when status «у абонента» is selected: required `current_account_number`, `order_date` (`<input type="date">`, defaults to today), and optional 8-digit `current_order_number` (`/^[1-9]\d{7}$/`).
- In Batch mode, added per-row `account_number` and `order_date` inputs and 4-column paste parsing (`SN; IMEI; Лицевой_счет; Дата_заказа`). Saved to both `equipment` and `movements`.

### 2. Native Datetime Pickers in Issue & Return Forms
- Replaced manual text datetime inputs in Form 2 (`#issue-datetime`) and Form 4 (`#return-datetime`) with native `<input type="datetime-local">` pickers (`.input-now-datetime-local`, auto-filled with current local time) and iOS Safari CSS normalization.

### 3. Dashboard Optimization (Issue #4)
- Filtered `employeeHoldings` to show only active employees currently holding `> 0` items.
- Replaced the status doughnut chart with a horizontal stacked bar chart (`warehouseTypeOperatorBreakdown`) showing warehouse stock (`«на складе»`) per `equipment_types` split by `Altel`, `Kcell`, and `Без оператора`.

### 4. Equipment Card Modal & Super-Editor Permissions
- Stored `editor_is_super` in `sessionStorage` (`isSuperEditorMode()`) and toggled `body.super-editor-enabled`.
- Made `serial_number` clickable on Warehouse (desktop table & mobile cards) to open `#modal-equipment-history`.
- Added full equipment card fields (`#form-equipment-card`): read-only for viewers and normal editors, editable with audit movement logging (`updateEquipmentFull()`) for super-editors only.

### 5. Inventory Module (`#tab-inventory`, Super-Editor Only)
- Added `#tab-inventory` navigation and workspace strictly hidden (`body:not(.super-editor-enabled) .super-editor-only`) from everyone except super-editors.
- Supports creating multiple revisions (`inventories` + snapshot `inventory_items` excluding written-off / full-transfer items), progress bar, filters (`Все`, `Не проверенные`, `Расхождения`, `Без проверки документов`), search + camera scan, `docs_checked`, `Всё ОК` (updates `equipment.last_inventoried_at`), `Расхождение` with quick-tag comment buttons, opening the equipment card, and completing revisions.

### 6. Camera Barcode Scanner (`html5-qrcode@2.3.8`)
- Added camera barcode scanning (`facingMode: "environment"`, `CODE_128`, `CODE_39`, `EAN_13`, `QR_CODE`) with audio/vibration feedback and guaranteed `stop()` on close for Warehouse search, Form 1 (single & continuous batch scan), Form 2/3/4 SN fields, and Inventory search.

### 7. Barcode Label Generation & Printing (`JsBarcode@3.11.6`)
- Added `#modal-print-labels` and `@media print` CSS for Code 128 barcode labels (full `serial_number` encoded, 3 lines below: `...last4`, short model name, `received_date`).
- Accessible from the Equipment Card modal, Form 4 Return success banner (`#return-print-banner`), and Inventory (single-item & bulk sheet print).

---

## `v1.4.0` — Date Picker for Install, 8-Digit Order Validation, Clickable Header Banner & Compact Mode
- Changed Install form (`#install-datetime`) from text datetime to a native calendar `<input type="date">` (`input-today-date`, date-only without time).
- Updated order number validation across `js/db.js`, `js/app.js`, and `index.html` from 9 digits to strictly **8 digits** not starting with `0` (`/^[1-9]\d{7}$/`).
- Made the header logo/title banner clickable (`switchMainTab('tab-dashboard')`) to navigate directly to the Dashboard.
- Added **Compact Mode** (`Обычная` / `Компактная`) in `#tab-settings`, persisted locally in `localStorage` (`ui_density`) and applied via `html.compact` in `css/custom.css`.

---

## `v1.3.2` — Live Sync Pulse, 60s Background Sync & Dark Theme KPI Fix
- Added a pulsing Live indicator (`animate-ping`) on `#sync-status-badge` when synchronized.
- Added silent 60-second background sync (`silentBackgroundSync()`) that refreshes Supabase data when the tab is visible without resetting or interrupting active form inputs.
- Fixed the «У абонентов» KPI card background gradient in dark mode (`html.dark .bg-gradient-to-br { background-image: none !important; }`).

---

## `v1.3.1` — Editor Dropdown Select & Safari Cache/Theme Fix
- Replaced `#input-editor-name` text input + datalist with a `<select id="input-editor-name">` dropdown populated from active `editors`.
- Added `?v=1.3.1` cache-busting query strings on `css/custom.css`, `js/db.js`, and `js/app.js` in `index.html` so Safari loads fresh JS/CSS immediately (fixing theme toggle and batch mode toggle in Safari), plus explicit `addEventListener` bindings for `#btn-theme-light` / `#btn-theme-dark` and `!important` on `html.dark body`.

---

## `v1.3.0` — Personal Editor Auth, Batch Inflow, Operator, Pagination, Theme & Offline Protection

### 1. Personal Editor Auth (`editors` table) & Movement Author (`created_by`)
- Replaced shared PIN modal with **Editor Login** (`#modal-editor-pin`): Name (`#input-editor-name` + `#datalist-editors` without exposing PINs) + 4-digit PIN (`#input-editor-pin`).
- Validates against `editors` (`is_active = true`, case-insensitive trimmed `name` + `pin`), stores `editor_pin` and `editor_name` in `sessionStorage`.
- Header displays `Редактор: <Name>` (`#header-editor-name`) next to the lock button.
- Every `movements` insert automatically populates `created_by` with `editor_name`; `#tab-movements` displays **«Кем проведено»** in both desktop table and mobile cards.

### 2. Single & Batch Equipment Inflow
- Form 1 (`#form-inflow`) now has a mode switcher: **«Поштучно»** vs **«Массово (партией)»** (`#btn-inflow-mode-single` / `#btn-inflow-mode-batch`).
- Batch mode shares Model, Operator, Warehouse, Date, Receipt Doc Number/Date, Status, Track & Trace, and Notes, with a dynamic `(SN, IMEI)` row table (`#inflow-batch-rows`) + multiline paste parser (`#inflow-batch-paste`, supporting `;`, Tab, or space) and live item counter (`#inflow-batch-count`).
- Validates against empty SNs, in-batch duplicates, and existing DB SNs, then executes batch inserts into `equipment` and `movements` via `addEquipmentBatch()`.

### 3. Telecom Operator (`Altel` / `Kcell`)
- Added optional `operator` (`Не указан` / `Altel` / `Kcell`) in Form 1 (`#inflow-operator`).
- Displayed as a badge on Warehouse (`#tab-warehouse`), with inline `<select>` editing in Editor Mode (`changeEquipmentOperator()`).

### 4. Warehouse Sorting & Receipt Act Filtering
- Added `#sort-warehouse` (`newest` by `received_date` DESC / `updated_at` DESC).
- Text search includes `receipt_doc_number` and `operator`; added dedicated `#filter-warehouse-doc` dropdown populated from unique `receipt_doc_number` values.

### 5. Warehouse Pagination & Fixed-Width Movements Table
- Warehouse (`#tab-warehouse`) now paginates (`20` / `50` / `100` per page, default `50`) with `#warehouse-page-info` and page navigation buttons, resetting to page 1 on filter/search changes.
- Desktop Movements table (`#tab-movements`) uses `table-fixed w-full`, compact `px-2 py-2 text-xs` cells, and `break-words` so it fits within desktop width with zero horizontal scroll.

### 6. Clickable Dashboard KPI Cards
- KPI cards («На складе», «У сотрудников», «Поиск / ДЗ», «Списано») navigate to `#tab-warehouse` and preset `#filter-warehouse-status` (including `__search_dz__` for both «к поиску» and «ДЗ»).

### 7. Quick «Оформить установку» Action from Warehouse
- Items with status `выдано сотруднику` show an **«Оформить установку»** button in Editor Mode (`startInstallFromWarehouse()`), switching to Form 3 and prefilling `serial_number`, `current_employee_id`, `current_account_number`, and `current_order_number`.

### 8. Header Cleanup & Navigation Rename
- Removed the «Бэкап» button from `<header>` (JSON backup/restore remains in Settings).
- Renamed «Справочники» to **«Настройки»** (`#tab-settings`).

### 9. Light / Dark UI Theme
- Added **«Оформление (Тема интерфейса)»** card in `#tab-settings` (available to all users), persisted locally in `localStorage` (`ui_theme`), applied immediately via `html.dark` and `css/custom.css`.

### 10. Favicon & App Versioning (`APP_VERSION`)
- Added inline SVG data-URI favicon in `index.html`.
- Added `APP_VERSION = 'v1.3.0'` in `js/db.js` / `js/app.js`, displayed under **«Учет оборудования»** in the header (`#app-version-badge`).

### 11. Network Loss Protection & Form Draft Auto-Save
- Submit buttons lock during Supabase requests (`Сохранение...`), and form fields are never cleared on error.
- Network errors (`Failed to fetch` / `offline`) switch `#sync-status-badge` to **«Ошибка сети»** and show an explicit warning without losing entered data.
- Added `offline` / `online` browser event listeners and auto-save draft (`localStorage` key `draft_inflow_form`) for Form 1 with a restore banner (`#inflow-draft-banner`) and clear button.

---

## Earlier History (Pre-`v1.3.0`)
- Migrated from `localStorage` / Python `server.py` to static frontend + **Supabase PostgreSQL** (`statuses`, `equipment_types`, `employees`, `equipment`, `movements`, `meta`).
- Added `warehouse_name`, `receipt_doc_number`, `receipt_doc_date`, `in_track_trace`, `from_location`/`to_location` route logging, and `"полная передача"` workflow.
- Fixed iOS Safari `<input type="date">` overflow and added responsive mobile card views (`sm:hidden`).
