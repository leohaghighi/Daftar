// src/db.js
// The ONLY file that talks to the database. Plain standard SQL with "?" parameters.
// To move the backend to another host later, only this file needs a new implementation.
// Every function receives the D1 binding (env.DB) as its first argument.

export async function countUsers(db) {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
  return row ? row.n : 0;
}

// Creates the first (and only) user. Returns true if created, false if a user already exists.
export async function createFirstUser(db, u) {
  const res = await db
    .prepare(
      "INSERT INTO users (username, password_hash, password_salt, password_iterations, created_at) " +
        "SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)"
    )
    .bind(u.username, u.hash, u.salt, u.iterations, u.now)
    .run();
  return res.meta.changes === 1;
}

export async function getUserByUsername(db, username) {
  return await db
    .prepare(
      "SELECT id, username, password_hash, password_salt, password_iterations FROM users WHERE username = ?"
    )
    .bind(username)
    .first();
}

export async function getUserById(db, id) {
  return await db
    .prepare(
      "SELECT id, username, password_hash, password_salt, password_iterations FROM users WHERE id = ?"
    )
    .bind(id)
    .first();
}

export async function updateUserPassword(db, id, u) {
  await db
    .prepare(
      "UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ? WHERE id = ?"
    )
    .bind(u.hash, u.salt, u.iterations, id)
    .run();
}

export async function createSession(db, tokenHash, userId, now, expiresAt) {
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(tokenHash, userId, now, expiresAt)
    .run();
}

// Returns { user_id, username } or null if the session does not exist or has expired.
export async function getSessionUser(db, tokenHash, now) {
  return await db
    .prepare(
      "SELECT u.id AS user_id, u.username AS username FROM sessions s " +
        "JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
    )
    .bind(tokenHash, now)
    .first();
}

export async function deleteSession(db, tokenHash) {
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
}

// Logs a user out everywhere except the session with keepTokenHash (null keeps none).
export async function deleteOtherSessions(db, userId, keepTokenHash) {
  await db
    .prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?")
    .bind(userId, keepTokenHash)
    .run();
}

export async function deleteExpiredSessions(db, now) {
  await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now).run();
}

export async function recordLoginFailure(db, ip, now) {
  await db.prepare("INSERT INTO login_attempts (ip, created_at) VALUES (?, ?)").bind(ip, now).run();
}

export async function countRecentLoginFailures(db, ip, since) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND created_at > ?")
    .bind(ip, since)
    .first();
  return row ? row.n : 0;
}

export async function clearLoginFailures(db, ip) {
  await db.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
}

export async function deleteOldLoginFailures(db, before) {
  await db.prepare("DELETE FROM login_attempts WHERE created_at <= ?").bind(before).run();
}

// ---------------------------------------------------------------------------
// Products and variants
// ---------------------------------------------------------------------------

const PRODUCT_COLUMNS =
  "id, name, kind, unit, default_sale_price, default_purchase_price, note, active, usd_price_cents, created_at";

export async function insertProduct(db, p) {
  const res = await db
    .prepare(
      "INSERT INTO products (name, kind, unit, default_sale_price, default_purchase_price, note, active, created_at, updated_at, usd_price_cents) " +
        "VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)"
    )
    .bind(p.name, p.kind, p.unit, p.salePrice, p.purchasePrice, p.note, p.now, p.now, p.usdPriceCents ?? null)
    .run();
  return res.meta.last_row_id;
}

export async function updateProduct(db, id, p) {
  await db
    .prepare(
      "UPDATE products SET name = ?, kind = ?, unit = ?, default_sale_price = ?, " +
        "default_purchase_price = ?, note = ?, usd_price_cents = ?, updated_at = ? WHERE id = ?"
    )
    .bind(p.name, p.kind, p.unit, p.salePrice, p.purchasePrice, p.note, p.usdPriceCents ?? null, p.now, id)
    .run();
}

export async function setProductActive(db, id, active, now) {
  await db
    .prepare("UPDATE products SET active = ?, updated_at = ? WHERE id = ?")
    .bind(active ? 1 : 0, now, id)
    .run();
}

export async function getProduct(db, id) {
  return await db
    .prepare("SELECT " + PRODUCT_COLUMNS + " FROM products WHERE id = ?")
    .bind(id)
    .first();
}

// filters: { q, kind, includeArchived }. "q" must already be LIKE-escaped.
export async function listProducts(db, filters) {
  const where = [];
  const args = [];
  if (!filters.includeArchived) where.push("active = 1");
  if (filters.kind) {
    where.push("kind = ?");
    args.push(filters.kind);
  }
  if (filters.q) {
    where.push("name LIKE ? ESCAPE '\\'");
    args.push("%" + filters.q + "%");
  }
  const sql =
    "SELECT " +
    PRODUCT_COLUMNS +
    " FROM products" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY name";
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

// All variants (optionally only those of active products), for grouping in code.
export async function listVariants(db, includeArchivedProducts) {
  const sql =
    "SELECT v.id AS id, v.product_id AS product_id, v.name AS name, v.active AS active " +
    "FROM variants v JOIN products p ON p.id = v.product_id" +
    (includeArchivedProducts ? "" : " WHERE p.active = 1") +
    " ORDER BY v.id";
  const res = await db.prepare(sql).all();
  return res.results;
}

export async function getVariantsOfProduct(db, productId) {
  const res = await db
    .prepare("SELECT id, product_id, name, active FROM variants WHERE product_id = ? ORDER BY id")
    .bind(productId)
    .all();
  return res.results;
}

export async function insertVariant(db, productId, name, active, now) {
  await db
    .prepare("INSERT INTO variants (product_id, name, active, created_at) VALUES (?, ?, ?, ?)")
    .bind(productId, name, active ? 1 : 0, now)
    .run();
}

export async function updateVariant(db, id, name, active) {
  await db
    .prepare("UPDATE variants SET name = ?, active = ? WHERE id = ?")
    .bind(name, active ? 1 : 0, id)
    .run();
}

export async function setVariantActive(db, id, active) {
  await db.prepare("UPDATE variants SET active = ? WHERE id = ?").bind(active ? 1 : 0, id).run();
}

// ---------------------------------------------------------------------------
// Price history and bulk sale price updates
// ---------------------------------------------------------------------------

export async function insertPriceHistory(db, h) {
  await db
    .prepare(
      "INSERT INTO price_history (product_id, old_price, new_price, change_date, note, batch_id, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(h.productId, h.oldPrice, h.newPrice, h.changeDate, h.note, h.batchId, h.now)
    .run();
}

export async function listPriceHistory(db, productId, limit = 50) {
  const res = await db
    .prepare(
      "SELECT id, product_id, old_price, new_price, change_date, note, batch_id, created_at " +
        "FROM price_history WHERE product_id = ? ORDER BY id DESC LIMIT ?"
    )
    .bind(productId, limit)
    .all();
  return res.results;
}

export async function getProductsByIds(db, ids) {
  if (ids.length === 0) return [];
  const res = await db
    .prepare(
      "SELECT id, kind, active, default_sale_price FROM products " +
        "WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(?))"
    )
    .bind(JSON.stringify(ids))
    .all();
  return res.results;
}

// updates: [{ id, oldPrice, newPrice }]
export async function applyBulkPriceChange(db, updates, changeDate, note, batchId, now) {
  if (updates.length === 0) return;
  const payload = JSON.stringify(updates);
  await db.batch([
    db
      .prepare(
        "UPDATE products SET default_sale_price = COALESCE(" +
          "(SELECT CAST(json_extract(j.value, '$.newPrice') AS INTEGER) FROM json_each(?) AS j " +
          "WHERE CAST(json_extract(j.value, '$.id') AS INTEGER) = products.id), default_sale_price), " +
          "updated_at = ? " +
          "WHERE id IN (SELECT CAST(json_extract(j.value, '$.id') AS INTEGER) FROM json_each(?) AS j)"
      )
      .bind(payload, now, payload),
    db
      .prepare(
        "INSERT INTO price_history (product_id, old_price, new_price, change_date, note, batch_id, created_at) " +
          "SELECT CAST(json_extract(value, '$.id') AS INTEGER), " +
          "CAST(json_extract(value, '$.oldPrice') AS INTEGER), " +
          "CAST(json_extract(value, '$.newPrice') AS INTEGER), ?, ?, ?, ? FROM json_each(?)"
      )
      .bind(changeDate, note, batchId, now, payload),
  ]);
}

// ---------------------------------------------------------------------------
// Parties (customers and suppliers)
// ---------------------------------------------------------------------------

const PARTY_COLUMNS =
  "id, name, is_customer, is_supplier, phone, national_id, address, note, active, opening_balance";

export async function insertParty(db, p) {
  const res = await db
    .prepare(
      "INSERT INTO parties (name, is_customer, is_supplier, phone, national_id, address, note, active, opening_balance, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)"
    )
    .bind(p.name, p.isCustomer, p.isSupplier, p.phone, p.nationalId, p.address, p.note, p.openingBalance, p.now, p.now)
    .run();
  return res.meta.last_row_id;
}

export async function updateParty(db, id, p) {
  await db
    .prepare(
      "UPDATE parties SET name = ?, is_customer = ?, is_supplier = ?, phone = ?, national_id = ?, " +
        "address = ?, note = ?, opening_balance = ?, updated_at = ? WHERE id = ?"
    )
    .bind(p.name, p.isCustomer, p.isSupplier, p.phone, p.nationalId, p.address, p.note, p.openingBalance, p.now, id)
    .run();
}

export async function setPartyActive(db, id, active, now) {
  await db
    .prepare("UPDATE parties SET active = ?, updated_at = ? WHERE id = ?")
    .bind(active ? 1 : 0, now, id)
    .run();
}

export async function getParty(db, id) {
  return await db
    .prepare("SELECT " + PARTY_COLUMNS + " FROM parties WHERE id = ?")
    .bind(id)
    .first();
}

// filters: { q (LIKE-escaped), role: "customer" | "supplier" | "", includeArchived }
export async function listParties(db, filters) {
  const where = [];
  const args = [];
  if (!filters.includeArchived) where.push("active = 1");
  if (filters.role === "customer") where.push("is_customer = 1");
  if (filters.role === "supplier") where.push("is_supplier = 1");
  if (filters.q) {
    where.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
    args.push("%" + filters.q + "%", "%" + filters.q + "%");
  }
  const sql =
    "SELECT " +
    PARTY_COLUMNS +
    " FROM parties" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY name";
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

// ---------------------------------------------------------------------------
// Invoices, invoice items and stock movements
// ---------------------------------------------------------------------------

export async function nextInvoiceNumber(db, type, fiscalYear) {
  const row = await db
    .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM invoices WHERE type = ? AND fiscal_year = ?")
    .bind(type, fiscalYear)
    .first();
  return row.n;
}

// Variants with the product data needed to validate and snapshot invoice lines.
// "variantIds" must be a short list (D1 allows at most 100 parameters per query).
export async function getVariantsForInvoice(db, variantIds) {
  if (variantIds.length === 0) return [];
  const marks = variantIds.map(() => "?").join(", ");
  const res = await db
    .prepare(
      "SELECT v.id AS variant_id, v.name AS variant_name, v.active AS variant_active, " +
        "p.id AS product_id, p.name AS product_name, p.unit AS unit, p.kind AS kind, p.active AS product_active " +
        "FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id IN (" + marks + ")"
    )
    .bind(...variantIds)
    .all();
  return res.results;
}

// Creates an invoice, its lines and its stock movements in ONE atomic batch.
// header: { type, fiscalYear, number, partyId, date, subtotal, discount, discountPercentMilli (or null),
//           vatPercent, vat, total, note, now }
// items: [{ variantId, productName, variantName, unit, qtyMilli, unitPrice, lineTotal }]
// stockSign: +1 (purchase: stock goes up) or -1 (sale: stock goes down)
// Returns the new invoice id.
export async function createInvoice(db, header, items, stockSign) {
  const h = header;
  const key = [h.type, h.fiscalYear, h.number];
  const statements = [];

  statements.push(
    db
      .prepare(
        "INSERT INTO invoices (type, fiscal_year, number, party_id, invoice_date, subtotal, discount, " +
          "discount_percent_milli, vat_percent, vat, total, note, private_note, show_balance, status, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)"
      )
      .bind(h.type, h.fiscalYear, h.number, h.partyId, h.date, h.subtotal, h.discount,
        h.discountPercentMilli, h.vatPercent, h.vat, h.total, h.note, h.privateNote || "", h.showBalance, h.now)
  );

  for (const it of items) {
    statements.push(
      db
        .prepare(
          "INSERT INTO invoice_items (invoice_id, variant_id, product_name, variant_name, unit, qty_milli, unit_price, item_discount, item_discount_percent_milli, line_total, note) " +
            "SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM invoices WHERE type = ? AND fiscal_year = ? AND number = ?"
        )
        .bind(it.variantId, it.productName, it.variantName, it.unit, it.qtyMilli, it.unitPrice, it.discount || 0, it.discountPercentMilli ?? null, it.lineTotal, it.note || "", ...key)
    );
    statements.push(
      db
        .prepare(
          "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
            "SELECT ?, ?, ?, id, ?, '', ? FROM invoices WHERE type = ? AND fiscal_year = ? AND number = ?"
        )
        .bind(it.variantId, stockSign * it.qtyMilli, h.type, h.date, h.now, ...key)
    );
  }

  await db.batch(statements);
  const row = await db
    .prepare("SELECT id FROM invoices WHERE type = ? AND fiscal_year = ? AND number = ?")
    .bind(...key)
    .first();
  return row.id;
}

const INVOICE_SELECT =
  "SELECT i.id AS id, i.type AS type, i.fiscal_year AS fiscal_year, i.number AS number, " +
  "i.party_id AS party_id, p.name AS party_name, p.phone AS party_phone, " +
  "p.address AS party_address, p.national_id AS party_national_id, " +
  "p.active AS party_active, i.invoice_date AS invoice_date, " +
  "i.subtotal AS subtotal, i.discount AS discount, i.discount_percent_milli AS discount_percent_milli, " +
  "i.vat_percent AS vat_percent, i.vat AS vat, " +
  "i.total AS total, i.note AS note, i.private_note AS private_note, i.status AS status, i.voided_at AS voided_at, " +
  "i.edited_at AS edited_at, i.show_balance AS show_balance, i.shipped AS shipped, i.created_at AS created_at " +
  "FROM invoices i LEFT JOIN parties p ON p.id = i.party_id";

export async function getInvoice(db, id) {
  return await db.prepare(INVOICE_SELECT + " WHERE i.id = ?").bind(id).first();
}

export async function getInvoiceItems(db, invoiceId) {
  const res = await db
    .prepare(
      "SELECT id, variant_id, product_name, variant_name, unit, qty_milli, unit_price, item_discount, item_discount_percent_milli, line_total, note " +
        "FROM invoice_items WHERE invoice_id = ? ORDER BY id"
    )
    .bind(invoiceId)
    .all();
  return res.results;
}

// filters: { type, status, fiscalYear, limit, offset }
export async function listInvoices(db, filters) {
  const where = [];
  const args = [];
  if (filters.type) {
    where.push("i.type = ?");
    args.push(filters.type);
  }
  if (filters.status) {
    where.push("i.status = ?");
    args.push(filters.status);
  }
  if (filters.fiscalYear) {
    where.push("i.fiscal_year = ?");
    args.push(filters.fiscalYear);
  }
  // Each row also carries "paid": the total of its ACTIVE linked payments (for the "paid" tag).
  const sql =
    INVOICE_SELECT.replace(
      /^SELECT /,
      "SELECT (SELECT COALESCE(SUM(y.amount), 0) FROM payments y WHERE y.invoice_id = i.id AND y.status = 'active') AS paid, "
    ) +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY i.invoice_date DESC, i.created_at DESC, i.id DESC LIMIT ? OFFSET ?";
  args.push(filters.limit, filters.offset || 0);
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

export async function listInvoiceYears(db, type) {
  const sql = type
    ? "SELECT DISTINCT fiscal_year FROM invoices WHERE type = ? ORDER BY fiscal_year DESC"
    : "SELECT DISTINCT fiscal_year FROM invoices ORDER BY fiscal_year DESC";
  const stmt = type ? db.prepare(sql).bind(type) : db.prepare(sql);
  const res = await stmt.all();
  return res.results.map((r) => r.fiscal_year);
}

// Marks an invoice as void and reverses ALL of its stock effect, atomically.
// The reversal is the NET sum of every movement of this invoice per variant (original
// movements plus any 'edit_sale' corrections), so it is right even after edits.
export async function setInvoiceShipped(db, id, shipped) {
  await db
    .prepare("UPDATE invoices SET shipped = ? WHERE id = ? AND type = 'sale' AND status = 'active'")
    .bind(shipped ? 1 : 0, id)
    .run();
}

export async function markAllSaleInvoicesShipped(db) {
  const res = await db
    .prepare("UPDATE invoices SET shipped = 1 WHERE type = 'sale' AND status = 'active' AND shipped = 0")
    .run();
  return res.meta?.changes || 0;
}

export async function voidInvoice(db, invoice, today, now) {
  const reason = invoice.type === "purchase" ? "void_purchase" : "void_sale";
  await db.batch([
    db
      .prepare("UPDATE invoices SET status = 'void', voided_at = ? WHERE id = ? AND status = 'active'")
      .bind(now, invoice.id),
    db
      .prepare(
        "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
          "SELECT variant_id, -SUM(qty_milli), ?, invoice_id, ?, '', ? FROM stock_movements " +
          "WHERE invoice_id = ? GROUP BY variant_id, invoice_id HAVING SUM(qty_milli) != 0"
      )
      .bind(reason, today, now, invoice.id),
  ]);
}

// Replaces the content of an ACTIVE invoice (header, lines) and corrects stock, atomically.
// header: { partyId, date, subtotal, discount, discountPercentMilli, vatPercent, vat, total, note, now }
// items: same shape as in createInvoice
// stockDeltas: [{ variantId, qtyMilli }] signed stock corrections (+ adds stock, - removes stock),
//   already computed as (old lines) minus (new lines); written with reason 'edit_sale'.
// movementDate: ISO date used for the correction movements.
export async function updateInvoice(db, invoiceId, header, items, stockDeltas, movementDate) {
  const h = header;
  const statements = [];
  statements.push(
    db
      .prepare(
        "UPDATE invoices SET party_id = ?, invoice_date = ?, subtotal = ?, discount = ?, " +
          "discount_percent_milli = ?, vat_percent = ?, vat = ?, total = ?, note = ?, private_note = ?, show_balance = ?, edited_at = ? " +
          "WHERE id = ? AND status = 'active'"
      )
      .bind(h.partyId, h.date, h.subtotal, h.discount, h.discountPercentMilli, h.vatPercent,
        h.vat, h.total, h.note, h.privateNote || "", h.showBalance, h.now, invoiceId)
  );
  statements.push(db.prepare("DELETE FROM invoice_items WHERE invoice_id = ?").bind(invoiceId));
  for (const it of items) {
    statements.push(
      db
        .prepare(
          "INSERT INTO invoice_items (invoice_id, variant_id, product_name, variant_name, unit, qty_milli, unit_price, item_discount, item_discount_percent_milli, line_total, note) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(invoiceId, it.variantId, it.productName, it.variantName, it.unit, it.qtyMilli, it.unitPrice, it.discount || 0, it.discountPercentMilli ?? null, it.lineTotal, it.note || "")
    );
  }
  for (const d of stockDeltas) {
    statements.push(
      db
        .prepare(
          "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
            "VALUES (?, ?, 'edit_sale', ?, ?, '', ?)"
        )
        .bind(d.variantId, d.qtyMilli, invoiceId, movementDate, h.now)
    );
  }
  await db.batch(statements);
}

// ---------------------------------------------------------------------------
// Sales returns
// ---------------------------------------------------------------------------

export async function nextReturnNumber(db, fiscalYear) {
  const row = await db
    .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM returns WHERE fiscal_year = ?")
    .bind(fiscalYear)
    .first();
  return row.n;
}

export async function createReturn(db, header, items) {
  const h = header;
  const statements = [];
  statements.push(
    db
      .prepare(
        "INSERT INTO returns (fiscal_year, number, party_id, return_date, total, note, private_note, status, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)"
      )
      .bind(h.fiscalYear, h.number, h.partyId, h.date, h.total, h.note, h.privateNote || "", h.now)
  );
  for (const it of items) {
    statements.push(
      db
        .prepare(
          "INSERT INTO return_items (return_id, variant_id, product_name, variant_name, unit, qty_milli, unit_price, condition, credit_customer, line_total, note) " +
            "SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM returns WHERE fiscal_year = ? AND number = ?"
        )
        .bind(it.variantId, it.productName, it.variantName, it.unit, it.qtyMilli, it.unitPrice, it.condition, it.creditCustomer, it.lineTotal, it.note || "", h.fiscalYear, h.number)
    );
    if (it.condition === "healthy") {
      statements.push(
        db
          .prepare(
            "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, return_id, movement_date, note, created_at) " +
              "SELECT ?, ?, 'return', NULL, id, ?, '', ? FROM returns WHERE fiscal_year = ? AND number = ?"
          )
          .bind(it.variantId, it.qtyMilli, h.date, h.now, h.fiscalYear, h.number)
      );
    }
  }
  await db.batch(statements);
  const row = await db
    .prepare("SELECT id FROM returns WHERE fiscal_year = ? AND number = ?")
    .bind(h.fiscalYear, h.number)
    .first();
  return row.id;
}

const RETURN_SELECT =
  "SELECT r.id AS id, r.fiscal_year AS fiscal_year, r.number AS number, r.party_id AS party_id, " +
  "p.name AS party_name, p.phone AS party_phone, p.address AS party_address, " +
  "p.national_id AS party_national_id, p.active AS party_active, r.return_date AS return_date, " +
  "r.total AS total, r.note AS note, r.private_note AS private_note, r.status AS status, r.voided_at AS voided_at, r.created_at AS created_at " +
  "FROM returns r JOIN parties p ON p.id = r.party_id";

export async function getReturn(db, id) {
  return await db.prepare(RETURN_SELECT + " WHERE r.id = ?").bind(id).first();
}

export async function getReturnItems(db, returnId) {
  const res = await db
    .prepare(
      "SELECT id, variant_id, product_name, variant_name, unit, qty_milli, unit_price, condition, credit_customer, line_total, note " +
        "FROM return_items WHERE return_id = ? ORDER BY id"
    )
    .bind(returnId)
    .all();
  return res.results;
}

export async function listReturns(db, filters) {
  const where = [];
  const args = [];
  if (filters.status) {
    where.push("r.status = ?");
    args.push(filters.status);
  }
  if (filters.fiscalYear) {
    where.push("r.fiscal_year = ?");
    args.push(filters.fiscalYear);
  }
  const sql =
    RETURN_SELECT +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY r.return_date DESC, r.created_at DESC, r.id DESC LIMIT ? OFFSET ?";
  args.push(filters.limit, filters.offset || 0);
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

export async function listReturnYears(db) {
  const res = await db.prepare("SELECT DISTINCT fiscal_year FROM returns ORDER BY fiscal_year DESC").all();
  return res.results.map((r) => r.fiscal_year);
}

export async function voidReturn(db, ret, today, now) {
  await db.batch([
    db
      .prepare("UPDATE returns SET status = 'void', voided_at = ? WHERE id = ? AND status = 'active'")
      .bind(now, ret.id),
    db
      .prepare(
        "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, return_id, movement_date, note, created_at) " +
          "SELECT variant_id, -SUM(qty_milli), 'void_return', NULL, return_id, ?, '', ? FROM stock_movements " +
          "WHERE return_id = ? GROUP BY variant_id, return_id HAVING SUM(qty_milli) != 0"
      )
      .bind(today, now, ret.id),
  ]);
}

export async function getCustomerReturnHistory(db, partyId) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT ii.variant_id, ii.qty_milli, ii.unit_price, i.subtotal, i.discount, i.vat_percent " +
          "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
          "WHERE i.party_id = ? AND i.type = 'sale' AND i.status = 'active' " +
          "ORDER BY i.invoice_date DESC, i.id DESC, ii.id DESC"
      )
      .bind(partyId),
    db
      .prepare(
        "SELECT ri.variant_id, SUM(ri.qty_milli) AS returned_qty_milli " +
          "FROM return_items ri JOIN returns r ON r.id = ri.return_id " +
          "WHERE r.party_id = ? AND r.status = 'active' " +
          "GROUP BY ri.variant_id"
      )
      .bind(partyId),
  ]);
  return { saleRows: results[0].results, returnedRows: results[1].results };
}

// ---------------------------------------------------------------------------
// Stock (computed from movements)
// ---------------------------------------------------------------------------

// Current stock of every variant that has at least one movement: [{ variant_id, qty_milli }]
export async function getStockByVariant(db) {
  const res = await db
    .prepare("SELECT variant_id, SUM(qty_milli) AS qty_milli FROM stock_movements GROUP BY variant_id")
    .all();
  return res.results;
}

// Current stock of one variant (0 if it never had a movement).
export async function getVariantStock(db, variantId) {
  const row = await db
    .prepare("SELECT COALESCE(SUM(qty_milli), 0) AS qty_milli FROM stock_movements WHERE variant_id = ?")
    .bind(variantId)
    .first();
  return row ? row.qty_milli : 0;
}

// Which of the given variants currently have a stock that is not zero? Returns their ids.
// "variantIds" must be a short list (D1 allows at most 100 parameters per query).
export async function getNonZeroStockVariantIds(db, variantIds) {
  if (variantIds.length === 0) return [];
  const marks = variantIds.map(() => "?").join(", ");
  const res = await db
    .prepare(
      "SELECT variant_id FROM stock_movements WHERE variant_id IN (" + marks + ") " +
        "GROUP BY variant_id HAVING SUM(qty_milli) != 0"
    )
    .bind(...variantIds)
    .all();
  return res.results.map((r) => r.variant_id);
}

// Same question for all variants of one product.
export async function productHasStock(db, productId) {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM (SELECT variant_id FROM stock_movements " +
        "WHERE variant_id IN (SELECT id FROM variants WHERE product_id = ?) " +
        "GROUP BY variant_id HAVING SUM(qty_milli) != 0)"
    )
    .bind(productId)
    .first();
  return !!row && row.n > 0;
}

// Manual stock correction ("adjustment"): one movement with a signed quantity.
export async function insertAdjustment(db, variantId, qtyMilli, date, note, now) {
  await db
    .prepare(
      "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
        "VALUES (?, ?, 'adjustment', NULL, ?, ?, ?)"
    )
    .bind(variantId, qtyMilli, date, note, now)
    .run();
}

// Validates an increase-stock form against active variants and adds all movements atomically.
export async function getVariantsForStockIncrease(db, variantIds) {
  if (variantIds.length === 0) return [];
  const marks = variantIds.map(() => "?").join(", ");
  const res = await db.prepare(
    "SELECT v.id, v.active AS variant_active, p.active AS product_active " +
    "FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id IN (" + marks + ")"
  ).bind(...variantIds).all();
  return res.results;
}

export async function insertStockIncreases(db, items, date, note, now) {
  const statements = items.map((item) => db.prepare(
    "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
    "VALUES (?, ?, 'increase', NULL, ?, ?, ?)"
  ).bind(item.variantId, item.qtyMilli, date, note, now));
  if (statements.length) await db.batch(statements);
}

// Variant with its product (for the stock detail screen). Returns null if it does not exist.
export async function getVariantInfo(db, variantId) {
  return await db
    .prepare(
      "SELECT v.id AS variant_id, v.name AS variant_name, v.active AS variant_active, " +
        "p.id AS product_id, p.name AS product_name, p.unit AS unit, p.kind AS kind, p.active AS product_active " +
        "FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?"
    )
    .bind(variantId)
    .first();
}

// Newest movements of one variant, with the invoice they belong to (if any).
export async function listMovements(db, variantId, limit) {
  const res = await db
    .prepare(
      "SELECT m.id AS id, m.qty_milli AS qty_milli, m.reason AS reason, m.invoice_id AS invoice_id, " +
        "m.return_id AS return_id, m.movement_date AS movement_date, m.note AS note, " +
        "i.type AS invoice_type, i.fiscal_year AS invoice_fiscal_year, i.number AS invoice_number, " +
        "r.fiscal_year AS return_fiscal_year, r.number AS return_number " +
        "FROM stock_movements m LEFT JOIN invoices i ON i.id = m.invoice_id LEFT JOIN returns r ON r.id = m.return_id " +
        "WHERE m.variant_id = ? ORDER BY m.id DESC LIMIT ?"
    )
    .bind(variantId, limit)
    .all();
  return res.results;
}

// ---------------------------------------------------------------------------
// Payments and account balances
// ---------------------------------------------------------------------------
// Balance of a person (positive = he owes the workshop):
//   opening_balance + active sale totals - active purchase totals - 'in' payments + 'out' payments

const PAYMENT_SELECT =
  "SELECT y.id AS id, y.party_id AS party_id, p.name AS party_name, y.direction AS direction, " +
  "y.amount AS amount, y.method AS method, y.payment_date AS payment_date, y.invoice_id AS invoice_id, " +
  "i.type AS invoice_type, i.fiscal_year AS invoice_fiscal_year, i.number AS invoice_number, " +
  "y.note AS note, y.status AS status, y.voided_at AS voided_at, y.created_at AS created_at " +
  "FROM payments y JOIN parties p ON p.id = y.party_id LEFT JOIN invoices i ON i.id = y.invoice_id";

// p: { partyId, direction, amount, method, date, invoiceId (or null), note, now }. Returns the new id.
export async function insertPayment(db, p) {
  const res = await db
    .prepare(
      "INSERT INTO payments (party_id, direction, amount, method, payment_date, invoice_id, note, status, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)"
    )
    .bind(p.partyId, p.direction, p.amount, p.method, p.date, p.invoiceId, p.note, p.now)
    .run();
  return res.meta.last_row_id;
}

export async function getPayment(db, id) {
  return await db.prepare(PAYMENT_SELECT + " WHERE y.id = ?").bind(id).first();
}

// filters: { partyId (or null), direction ("in" | "out" | ""), status ("active" | "void" | ""), limit }
export async function listPayments(db, filters) {
  const where = [];
  const args = [];
  if (filters.partyId) {
    where.push("y.party_id = ?");
    args.push(filters.partyId);
  }
  if (filters.direction) {
    where.push("y.direction = ?");
    args.push(filters.direction);
  }
  if (filters.status) {
    where.push("y.status = ?");
    args.push(filters.status);
  }
  const sql =
    PAYMENT_SELECT +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY y.payment_date DESC, y.created_at DESC, y.id DESC LIMIT ?";
  args.push(filters.limit);
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

export async function voidPayment(db, id, now) {
  await db
    .prepare("UPDATE payments SET status = 'void', voided_at = ? WHERE id = ? AND status = 'active'")
    .bind(now, id)
    .run();
}

// Total of the ACTIVE payments linked to one invoice.
export async function getInvoicePaid(db, invoiceId) {
  const row = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE invoice_id = ? AND status = 'active'")
    .bind(invoiceId)
    .first();
  return row.paid;
}

// Balance of a person (signed: + he owes us, - we owe him) as it was at the moment this invoice
// was REGISTERED: opening balance + every other active invoice and payment of his that was
// registered before it (by registration time, not by the date written on the document).
export async function getBalanceBeforeInvoice(db, invoice) {
  const row = await db
    .prepare(
      "SELECT p.opening_balance " +
        "+ COALESCE((SELECT SUM(CASE i.type WHEN 'sale' THEN i.total ELSE -i.total END) FROM invoices i " +
        "WHERE i.party_id = p.id AND i.status = 'active' AND i.id != ? " +
        "AND (i.invoice_date < ? OR (i.invoice_date = ? AND (i.created_at < ? OR (i.created_at = ? AND i.id < ?))))), 0) " +
        "- COALESCE((SELECT SUM(r.total) FROM returns r " +
        "WHERE r.party_id = p.id AND r.status = 'active' " +
        "AND (r.return_date < ? OR (r.return_date = ? AND r.created_at < ?))), 0) " +
        "+ COALESCE((SELECT SUM(CASE y.direction WHEN 'out' THEN y.amount ELSE -y.amount END) FROM payments y " +
        "WHERE y.party_id = p.id AND y.status = 'active' " +
        "AND (y.payment_date < ? OR (y.payment_date = ? AND y.created_at < ?))), 0) AS balance " +
        "FROM parties p WHERE p.id = ?"
    )
    .bind(
      invoice.id,
      invoice.invoice_date, invoice.invoice_date, invoice.created_at, invoice.created_at, invoice.id,
      invoice.invoice_date, invoice.invoice_date, invoice.created_at,
      invoice.invoice_date, invoice.invoice_date, invoice.created_at,
      invoice.party_id
    )
    .first();
  return row ? row.balance : 0;
}

// Everything needed to build the statement of ONE person (one batch = one consistent snapshot).
export async function getLedgerData(db, partyId) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT id, type, fiscal_year, number, invoice_date, total, shipped, created_at FROM invoices " +
          "WHERE party_id = ? AND status = 'active' ORDER BY invoice_date, id"
      )
      .bind(partyId),
    db
      .prepare(
        "SELECT y.id AS id, y.direction AS direction, y.amount AS amount, y.method AS method, " +
          "y.payment_date AS payment_date, y.invoice_id AS invoice_id, y.note AS note, y.created_at AS created_at, " +
          "i.type AS invoice_type, i.fiscal_year AS invoice_fiscal_year, i.number AS invoice_number " +
          "FROM payments y LEFT JOIN invoices i ON i.id = y.invoice_id " +
          "WHERE y.party_id = ? AND y.status = 'active' ORDER BY y.payment_date, y.id"
      )
      .bind(partyId),
    db
      .prepare(
        "SELECT id, fiscal_year, number, return_date, total, created_at FROM returns " +
          "WHERE party_id = ? AND status = 'active' ORDER BY return_date, id"
      )
      .bind(partyId),
  ]);
  return { invoices: results[0].results, payments: results[1].results, returns: results[2].results };
}

// Same data as getLedgerData, scoped ONLY to the given party IDs (avoids full-DB scans).
export async function getLedgerDataForParties(db, partyIds) {
  if (!Array.isArray(partyIds) || partyIds.length === 0) return new Map();
  const jsonIds = JSON.stringify(partyIds);
  const results = await db.batch([
    db.prepare("SELECT id, opening_balance FROM parties WHERE id IN (SELECT value FROM json_each(?))").bind(jsonIds),
    db.prepare(
      "SELECT id, party_id, type, fiscal_year, number, invoice_date, total, shipped, created_at FROM invoices " +
        "WHERE party_id IN (SELECT value FROM json_each(?)) AND status = 'active' ORDER BY invoice_date, id"
    ).bind(jsonIds),
    db.prepare(
      "SELECT id, party_id, direction, amount, method, payment_date, invoice_id, note, created_at FROM payments " +
        "WHERE party_id IN (SELECT value FROM json_each(?)) AND status = 'active' ORDER BY payment_date, id"
    ).bind(jsonIds),
    db.prepare(
      "SELECT id, party_id, fiscal_year, number, return_date, total, created_at FROM returns " +
        "WHERE party_id IN (SELECT value FROM json_each(?)) AND status = 'active' ORDER BY return_date, id"
    ).bind(jsonIds),
  ]);
  const byParty = new Map();
  for (const p of results[0].results) {
    byParty.set(p.id, { party: { opening_balance: p.opening_balance }, data: { invoices: [], payments: [], returns: [] } });
  }
  for (const i of results[1].results) byParty.get(i.party_id)?.data.invoices.push(i);
  for (const y of results[2].results) byParty.get(y.party_id)?.data.payments.push(y);
  for (const r of results[3].results) byParty.get(r.party_id)?.data.returns.push(r);
  return byParty;
}

// Current balance of every person (archived ones too), in one query.
export async function listBalances(db) {
  const res = await db
    .prepare(
      "SELECT p.id AS id, p.name AS name, p.phone AS phone, p.is_customer AS is_customer, " +
        "p.is_supplier AS is_supplier, p.active AS active, " +
        "p.opening_balance " +
        "+ COALESCE((SELECT SUM(CASE i.type WHEN 'sale' THEN i.total ELSE -i.total END) " +
        "FROM invoices i WHERE i.party_id = p.id AND i.status = 'active'), 0) " +
        "- COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.party_id = p.id AND r.status = 'active'), 0) " +
        "+ COALESCE((SELECT SUM(CASE y.direction WHEN 'out' THEN y.amount ELSE -y.amount END) " +
        "FROM payments y WHERE y.party_id = p.id AND y.status = 'active'), 0) AS balance, " +
        "MAX(" +
          "COALESCE((SELECT MAX(i.invoice_date) FROM invoices i WHERE i.party_id = p.id AND i.status = 'active'), ''), " +
          "COALESCE((SELECT MAX(y.payment_date) FROM payments y WHERE y.party_id = p.id AND y.status = 'active'), ''), " +
          "COALESCE((SELECT MAX(r.return_date) FROM returns r WHERE r.party_id = p.id AND r.status = 'active'), '')" +
        ") AS last_activity " +
        "FROM parties p ORDER BY p.name"
    )
    .all();
  return res.results;
}

// ---------------------------------------------------------------------------
// Employees and payroll
// ---------------------------------------------------------------------------

const EMP_COLS = "id, name, phone, contract_type, base_rate, overtime_rate, monthly_bonus, note, active, created_at, updated_at";

export async function insertEmployee(db, e) {
  const res = await db
    .prepare(
      "INSERT INTO employees (name, phone, contract_type, base_rate, overtime_rate, monthly_bonus, note, active, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)"
    )
    .bind(e.name, e.phone, e.contractType, e.baseRate, e.overtimeRate, e.monthlyBonus, e.note, e.now, e.now)
    .run();
  return res.meta.last_row_id;
}

export async function updateEmployee(db, id, e) {
  await db
    .prepare(
      "UPDATE employees SET name = ?, phone = ?, contract_type = ?, base_rate = ?, overtime_rate = ?, monthly_bonus = ?, note = ?, updated_at = ? WHERE id = ?"
    )
    .bind(e.name, e.phone, e.contractType, e.baseRate, e.overtimeRate, e.monthlyBonus, e.note, e.now, id)
    .run();
}

export async function setEmployeeActive(db, id, active, now) {
  await db.prepare("UPDATE employees SET active = ?, updated_at = ? WHERE id = ?").bind(active ? 1 : 0, now, id).run();
}

export async function getEmployee(db, id) {
  return await db.prepare("SELECT " + EMP_COLS + " FROM employees WHERE id = ?").bind(id).first();
}

export async function listEmployees(db, filters) {
  const where = [];
  const args = [];
  if (!filters.includeArchived) where.push("active = 1");
  if (filters.q) {
    where.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
    args.push("%" + filters.q + "%", "%" + filters.q + "%");
  }
  const sql =
    "SELECT " + EMP_COLS + " FROM employees" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY name";
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

export async function getEmployeeHistory(db, employeeId) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT jalali_year, jalali_month, days_worked_milli, overtime_hours_milli, amount_due " +
          "FROM payroll_months WHERE employee_id = ?"
      )
      .bind(employeeId),
    db
      .prepare(
        "SELECT jalali_year, jalali_month, SUM(amount) AS paid " +
          "FROM payroll_payments WHERE employee_id = ? AND status = 'active' GROUP BY jalali_year, jalali_month"
      )
      .bind(employeeId),
  ]);
  return { months: results[0].results, payments: results[1].results };
}

export async function getPayrollOverview(db, year, month) {
  const results = await db.batch([
    db.prepare("SELECT " + EMP_COLS + " FROM employees ORDER BY name"),
    db
      .prepare(
        "SELECT employee_id, days_worked_milli, overtime_hours_milli, production_count_milli, amount_due FROM payroll_months " +
          "WHERE jalali_year = ? AND jalali_month = ?"
      )
      .bind(year, month),
    db
      .prepare(
        "SELECT employee_id, SUM(amount) AS paid FROM payroll_payments " +
          "WHERE jalali_year = ? AND jalali_month = ? AND status = 'active' GROUP BY employee_id"
      )
      .bind(year, month),
    db.prepare("SELECT employee_id, SUM(amount_due) AS total_due FROM payroll_months GROUP BY employee_id"),
    db.prepare("SELECT employee_id, SUM(amount) AS total_paid FROM payroll_payments WHERE status = 'active' GROUP BY employee_id"),
  ]);
  return {
    employees: results[0].results,
    months: results[1].results,
    payments: results[2].results,
    allDue: results[3].results,
    allPaid: results[4].results,
  };
}

export async function getAllEmployeePayrollBalances(db) {
  const res = await db
    .prepare(
      "SELECT e.id, e.name, e.phone, e.active, " +
        "COALESCE((SELECT SUM(m.amount_due) FROM payroll_months m WHERE m.employee_id = e.id), 0) " +
        "- COALESCE((SELECT SUM(p.amount) FROM payroll_payments p WHERE p.employee_id = e.id AND p.status = 'active'), 0) AS remaining " +
        "FROM employees e ORDER BY e.name"
    )
    .all();
  return res.results;
}

export async function getPayrollMonth(db, employeeId, year, month) {
  return await db
    .prepare(
      "SELECT id, employee_id, jalali_year, jalali_month, days_worked_milli, overtime_hours_milli, " +
        "base_rate_snapshot, overtime_rate_snapshot, monthly_bonus_snapshot, production_count_milli, amount_due, note " +
        "FROM payroll_months WHERE employee_id = ? AND jalali_year = ? AND jalali_month = ?"
    )
    .bind(employeeId, year, month)
    .first();
}

export async function getPayrollMonthDetail(db, employeeId, year, month) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT id, employee_id, jalali_year, jalali_month, days_worked_milli, overtime_hours_milli, " +
          "base_rate_snapshot, overtime_rate_snapshot, monthly_bonus_snapshot, production_count_milli, amount_due, note, updated_at " +
          "FROM payroll_months WHERE employee_id = ? AND jalali_year = ? AND jalali_month = ?"
      )
      .bind(employeeId, year, month),
    db
      .prepare(
        "SELECT id, employee_id, jalali_year, jalali_month, amount, payment_date, method, note, status, voided_at, created_at " +
          "FROM payroll_payments WHERE employee_id = ? AND jalali_year = ? AND jalali_month = ? ORDER BY payment_date DESC, id DESC"
      )
      .bind(employeeId, year, month),
  ]);
  return { entry: results[0].results[0] || null, payments: results[1].results };
}

export async function upsertPayrollMonth(db, m) {
  await db
    .prepare(
      "INSERT INTO payroll_months (employee_id, jalali_year, jalali_month, days_worked_milli, overtime_hours_milli, " +
        "base_rate_snapshot, overtime_rate_snapshot, monthly_bonus_snapshot, production_count_milli, amount_due, note, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(employee_id, jalali_year, jalali_month) DO UPDATE SET " +
        "days_worked_milli = excluded.days_worked_milli, " +
        "overtime_hours_milli = excluded.overtime_hours_milli, " +
        "base_rate_snapshot = excluded.base_rate_snapshot, " +
        "overtime_rate_snapshot = excluded.overtime_rate_snapshot, " +
        "monthly_bonus_snapshot = excluded.monthly_bonus_snapshot, " +
        "production_count_milli = excluded.production_count_milli, " +
        "amount_due = excluded.amount_due, " +
        "note = excluded.note, " +
        "updated_at = excluded.updated_at"
    )
    .bind(
      m.employeeId, m.year, m.month, m.daysWorkedMilli, m.overtimeHoursMilli,
      m.baseRateSnapshot, m.overtimeRateSnapshot, m.monthlyBonusSnapshot, m.productionCountMilli, m.amountDue, m.note, m.now
    )
    .run();
}

export async function insertPayrollPayment(db, p) {
  const res = await db
    .prepare(
      "INSERT INTO payroll_payments (employee_id, jalali_year, jalali_month, amount, payment_date, method, note, status, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)"
    )
    .bind(p.employeeId, p.year, p.month, p.amount, p.date, p.method, p.note, p.now)
    .run();
  return res.meta.last_row_id;
}

export async function getPayrollPayment(db, id) {
  return await db.prepare("SELECT id, status FROM payroll_payments WHERE id = ?").bind(id).first();
}

export async function voidPayrollPayment(db, id, now) {
  await db
    .prepare("UPDATE payroll_payments SET status = 'void', voided_at = ? WHERE id = ? AND status = 'active'")
    .bind(now, id)
    .run();
}

// ---------------------------------------------------------------------------
// General expenses
// ---------------------------------------------------------------------------

const EXPENSE_COLS = "id, title, category, amount, expense_date, method, note, status, voided_at, created_at";

export async function insertExpense(db, e) {
  const res = await db
    .prepare(
      "INSERT INTO expenses (title, category, amount, expense_date, method, note, status, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, 'active', ?)"
    )
    .bind(e.title, e.category, e.amount, e.date, e.method, e.note, e.now)
    .run();
  return res.meta.last_row_id;
}

export async function getExpense(db, id) {
  return await db.prepare("SELECT " + EXPENSE_COLS + " FROM expenses WHERE id = ?").bind(id).first();
}

export async function listExpenses(db, filters) {
  const where = [];
  const args = [];
  if (filters.status && filters.status !== "all") {
    where.push("status = ?");
    args.push(filters.status);
  }
  if (filters.category) {
    where.push("category = ?");
    args.push(filters.category);
  }
  const limitClause = Number.isInteger(filters.limit) && filters.limit > 0 ? " LIMIT ? OFFSET ?" : "";
  if (limitClause) args.push(filters.limit, filters.offset || 0);
  const sql =
    "SELECT " + EXPENSE_COLS + " FROM expenses" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY expense_date DESC, created_at DESC, id DESC" + limitClause;
  const res = await db.prepare(sql).bind(...args).all();
  return res.results;
}

export async function updateExpenseInfo(db, id, { title, category, note }) {
  await db
    .prepare("UPDATE expenses SET title = ?, category = ?, note = ? WHERE id = ?")
    .bind(title, category, note, id)
    .run();
}

export async function voidExpense(db, id, now) {
  await db
    .prepare("UPDATE expenses SET status = 'void', voided_at = ? WHERE id = ? AND status = 'active'")
    .bind(now, id)
    .run();
}

// ---------------------------------------------------------------------------
// Reports (Phase 7 + SQL aggregation + General Expenses)
// ---------------------------------------------------------------------------

export async function getReportData(db, range) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT type, invoice_date, SUM(total) AS total FROM invoices " +
          "WHERE status = 'active' AND invoice_date >= ? AND invoice_date <= ? GROUP BY type, invoice_date"
      )
      .bind(range.yearStartIso, range.yearEndIso),
    db
      .prepare(
        "SELECT return_date, SUM(total) AS total FROM returns " +
          "WHERE status = 'active' AND return_date >= ? AND return_date <= ? GROUP BY return_date"
      )
      .bind(range.yearStartIso, range.yearEndIso),
    db
      .prepare(
        "SELECT expense_date, SUM(amount) AS total FROM expenses " +
          "WHERE status = 'active' AND expense_date >= ? AND expense_date <= ? GROUP BY expense_date"
      )
      .bind(range.yearStartIso, range.yearEndIso),
    db
      .prepare(
        "SELECT i.party_id, p.name AS party_name, SUM(i.total) AS total FROM invoices i " +
          "JOIN parties p ON p.id = i.party_id " +
          "WHERE i.type = 'sale' AND i.status = 'active' AND i.party_id IS NOT NULL " +
          "AND i.invoice_date >= ? AND i.invoice_date <= ? GROUP BY i.party_id"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT party_id, SUM(total) AS total FROM returns " +
          "WHERE status = 'active' AND party_id IS NOT NULL AND return_date >= ? AND return_date <= ? GROUP BY party_id"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare("SELECT COUNT(*) AS n FROM parties WHERE is_customer = 1 AND created_at >= ? AND created_at <= ?")
      .bind(range.startMs, range.endMs),
    db
      .prepare(
        "SELECT pm.employee_id, e.name AS employee_name, pm.jalali_month, pm.days_worked_milli, " +
          "pm.overtime_hours_milli, pm.production_count_milli, pm.amount_due " +
          "FROM payroll_months pm JOIN employees e ON e.id = pm.employee_id WHERE pm.jalali_year = ?"
      )
      .bind(range.year),
    db.prepare(
      "SELECT v.id AS variant_id, v.name AS variant_name, v.active AS variant_active, " +
        "p.id AS product_id, p.name AS product_name, p.kind AS kind, p.unit AS unit, " +
        "p.default_sale_price AS default_sale_price, p.default_purchase_price AS default_purchase_price, " +
        "p.active AS product_active, COALESCE(SUM(m.qty_milli), 0) AS qty_milli " +
        "FROM variants v JOIN products p ON p.id = v.product_id " +
        "LEFT JOIN stock_movements m ON m.variant_id = v.id GROUP BY v.id"
    ),
    db.prepare(
      "SELECT variant_id, unit_price FROM (" +
        "SELECT ii.variant_id, ii.unit_price, " +
        "ROW_NUMBER() OVER (PARTITION BY ii.variant_id ORDER BY i.invoice_date DESC, i.id DESC, ii.id DESC) AS rn " +
        "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
        "WHERE i.type = 'purchase' AND i.status = 'active'" +
      ") WHERE rn = 1"
    ),
    db
      .prepare(
        "SELECT COALESCE(SUM(m.qty_milli), 0) AS qty_milli, " +
          "COALESCE(SUM(ROUND(m.qty_milli * p.default_sale_price / 1000.0)), 0) AS approx_amount " +
          "FROM stock_movements m JOIN variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id " +
          "WHERE m.reason = 'increase' AND p.kind = 'finished' AND m.movement_date >= ? AND m.movement_date <= ?"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM payments " +
          "WHERE direction = 'in' AND status = 'active' AND payment_date >= ? AND payment_date <= ?"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT ii.product_name AS product_name, ii.variant_name AS variant_name, ii.unit AS unit, " +
          "SUM(ii.qty_milli) AS qty_milli, SUM(ii.line_total) AS amount_total, COUNT(DISTINCT i.id) AS invoice_count " +
          "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
          "WHERE i.type = 'sale' AND i.status = 'active' AND i.invoice_date >= ? AND i.invoice_date <= ? " +
          "GROUP BY ii.product_name, ii.variant_name, ii.unit ORDER BY amount_total DESC LIMIT 10"
      )
      .bind(range.startIso, range.endIso),
  ]);
  return {
    invoiceDaily: results[0].results,
    returnDaily: results[1].results,
    expenseDaily: results[2].results,
    customerSales: results[3].results,
    customerReturns: results[4].results,
    newCustomersCount: results[5].results[0] ? results[5].results[0].n : 0,
    payrollMonths: results[6].results,
    variantStock: results[7].results,
    purchasePrices: results[8].results,
    productionSummary: results[9].results[0] || { qty_milli: 0, approx_amount: 0 },
    receivedPaymentsTotal: results[10].results[0] ? results[10].results[0].total : 0,
    topProducts: results[11].results,
  };
}

export async function getMultiYearMonthlySales(db) {
  const results = await db.batch([
    db.prepare(
      "SELECT invoice_date, SUM(total) AS total FROM invoices " +
        "WHERE type = 'sale' AND status = 'active' GROUP BY invoice_date"
    ),
    db.prepare(
      "SELECT return_date, SUM(total) AS total FROM returns " +
        "WHERE status = 'active' GROUP BY return_date"
    ),
    db.prepare(
      "SELECT jalali_year, jalali_month, gross_sales, returns_total, net_sales " +
        "FROM monthly_report_archives ORDER BY jalali_year, jalali_month"
    ),
  ]);
  return {
    saleDaily: results[0].results,
    returnDaily: results[1].results,
    archives: results[2].results,
  };
}

export async function getTopProductsReport(db, { startIso, endIso }) {
  const res = await db
    .prepare(
      "SELECT ii.product_name AS product_name, ii.variant_name AS variant_name, ii.unit AS unit, " +
        "SUM(ii.qty_milli) AS qty_milli, SUM(ii.line_total) AS amount_total, COUNT(DISTINCT i.id) AS invoice_count " +
        "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
        "WHERE i.type = 'sale' AND i.status = 'active' AND i.invoice_date >= ? AND i.invoice_date <= ? " +
        "GROUP BY ii.product_name, ii.variant_name, ii.unit ORDER BY amount_total DESC"
    )
    .bind(startIso, endIso)
    .all();
  return res.results;
}

// Lightweight summary for Home screen (only the requested Jalali year/month).
export async function getHomeReportData(db, range) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT type, COALESCE(SUM(total), 0) AS total FROM invoices " +
          "WHERE status = 'active' AND invoice_date >= ? AND invoice_date <= ? GROUP BY type"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT COALESCE(SUM(total), 0) AS total FROM returns " +
          "WHERE status = 'active' AND return_date >= ? AND return_date <= ?"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses " +
          "WHERE status = 'active' AND expense_date >= ? AND expense_date <= ?"
      )
      .bind(range.startIso, range.endIso),
    db
      .prepare(
        "SELECT COALESCE(SUM(amount_due), 0) AS total FROM payroll_months " +
          "WHERE jalali_year = ? AND (? = 0 OR jalali_month = ?)"
      )
      .bind(range.year, range.month, range.month),
    db.prepare(
      "SELECT COUNT(*) AS cnt FROM invoices WHERE type = 'sale' AND status = 'active' AND shipped = 0"
    ),
    db.prepare(
      "SELECT COUNT(*) AS cnt FROM (" +
        "SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id " +
        "LEFT JOIN stock_movements sm ON sm.variant_id = v.id " +
        "WHERE p.active = 1 AND v.active = 1 " +
        "GROUP BY v.id HAVING COALESCE(SUM(sm.qty_milli), 0) < 0" +
      ")"
    ),
    db.prepare(
      "SELECT COUNT(*) AS cnt FROM invoices i " +
        "WHERE i.type = 'sale' AND i.status = 'active' AND i.party_id IS NULL AND i.total > 0 " +
        "AND i.total > COALESCE((SELECT SUM(y.amount) FROM payments y WHERE y.invoice_id = i.id AND y.status = 'active'), 0)"
    ),
    db.prepare(
      "SELECT p.id AS id FROM parties p WHERE (" +
        "p.opening_balance " +
        "+ COALESCE((SELECT SUM(CASE i.type WHEN 'sale' THEN i.total ELSE -i.total END) FROM invoices i WHERE i.party_id = p.id AND i.status = 'active'), 0) " +
        "- COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.party_id = p.id AND r.status = 'active'), 0) " +
        "+ COALESCE((SELECT SUM(CASE y.direction WHEN 'out' THEN y.amount ELSE -y.amount END) FROM payments y WHERE y.party_id = p.id AND y.status = 'active'), 0)" +
      ") > 0"
    ),
  ]);
  return {
    invoiceTotals: results[0].results,
    returnsTotal: results[1].results[0] ? results[1].results[0].total : 0,
    generalExpensesTotal: results[2].results[0] ? results[2].results[0].total : 0,
    salariesTotal: results[3].results[0] ? results[3].results[0].total : 0,
    unshippedSalesCount: results[4].results[0] ? results[4].results[0].cnt : 0,
    negStockCount: results[5].results[0] ? results[5].results[0].cnt : 0,
    walkInUnpaidCount: results[6].results[0] ? results[6].results[0].cnt : 0,
    debtorPartyIds: results[7].results.map((r) => r.id),
  };
}

// ---------------------------------------------------------------------------
// Settings (simple key/value table)
// ---------------------------------------------------------------------------

// Returns { key: value, ... } of everything stored.
export async function getSettings(db, opts = {}) {
  const sql = opts && opts.excludeImages
    ? "SELECT key, value FROM settings WHERE key NOT IN ('workshop_logo', 'workshop_signature')"
    : "SELECT key, value FROM settings";
  const res = await db.prepare(sql).all();
  const out = {};
  for (const r of res.results) out[r.key] = r.value;
  return out;
}

export async function getWorkshopImages(db) {
  const res = await db
    .prepare("SELECT key, value FROM settings WHERE key IN ('workshop_logo', 'workshop_signature')")
    .all();
  const out = {};
  for (const r of res.results) out[r.key] = r.value;
  return out;
}

// values: { key: "text", ... }. Upserts all of them atomically.
export async function setSettings(db, values) {
  const statements = Object.keys(values).map((key) =>
    db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .bind(key, values[key])
  );
  if (statements.length > 0) await db.batch(statements);
}

export async function getSettingValue(db, key) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

// ---------------------------------------------------------------------------
// USD rates (free-market Toman per 1 USD, one row per Gregorian day)
// ---------------------------------------------------------------------------

// rows: [[isoDate, tomanPerUsd], ...]. Archive rows never overwrite a manual entry.
export async function upsertArchiveUsdRates(db, rows, now) {
  if (rows.length === 0) return;
  await db
    .prepare(
      "INSERT INTO usd_rates (rate_date, rate, source, created_at) " +
        "SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), 'archive', ? FROM json_each(?) WHERE true " +
        "ON CONFLICT(rate_date) DO UPDATE SET rate = excluded.rate WHERE usd_rates.source = 'archive'"
    )
    .bind(now, JSON.stringify(rows))
    .run();
}

export async function setManualUsdRate(db, date, rate, now) {
  await db
    .prepare(
      "INSERT INTO usd_rates (rate_date, rate, source, created_at) VALUES (?, ?, 'manual', ?) " +
        "ON CONFLICT(rate_date) DO UPDATE SET rate = excluded.rate, source = 'manual'"
    )
    .bind(date, rate, now)
    .run();
}

// Oldest first, from `fromDate` (ISO) to the newest stored day.
export async function listUsdRatesSince(db, fromDate) {
  const res = await db
    .prepare("SELECT rate_date, rate FROM usd_rates WHERE rate_date >= ? ORDER BY rate_date")
    .bind(fromDate)
    .all();
  return res.results;
}

// The newest price INCREASE of each given product: [{ product_id, new_price, change_date }].
export async function listLastPriceIncreases(db, productIds) {
  const res = await db
    .prepare(
      "SELECT ph.product_id, ph.new_price, ph.change_date FROM price_history ph " +
        "WHERE ph.new_price > ph.old_price AND ph.product_id IN (SELECT value FROM json_each(?)) " +
        "AND ph.id = (SELECT x.id FROM price_history x WHERE x.product_id = ph.product_id AND x.new_price > x.old_price " +
        "ORDER BY x.change_date DESC, x.id DESC LIMIT 1)"
    )
    .bind(JSON.stringify(productIds))
    .all();
  return res.results;
}

// Best-selling active finished products since `fromDate` by sales amount (net lines of active sale invoices).
export async function listTopSellingProducts(db, fromDate, limit) {
  const res = await db
    .prepare(
      "SELECT p.id, p.name, p.default_sale_price FROM invoice_items ii " +
        "JOIN invoices i ON i.id = ii.invoice_id " +
        "JOIN variants v ON v.id = ii.variant_id " +
        "JOIN products p ON p.id = v.product_id " +
        "WHERE i.type = 'sale' AND i.status = 'active' AND i.invoice_date >= ? AND p.kind = 'finished' " +
        "GROUP BY p.id ORDER BY SUM(ii.line_total) DESC LIMIT ?"
    )
    .bind(fromDate, limit)
    .all();
  return res.results;
}

// Price changes of the given products, oldest first.
export async function listPriceHistoryFor(db, productIds) {
  const res = await db
    .prepare(
      "SELECT product_id, old_price, new_price, change_date FROM price_history " +
        "WHERE product_id IN (SELECT value FROM json_each(?)) ORDER BY change_date, id"
    )
    .bind(JSON.stringify(productIds))
    .all();
  return res.results;
}

// Newest first.
export async function listUsdRates(db, limit) {
  const res = await db
    .prepare("SELECT rate_date, rate, source FROM usd_rates ORDER BY rate_date DESC LIMIT ?")
    .bind(limit)
    .all();
  return res.results;
}

// ---------------------------------------------------------------------------
// Backup / restore
// ---------------------------------------------------------------------------
// Everything the owner entered, in an order where parents come before children.
// users/sessions/login_attempts are NOT part of a backup (a backup file never contains
// the password, and restoring never logs the owner out).
// Column types: "i" integer, "s" text, "n" integer or null.
// When a migration adds a column, add it here and bump BACKUP_VERSION handling in src/backup.js.
export const BACKUP_TABLES = [
  { name: "settings", cols: [["key", "s"], ["value", "s"]], order: "key" },
  { name: "products", cols: [["id", "i"], ["name", "s"], ["kind", "s"], ["unit", "s"], ["default_sale_price", "i"],
    ["default_purchase_price", "i"], ["note", "s"], ["active", "i"], ["created_at", "i"], ["updated_at", "i"],
    ["usd_price_cents", "n"]], order: "id" },
  { name: "variants", cols: [["id", "i"], ["product_id", "i"], ["name", "s"], ["active", "i"], ["created_at", "i"]], order: "id" },
  { name: "parties", cols: [["id", "i"], ["name", "s"], ["is_customer", "i"], ["is_supplier", "i"], ["phone", "s"],
    ["national_id", "s"], ["address", "s"], ["note", "s"], ["active", "i"], ["created_at", "i"], ["updated_at", "i"],
    ["opening_balance", "i"]], order: "id" },
  { name: "invoices", cols: [["id", "i"], ["type", "s"], ["fiscal_year", "i"], ["number", "i"], ["party_id", "n"],
    ["invoice_date", "s"], ["subtotal", "i"], ["discount", "i"], ["vat_percent", "i"], ["vat", "i"], ["total", "i"],
    ["note", "s"], ["private_note", "s"], ["status", "s"], ["voided_at", "n"], ["created_at", "i"], ["discount_percent_milli", "n"],
    ["edited_at", "n"], ["show_balance", "i"], ["shipped", "i"]], order: "id" },
  { name: "invoice_items", cols: [["id", "i"], ["invoice_id", "i"], ["variant_id", "i"], ["product_name", "s"],
    ["variant_name", "s"], ["unit", "s"], ["qty_milli", "i"], ["unit_price", "i"], ["item_discount", "i"], ["item_discount_percent_milli", "n"],
    ["line_total", "i"], ["note", "s"]], order: "id" },
  { name: "returns", cols: [["id", "i"], ["fiscal_year", "i"], ["number", "i"], ["party_id", "i"],
    ["return_date", "s"], ["total", "i"], ["note", "s"], ["private_note", "s"], ["status", "s"], ["voided_at", "n"], ["created_at", "i"]], order: "id" },
  { name: "return_items", cols: [["id", "i"], ["return_id", "i"], ["variant_id", "i"], ["product_name", "s"],
    ["variant_name", "s"], ["unit", "s"], ["qty_milli", "i"], ["unit_price", "i"], ["condition", "s"],
    ["credit_customer", "i"], ["line_total", "i"], ["note", "s"]], order: "id" },
  { name: "stock_movements", cols: [["id", "i"], ["variant_id", "i"], ["qty_milli", "i"], ["reason", "s"],
    ["invoice_id", "n"], ["return_id", "n"], ["movement_date", "s"], ["note", "s"], ["created_at", "i"]], order: "id" },
  { name: "payments", cols: [["id", "i"], ["party_id", "i"], ["direction", "s"], ["amount", "i"], ["method", "s"],
    ["payment_date", "s"], ["invoice_id", "n"], ["note", "s"], ["status", "s"], ["voided_at", "n"],
    ["created_at", "i"]], order: "id" },
  { name: "price_history", cols: [["id", "i"], ["product_id", "i"], ["old_price", "i"], ["new_price", "i"],
    ["change_date", "s"], ["note", "s"], ["batch_id", "sn"], ["created_at", "i"]], order: "id" },
  { name: "employees", cols: [["id", "i"], ["name", "s"], ["phone", "s"], ["contract_type", "s"],
    ["base_rate", "i"], ["overtime_rate", "i"], ["monthly_bonus", "i"], ["note", "s"], ["active", "i"], ["created_at", "i"], ["updated_at", "i"]], order: "id" },
  { name: "payroll_months", cols: [["id", "i"], ["employee_id", "i"], ["jalali_year", "i"], ["jalali_month", "i"],
    ["days_worked_milli", "i"], ["overtime_hours_milli", "i"], ["base_rate_snapshot", "i"], ["overtime_rate_snapshot", "i"],
    ["monthly_bonus_snapshot", "i"], ["production_count_milli", "i"], ["amount_due", "i"], ["note", "s"], ["updated_at", "i"]], order: "id" },
  { name: "payroll_payments", cols: [["id", "i"], ["employee_id", "i"], ["jalali_year", "i"], ["jalali_month", "i"],
    ["amount", "i"], ["payment_date", "s"], ["method", "s"], ["note", "s"], ["status", "s"], ["voided_at", "n"],
    ["created_at", "i"]], order: "id" },
  { name: "expenses", cols: [["id", "i"], ["title", "s"], ["category", "s"], ["amount", "i"],
    ["expense_date", "s"], ["method", "s"], ["note", "s"], ["status", "s"], ["voided_at", "n"],
    ["created_at", "i"]], order: "id" },
  { name: "monthly_report_archives", cols: [["jalali_year", "i"], ["jalali_month", "i"], ["gross_sales", "i"],
    ["returns_total", "i"], ["net_sales", "i"], ["purchases_total", "i"], ["salaries_total", "i"],
    ["general_expenses_total", "i"], ["expenses_total", "i"], ["approx_profit", "i"],
    ["received_payments_total", "i"], ["production_qty_milli", "i"], ["production_approx_amount", "i"],
    ["employee_production_milli", "i"], ["top_customers_json", "s"], ["top_products_json", "s"],
    ["source", "s"], ["created_at", "i"]], order: "jalali_year, jalali_month" },
  { name: "usd_rates", cols: [["rate_date", "s"], ["rate", "i"], ["source", "s"], ["created_at", "i"]], order: "rate_date" },
];

// Returns { tableName: [row objects] } for every table in BACKUP_TABLES (one batch = one snapshot).
export async function exportAll(db) {
  const results = await db.batch(BACKUP_TABLES.map((t) =>
    db.prepare("SELECT " + t.cols.map((c) => c[0]).join(", ") + " FROM " + t.name + " ORDER BY " + t.order)
  ));
  const out = {};
  BACKUP_TABLES.forEach((t, i) => { out[t.name] = results[i].results; });
  return out;
}

// Deletes data in one atomic batch. users/sessions are never touched (the owner stays logged in).
//   "transactions": invoices (+ lines), payments, the stock movements that belong to invoices,
//                   and the opening balances of people. People, products and manual stock stay.
//   "data":         everything in BACKUP_TABLES except settings.
//   "all":          everything in BACKUP_TABLES including settings.
export async function resetData(db, mode) {
  let names;
  const statements = [];
  if (mode === "transactions") {
    names = ["expenses", "payroll_payments", "payroll_months", "payments", "return_items", "returns", "invoice_items", "invoices"];
    statements.push(db.prepare("DELETE FROM expenses"));
    statements.push(db.prepare("DELETE FROM payroll_payments"));
    statements.push(db.prepare("DELETE FROM payroll_months"));
    statements.push(db.prepare("DELETE FROM payments"));
    statements.push(db.prepare("DELETE FROM stock_movements WHERE invoice_id IS NOT NULL OR return_id IS NOT NULL"));
    statements.push(db.prepare("DELETE FROM return_items"));
    statements.push(db.prepare("DELETE FROM returns"));
    statements.push(db.prepare("DELETE FROM invoice_items"));
    statements.push(db.prepare("DELETE FROM invoices"));
    statements.push(db.prepare("UPDATE parties SET opening_balance = 0"));
  } else {
    const tables = BACKUP_TABLES.filter((t) => mode === "all" || t.name !== "settings");
    names = tables.map((t) => t.name);
    for (const t of [...tables].reverse()) statements.push(db.prepare("DELETE FROM " + t.name));
  }
  // Restart the id counters of the emptied tables.
  statements.push(
    db.prepare("DELETE FROM sqlite_sequence WHERE name IN (" + names.map(() => "?").join(", ") + ")").bind(...names)
  );
  await db.batch(statements);
}

// Replaces ALL data with the given tables ({ name: [row objects] }, already validated).
// One atomic batch: if anything fails, nothing is changed. Free-plan D1 allows 50 queries per
// request, so rows are inserted in big chunks through json_each() instead of one by one.
const RESTORE_CHUNK_CHARS = 150000;
const MAX_RESTORE_STATEMENTS = 48;

export async function restoreAll(db, tables) {
  const statements = [];
  for (const t of [...BACKUP_TABLES].reverse()) statements.push(db.prepare("DELETE FROM " + t.name));
  statements.push(db.prepare(
    "DELETE FROM sqlite_sequence WHERE name IN (" + BACKUP_TABLES.map(() => "?").join(", ") + ")"
  ).bind(...BACKUP_TABLES.map((t) => t.name)));

  for (const t of BACKUP_TABLES) {
    const rows = tables[t.name] || [];
    const names = t.cols.map((c) => c[0]);
    const sql = "INSERT INTO " + t.name + " (" + names.join(", ") + ") SELECT " +
      names.map((_, i) => "json_extract(value, '$[" + i + "]')").join(", ") + " FROM json_each(?)";
    let chunk = [];
    let size = 2;
    const flush = () => {
      if (chunk.length) statements.push(db.prepare(sql).bind("[" + chunk.join(",") + "]"));
      chunk = [];
      size = 2;
    };
    for (const r of rows) {
      const text = JSON.stringify(names.map((n) => r[n]));
      if (size + text.length > RESTORE_CHUNK_CHARS) flush();
      chunk.push(text);
      size += text.length + 1;
    }
    flush();
  }
  if (statements.length > MAX_RESTORE_STATEMENTS) return { ok: false, error: "backup_too_big" };
  await db.batch(statements);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Bulk data management (archive & cascading permanent delete)
// ---------------------------------------------------------------------------
export async function bulkArchiveEntities(db, kind, ids, now) {
  const jsonIds = JSON.stringify(ids);
  const table = kind === "parties" ? "parties" : kind === "products" ? "products" : "employees";
  await db
    .prepare(`UPDATE ${table} SET active = 0, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(now, jsonIds)
    .run();
}

export async function bulkUnarchiveEntities(db, kind, ids, now) {
  const jsonIds = JSON.stringify(ids);
  const table = kind === "parties" ? "parties" : kind === "products" ? "products" : "employees";
  await db
    .prepare(`UPDATE ${table} SET active = 1, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(now, jsonIds)
    .run();
}

export async function bulkVoidExpenses(db, ids, now) {
  const jsonIds = JSON.stringify(ids);
  await db
    .prepare(
      "UPDATE expenses SET status = 'void', voided_at = ? " +
        "WHERE status = 'active' AND id IN (SELECT value FROM json_each(?))"
    )
    .bind(now, jsonIds)
    .run();
}

export async function bulkDeleteEntities(db, kind, ids) {
  const jsonIds = JSON.stringify(ids);
  if (kind === "parties") {
    await db.batch([
      db.prepare(
        "DELETE FROM payments WHERE party_id IN (SELECT value FROM json_each(?)) " +
        "OR invoice_id IN (SELECT id FROM invoices WHERE party_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds, jsonIds),
      db.prepare(
        "DELETE FROM stock_movements WHERE invoice_id IN (SELECT id FROM invoices WHERE party_id IN (SELECT value FROM json_each(?))) " +
        "OR return_id IN (SELECT id FROM returns WHERE party_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds, jsonIds),
      db.prepare(
        "DELETE FROM return_items WHERE return_id IN (SELECT id FROM returns WHERE party_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds),
      db.prepare("DELETE FROM returns WHERE party_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare(
        "DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE party_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds),
      db.prepare("DELETE FROM invoices WHERE party_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare("DELETE FROM parties WHERE id IN (SELECT value FROM json_each(?))").bind(jsonIds),
    ]);
    return;
  }

  if (kind === "products") {
    await db.batch([
      db.prepare(
        "DELETE FROM stock_movements WHERE variant_id IN (SELECT id FROM variants WHERE product_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds),
      db.prepare(
        "DELETE FROM return_items WHERE variant_id IN (SELECT id FROM variants WHERE product_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds),
      db.prepare(
        "DELETE FROM invoice_items WHERE variant_id IN (SELECT id FROM variants WHERE product_id IN (SELECT value FROM json_each(?)))"
      ).bind(jsonIds),
      db.prepare("DELETE FROM price_history WHERE product_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare("DELETE FROM variants WHERE product_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare("DELETE FROM products WHERE id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare(
        "UPDATE payments SET invoice_id = NULL WHERE invoice_id IN (SELECT id FROM invoices WHERE NOT EXISTS (SELECT 1 FROM invoice_items WHERE invoice_id = invoices.id))"
      ),
      db.prepare(
        "DELETE FROM stock_movements WHERE invoice_id IN (SELECT id FROM invoices WHERE NOT EXISTS (SELECT 1 FROM invoice_items WHERE invoice_id = invoices.id))"
      ),
      db.prepare("DELETE FROM invoices WHERE NOT EXISTS (SELECT 1 FROM invoice_items WHERE invoice_id = invoices.id)"),
      db.prepare(
        "DELETE FROM stock_movements WHERE return_id IN (SELECT id FROM returns WHERE NOT EXISTS (SELECT 1 FROM return_items WHERE return_id = returns.id))"
      ),
      db.prepare("DELETE FROM returns WHERE NOT EXISTS (SELECT 1 FROM return_items WHERE return_id = returns.id)"),
    ]);
    return;
  }

  if (kind === "employees") {
    await db.batch([
      db.prepare("DELETE FROM payroll_payments WHERE employee_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare("DELETE FROM payroll_months WHERE employee_id IN (SELECT value FROM json_each(?))").bind(jsonIds),
      db.prepare("DELETE FROM employees WHERE id IN (SELECT value FROM json_each(?))").bind(jsonIds),
    ]);
    return;
  }

  if (kind === "expenses") {
    await db.prepare("DELETE FROM expenses WHERE id IN (SELECT value FROM json_each(?))").bind(jsonIds).run();
  }
}

export async function importBackupEntities(db, data, now) {
  const added = { parties: 0, products: 0, employees: 0 };
  const skipped = { parties: 0, products: 0, employees: 0 };

  if (data.parties && data.parties.length > 0) {
    const existing = new Set(
      (await db.prepare("SELECT name FROM parties").all()).results.map((r) => r.name.toLowerCase())
    );
    const toInsert = [];
    for (const p of data.parties) {
      const k = p.name.toLowerCase();
      if (existing.has(k)) { skipped.parties++; continue; }
      existing.add(k);
      toInsert.push(p);
    }
    if (toInsert.length > 0) {
      await db
        .prepare(
          "INSERT INTO parties (name, is_customer, is_supplier, phone, national_id, address, note, active, opening_balance, created_at, updated_at) " +
          "SELECT json_extract(value, '$.name'), json_extract(value, '$.is_customer'), json_extract(value, '$.is_supplier'), " +
          "json_extract(value, '$.phone'), json_extract(value, '$.national_id'), json_extract(value, '$.address'), " +
          "json_extract(value, '$.note'), json_extract(value, '$.active'), json_extract(value, '$.opening_balance'), ?, ? " +
          "FROM json_each(?)"
        )
        .bind(now, now, JSON.stringify(toInsert))
        .run();
      added.parties = toInsert.length;
    }
  }

  if (data.products && data.products.length > 0) {
    const existing = new Set(
      (await db.prepare("SELECT name FROM products").all()).results.map((r) => r.name)
    );
    const toInsert = [];
    for (const p of data.products) {
      if (existing.has(p.name)) { skipped.products++; continue; }
      existing.add(p.name);
      toInsert.push(p);
    }
    if (toInsert.length > 0) {
      await db
        .prepare(
          "INSERT OR IGNORE INTO products (name, kind, unit, default_sale_price, default_purchase_price, note, active, created_at, updated_at) " +
          "SELECT json_extract(value, '$.name'), json_extract(value, '$.kind'), json_extract(value, '$.unit'), " +
          "json_extract(value, '$.default_sale_price'), json_extract(value, '$.default_purchase_price'), " +
          "json_extract(value, '$.note'), json_extract(value, '$.active'), ?, ? " +
          "FROM json_each(?)"
        )
        .bind(now, now, JSON.stringify(toInsert))
        .run();
      added.products = toInsert.length;

      const rows = (await db.prepare("SELECT id, name FROM products").all()).results;
      const idByName = new Map(rows.map((r) => [r.name, r.id]));
      const variantsByOldPid = new Map();
      for (const v of data.variants || []) {
        if (!variantsByOldPid.has(v.oldProductId)) variantsByOldPid.set(v.oldProductId, []);
        variantsByOldPid.get(v.oldProductId).push(v);
      }

      const variantRows = [];
      for (const p of toInsert) {
        const newPid = idByName.get(p.name);
        if (!newPid) continue;
        const pVars = p.oldId !== null ? (variantsByOldPid.get(p.oldId) || []) : [];
        if (pVars.length === 0) {
          variantRows.push({ product_id: newPid, name: "", active: 1 });
        } else {
          const seenNames = new Set();
          for (const v of pVars) {
            if (seenNames.has(v.name)) continue;
            seenNames.add(v.name);
            variantRows.push({ product_id: newPid, name: v.name, active: v.active });
          }
        }
      }
      if (variantRows.length > 0) {
        await db
          .prepare(
            "INSERT OR IGNORE INTO variants (product_id, name, active, created_at) " +
            "SELECT json_extract(value, '$.product_id'), json_extract(value, '$.name'), json_extract(value, '$.active'), ? " +
            "FROM json_each(?)"
          )
          .bind(now, JSON.stringify(variantRows))
          .run();
      }
    }
  }

  if (data.employees && data.employees.length > 0) {
    const existing = new Set(
      (await db.prepare("SELECT name FROM employees").all()).results.map((r) => r.name.toLowerCase())
    );
    const toInsert = [];
    for (const e of data.employees) {
      const k = e.name.toLowerCase();
      if (existing.has(k)) { skipped.employees++; continue; }
      existing.add(k);
      toInsert.push(e);
    }
    if (toInsert.length > 0) {
      await db
        .prepare(
          "INSERT INTO employees (name, phone, contract_type, base_rate, overtime_rate, monthly_bonus, note, active, created_at, updated_at) " +
          "SELECT json_extract(value, '$.name'), json_extract(value, '$.phone'), json_extract(value, '$.contract_type'), " +
          "json_extract(value, '$.base_rate'), json_extract(value, '$.overtime_rate'), json_extract(value, '$.monthly_bonus'), " +
          "json_extract(value, '$.note'), json_extract(value, '$.active'), ?, ? " +
          "FROM json_each(?)"
        )
        .bind(now, now, JSON.stringify(toInsert))
        .run();
      added.employees = toInsert.length;
    }
  }

  return { added, skipped };
}

// ---------------------------------------------------------------------------
// Customer top products & bulk stock adjustments
// ---------------------------------------------------------------------------
export async function getCustomerSalesRanking(db, { startIso, endIso }) {
  const results = await db.batch([
    db
      .prepare(
        "SELECT i.party_id AS party_id, p.name AS party_name, SUM(i.total) AS sales_total, COUNT(*) AS invoice_count " +
          "FROM invoices i JOIN parties p ON p.id = i.party_id " +
          "WHERE i.status = 'active' AND i.type = 'sale' AND i.party_id IS NOT NULL " +
          "AND i.invoice_date >= ? AND i.invoice_date <= ? " +
          "GROUP BY i.party_id"
      )
      .bind(startIso, endIso),
    db
      .prepare(
        "SELECT r.party_id AS party_id, SUM(r.total) AS returns_total " +
          "FROM returns r " +
          "WHERE r.status = 'active' AND r.return_date >= ? AND r.return_date <= ? " +
          "GROUP BY r.party_id"
      )
      .bind(startIso, endIso),
  ]);
  return {
    sales: results[0].results,
    returns: results[1].results,
  };
}

export async function getCustomerTopProducts(db, partyId, { startIso, endIso }) {
  const res = await db
    .prepare(
      "SELECT ii.product_name AS product_name, ii.variant_name AS variant_name, ii.unit AS unit, " +
        "SUM(ii.qty_milli) AS qty_milli, SUM(ii.line_total) AS amount_total, COUNT(DISTINCT i.id) AS invoice_count " +
        "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
        "WHERE i.party_id = ? AND i.type = 'sale' AND i.status = 'active' " +
        "AND i.invoice_date >= ? AND i.invoice_date <= ? " +
        "GROUP BY ii.product_name, ii.variant_name, ii.unit"
    )
    .bind(partyId, startIso, endIso)
    .all();
  return res.results;
}

export async function getStocksForVariants(db, variantIds) {
  if (!variantIds.length) return [];
  const jsonIds = JSON.stringify(variantIds);
  const res = await db
    .prepare(
      "SELECT v.id AS variant_id, COALESCE(SUM(sm.qty_milli), 0) AS qty_milli " +
        "FROM variants v LEFT JOIN stock_movements sm ON sm.variant_id = v.id " +
        "WHERE v.id IN (SELECT value FROM json_each(?)) " +
        "GROUP BY v.id"
    )
    .bind(jsonIds)
    .all();
  return res.results;
}

export async function insertBulkAdjustments(db, deltas, date, note, now) {
  if (!deltas.length) return;
  const stmts = deltas.map((d) =>
    db
      .prepare(
        "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
          "VALUES (?, ?, 'adjustment', NULL, ?, ?, ?)"
      )
      .bind(d.variantId, d.delta, date, note, now)
  );
  stmts.push(
    db
      .prepare(
        "INSERT INTO settings (key, value) VALUES ('closed_through_year', ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = CAST(MAX(CAST(settings.value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)"
      )
      .bind(String(year))
  );

  await db.batch(stmts);
}

export async function isFiscalYearClosed(db, fiscalYear) {
  if (!Number.isInteger(fiscalYear)) return false;
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'closed_through_year'")
    .first();
  if (!row || !row.value) return false;
  const closedThrough = Number(row.value);
  return Number.isInteger(closedThrough) && fiscalYear <= closedThrough;
}

// ---------------------------------------------------------------------------
// Archived monthly reports & fiscal year closing
// ---------------------------------------------------------------------------
export async function getArchivedMonthsForYear(db, jalaliYear) {
  const res = await db
    .prepare("SELECT * FROM monthly_report_archives WHERE jalali_year = ? ORDER BY jalali_month")
    .bind(jalaliYear)
    .all();
  return res.results;
}

export async function upsertMonthlyArchives(db, rows, now) {
  if (!rows.length) return;
  const sql =
    "INSERT OR REPLACE INTO monthly_report_archives (" +
      "jalali_year, jalali_month, gross_sales, returns_total, net_sales, purchases_total, " +
      "salaries_total, general_expenses_total, expenses_total, approx_profit, received_payments_total, " +
      "production_qty_milli, production_approx_amount, employee_production_milli, " +
      "top_customers_json, top_products_json, source, created_at" +
    ") SELECT " +
      Array.from({ length: 18 }, (_, i) => "json_extract(value, '$[" + i + "]')").join(", ") +
    " FROM json_each(?)";

  for (let i = 0; i < rows.length; i += 40) {
    const chunk = rows.slice(i, i + 40).map((r) => [
      r.jalali_year,
      r.jalali_month,
      r.gross_sales || 0,
      r.returns_total || 0,
      r.net_sales || 0,
      r.purchases_total || 0,
      r.salaries_total || 0,
      r.general_expenses_total || 0,
      r.expenses_total || 0,
      r.approx_profit || 0,
      r.received_payments_total || 0,
      r.production_qty_milli || 0,
      r.production_approx_amount || 0,
      r.employee_production_milli || 0,
      r.top_customers_json || "[]",
      r.top_products_json || "[]",
      r.source || "backup",
      now,
    ]);
    await db.prepare(sql).bind(JSON.stringify(chunk)).run();
  }
}

export async function getFiscalCloseSnapshot(db, { year, yearEndIso }) {
  const results = await db.batch([
    db.prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE invoice_date <= ?").bind(yearEndIso),
    db.prepare("SELECT COUNT(*) AS cnt FROM returns WHERE return_date <= ?").bind(yearEndIso),
    db.prepare("SELECT COUNT(*) AS cnt FROM payments WHERE payment_date <= ?").bind(yearEndIso),
    db.prepare("SELECT COUNT(*) AS cnt FROM expenses WHERE expense_date <= ?").bind(yearEndIso),
    db.prepare("SELECT COUNT(*) AS cnt FROM stock_movements WHERE movement_date <= ?").bind(yearEndIso),
    db.prepare("SELECT COUNT(*) AS cnt FROM payroll_months WHERE jalali_year <= ?").bind(year),
    db.prepare("SELECT COUNT(*) AS cnt FROM payroll_payments WHERE jalali_year <= ?").bind(year),
    db.prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE type = 'sale' AND status = 'active' AND shipped = 0 AND invoice_date <= ?").bind(yearEndIso),
    db.prepare(
      "SELECT p.id AS id, p.name AS name, " +
        "p.opening_balance " +
        "+ COALESCE((SELECT SUM(CASE i.type WHEN 'sale' THEN i.total ELSE -i.total END) FROM invoices i WHERE i.party_id = p.id AND i.status = 'active' AND i.invoice_date <= ?), 0) " +
        "- COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.party_id = p.id AND r.status = 'active' AND r.return_date <= ?), 0) " +
        "+ COALESCE((SELECT SUM(CASE y.direction WHEN 'out' THEN y.amount ELSE -y.amount END) FROM payments y WHERE y.party_id = p.id AND y.status = 'active' AND y.payment_date <= ?), 0) AS balance_end " +
        "FROM parties p ORDER BY p.id"
    ).bind(yearEndIso, yearEndIso, yearEndIso),
    db.prepare(
      "SELECT v.id AS variant_id, COALESCE(SUM(sm.qty_milli), 0) AS qty_end " +
        "FROM variants v LEFT JOIN stock_movements sm ON sm.variant_id = v.id AND sm.movement_date <= ? " +
        "GROUP BY v.id HAVING COALESCE(SUM(sm.qty_milli), 0) != 0"
    ).bind(yearEndIso),
  ]);
  return {
    counts: {
      invoices: results[0].results[0]?.cnt || 0,
      returns: results[1].results[0]?.cnt || 0,
      payments: results[2].results[0]?.cnt || 0,
      expenses: results[3].results[0]?.cnt || 0,
      stockMovements: results[4].results[0]?.cnt || 0,
      payrollMonths: results[5].results[0]?.cnt || 0,
      payrollPayments: results[6].results[0]?.cnt || 0,
    },
    unshippedSales: results[7].results[0]?.cnt || 0,
    partyBalances: results[8].results,
    variantStocks: results[9].results,
  };
}

export async function applyFiscalYearClose(db, { year, yearEndIso, nextYearStartIso, partyUpdates, stockOpenings, now }) {
  const stmts = [];

  for (let i = 0; i < partyUpdates.length; i += 200) {
    const chunk = partyUpdates.slice(i, i + 200).map((p) => [p.id, p.opening_balance]);
    stmts.push(
      db
        .prepare(
          "WITH upd AS (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS ob FROM json_each(?)) " +
            "UPDATE parties SET opening_balance = (SELECT ob FROM upd WHERE upd.id = parties.id), updated_at = ? " +
            "WHERE id IN (SELECT id FROM upd)"
        )
        .bind(JSON.stringify(chunk), now)
    );
  }

  stmts.push(
    db.prepare("UPDATE payments SET invoice_id = NULL WHERE invoice_id IN (SELECT id FROM invoices WHERE invoice_date <= ?)").bind(yearEndIso),
    db.prepare("UPDATE stock_movements SET invoice_id = NULL WHERE invoice_id IN (SELECT id FROM invoices WHERE invoice_date <= ?)").bind(yearEndIso),
    db.prepare("UPDATE stock_movements SET return_id = NULL WHERE return_id IN (SELECT id FROM returns WHERE return_date <= ?)").bind(yearEndIso),
    db.prepare("DELETE FROM payments WHERE payment_date <= ?").bind(yearEndIso),
    db.prepare("DELETE FROM stock_movements WHERE movement_date <= ?").bind(yearEndIso),
    db.prepare("DELETE FROM return_items WHERE return_id IN (SELECT id FROM returns WHERE return_date <= ?)").bind(yearEndIso),
    db.prepare("DELETE FROM returns WHERE return_date <= ?").bind(yearEndIso),
    db.prepare("DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE invoice_date <= ?)").bind(yearEndIso),
    db.prepare("DELETE FROM invoices WHERE invoice_date <= ?").bind(yearEndIso),
    db.prepare("DELETE FROM expenses WHERE expense_date <= ?").bind(yearEndIso),
    db.prepare("DELETE FROM payroll_payments WHERE jalali_year <= ?").bind(year),
    db.prepare("DELETE FROM payroll_months WHERE jalali_year <= ?").bind(year)
  );

  const stockNote = "موجودی اول دوره سال " + (year + 1);
  for (let i = 0; i < stockOpenings.length; i += 200) {
    const chunk = stockOpenings.slice(i, i + 200).map((v) => [v.variant_id, v.qty_end]);
    stmts.push(
      db
        .prepare(
          "INSERT INTO stock_movements (variant_id, qty_milli, reason, invoice_id, movement_date, note, created_at) " +
            "SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), 'adjustment', NULL, ?, ?, ? FROM json_each(?)"
        )
        .bind(nextYearStartIso, stockNote, now, JSON.stringify(chunk))
    );
  }

  await db.batch(stmts);
}
