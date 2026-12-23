import { randomUUID } from "node:crypto";
import { shipmentsToBill } from "./to-do-lists";
import { allPicked, checkFilter, checkFilterAssets, filteredMarker, inClause, pickMany, pickSort, sortSelect, type SortOption } from "./list-sort";
import { pendingProofsPanel } from "./booking-proofs-panel";
import { philippineToday } from "./finance-dates";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
import { z, ZodError } from "zod";

import {
  authenticate,
  AdminError,
  canonicalOrigin,
  adminOriginAllowed,
  checkCsrf,
  csrfToken,
  type AdminEnv,
  canMutateAdmin,
  canDeleteAdmin,
  requireAdminDelete,
  requireAdminMutation,
} from "./security";

import type { RecordData } from "./validation";
import { esc, hidden, page, pesos } from "./ui";
import { invoiceMessages } from "./customer-messages";
import { resendSender } from "./email-verification";
import { emailMessage, messagesEmailed, sendButtons, sendButtonsScript } from "./send-buttons";
import { copyButton, copyScript } from "./shipping-instructions";
import { proofCell, proofCss, readProofs } from "./payment-proof";
import { splitFreightCharge } from "./transfer-fees";
import { compactListCss } from "./compact-list";
import { invoiceDetailsCard, invoiceMessageFor, invoiceViewCss, statusTones } from "./invoice-view";
import { cargoItemSql } from "./shipment-cargo";
import { discountLabel } from "./special-discount";

const route = "/admin/invoices";

const invoiceStatuses = [
  "Draft",
  "Unpaid",
  "Partial",
  "Paid",
] as const;

/** Clients pay KargoDoor by GCash or bank transfer to UnionBank only (Em, 2026-11-03). */
export const clientPaymentMethods = ["GCash", "Bank Transfer"] as const;
export const paymentMethodLabel = (method: string) => (method === "Bank Transfer" ? "Bank Transfer (UnionBank)" : method);

export const paymentMethods = [
  "Cash",
  "Bank Transfer",
  "GCash",
  "Maya",
  "Other",
] as const;

const required = (max: number) =>
  z.string().trim().min(1).max(max);

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

/*
 * Allows:
 * - YYYY-MM-DD
 * - ""
 * - null
 *
 * Blank becomes null.
 *
 * Accepting null also makes already-transformed
 * values safe if they pass through validation again.
 */
const optionalDate = z
  .union([z.string().trim(), z.null()])
  .refine(
    (value) =>
      value === null ||
      value === "" ||
      isValidDate(value),
    "Enter a valid date",
  )
  .transform((value) => (value === "" ? null : value));

const money = required(30)
  .regex(
    /^\d+(\.\d{1,2})?$/,
    "Use a non-negative peso amount with at most 2 decimals",
  )
  .transform((value) => {
    const [whole, fraction = ""] = value.split(".");

    return (
      Number(whole) * 100 +
      Number(fraction.padEnd(2, "0"))
    );
  })
  .refine(
    (value) =>
      Number.isSafeInteger(value) &&
      value <= 100_000_000_000,
    "Amount is too large",
  );

const invoiceSchema = z
  .object({
    shipment_id: z.string().uuid(),
    // Blank delivery saves as ₱0 (Em, 2026-12-13).
    delivery_charge: z.preprocess((value) => String(value ?? "").trim() || "0", money),
    other_charge: money,
    status: z.enum(["Draft", "Unpaid"]),
    issued_at: optionalDate,
    due_at: optionalDate,
  })
  .strict()
  .superRefine((values, ctx) => {
    if (values.status === "Unpaid" && !values.issued_at) {
      ctx.addIssue({
        code: "custom",
        path: ["issued_at"],
        message:
          "Issue date is required for an unpaid invoice",
      });
    }

    if (
      values.issued_at &&
      values.due_at &&
      values.due_at < values.issued_at
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["due_at"],
        message:
          "Due date cannot be before the issue date",
      });
    }
  });

const paymentSchema = z
  .object({
    invoice_id: z.string().uuid(),

    amount: money.refine(
      (value) => value > 0,
      "Payment must be greater than zero",
    ),

    payment_method: z.enum(paymentMethods),

    reference_number: z
      .string()
      .trim()
      .max(160)
      .transform((value) => value || null),

    payment_date: optionalDate.refine(
      (value) => value !== null,
      "Payment date is required",
    ),

    notes: z
      .string()
      .trim()
      .max(1000)
      .transform((value) => value || null),
  })
  .strict();

const issueSchema = z
  .object({
    invoice_id: z.string().uuid(),

    issued_at: optionalDate.refine(
      (value) => value !== null,
      "Issue date is required",
    ),

    due_at: optionalDate,
  })
  .strict()
  .superRefine((values, ctx) => {
    if (
      values.due_at &&
      values.issued_at &&
      values.due_at < values.issued_at
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["due_at"],
        message:
          "Due date cannot be before the issue date",
      });
    }
  });

const invoiceKeys = [
  "shipment_id",
  "delivery_charge",
  "other_charge",
  "status",
  "issued_at",
  "due_at",
];

const paymentKeys = [
  "invoice_id",
  "amount",
  "payment_method",
  "reference_number",
  "payment_date",
  "notes",
];

const issueKeys = [
  "invoice_id",
  "issued_at",
  "due_at",
];

function parse(
  form: URLSearchParams,
  action: "invoice" | "payment" | "issue",
) {
  const keys =
    action === "invoice"
      ? invoiceKeys
      : action === "payment"
        ? paymentKeys
        : issueKeys;

  const allowed = new Set([
    "csrf",
    "action",
    ...keys,
  ]);

  for (const key of form.keys()) {
    if (
      !allowed.has(key) ||
      form.getAll(key).length !== 1
    ) {
      throw new AdminError(
        "Unexpected or repeated form field.",
      );
    }
  }

  const raw = Object.fromEntries(
    keys.map((key) => [
      key,
      form.get(key) ?? "",
    ]),
  );

  if (action === "invoice") {
    return invoiceSchema.parse(raw);
  }

  if (action === "payment") {
    return paymentSchema.parse(raw);
  }

  return issueSchema.parse(raw);
}

async function readForm(
  request: Request,
  env: AdminEnv,
  userId: string,
) {
  const requestOrigin = new URL(request.url).origin;

  /*
   * Actual request must be served from the
   * configured KargoDoor Admin origin.
   */
  if (!adminOriginAllowed(env, requestOrigin)) {
    throw new AdminError(
      "Admin request origin is invalid.",
      403,
    );
  }

  /*
   * Reject requests explicitly reported
   * by the browser as cross-site.
   */
  const fetchSite =
    request.headers.get("sec-fetch-site");

  if (fetchSite === "cross-site") {
    throw new AdminError(
      "Cross-site form submission rejected.",
      403,
    );
  }

  const originHeader =
    request.headers.get("origin");

  /*
   * Safari may send:
   *
   * Origin: null
   * Sec-Fetch-Site: same-origin
   *
   * This is accepted because Cloudflare Access,
   * request-origin validation and the CSRF token
   * remain mandatory.
   */
  if (originHeader && originHeader !== "null") {
    let submittedOrigin: string;

    try {
      submittedOrigin = new URL(originHeader).origin;
    } catch {
      throw new AdminError(
        "Invalid form origin.",
        403,
      );
    }

    if (submittedOrigin !== requestOrigin) {
      throw new AdminError(
        "Cross-site form submission rejected.",
        403,
      );
    }
  }

  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (
    contentType !==
    "application/x-www-form-urlencoded"
  ) {
    throw new AdminError(
      "Unsupported form format.",
      415,
    );
  }

  const contentLength = Number(
    request.headers.get("content-length") ?? 0,
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > 24_000
  ) {
    throw new AdminError(
      "Form is too large.",
      413,
    );
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw new AdminError("Form is empty.");
  }

  const chunks: Uint8Array[] = [];
  let length = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;

    length += value.length;

    if (length > 24_000) {
      await reader.cancel();

      throw new AdminError(
        "Form is too large.",
        413,
      );
    }

    chunks.push(value);
  }

  const form = new URLSearchParams(
    Buffer.concat(chunks).toString("utf8"),
  );

  checkCsrf(
    env,
    userId,
    route,
    form.get("csrf") ?? "",
  );

  return form;
}

export async function createInvoice(
  db: D1Database,
  raw: unknown,
  adminId: string,
) {
  const values =
    typeof (
      raw as {
        delivery_charge?: unknown;
      }
    )?.delivery_charge === "number"
      ? (raw as z.infer<typeof invoiceSchema>)
      : invoiceSchema.parse(raw);

  const shipment = await db
    .prepare(
      `
      SELECT
        s.id,
        s.customer_id,
        s.tracking_number,
        s.shipping_charge,
        s.discount_amount,
        s.discount_percent,
        s.additional_fee,
        s.additional_fee_label,
        c.customer_code,
        c.full_name
      FROM shipments s
      JOIN customers c
        ON c.id = s.customer_id
      WHERE s.id = ?
      LIMIT 1
      `,
    )
    .bind(values.shipment_id)
    .first<RecordData>();

  if (!shipment) {
    throw new AdminError(
      "Choose an existing shipment.",
      404,
    );
  }

  const id = randomUUID();
  const timestamp = new Date().toISOString();

  const number =
    `INV-${philippineToday(new Date(timestamp))
      .replaceAll("-", "")}-${id
      .slice(0, 8)
      .toUpperCase()}`;

  const baseTotal =
    Number(shipment.shipping_charge) +
    values.delivery_charge;

  const grandTotal =
    baseTotal + values.other_charge;

  const snapshot = {
    invoice_number: number,
    customer_id: shipment.customer_id,
    shipment_id: shipment.id,
    tracking_number: shipment.tracking_number,
    customer_code: shipment.customer_code,
    customer_name: shipment.full_name,
    kargodoor_charge: shipment.shipping_charge,
    discount_amount: Number(shipment.discount_amount ?? 0),
    delivery_charge: values.delivery_charge,
    other_charge: values.other_charge,
    invoice_total: grandTotal,
    status: values.status,
    issued_at: values.issued_at,
    due_at: values.due_at,
  };

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `
        INSERT INTO invoices (
          id,
          invoice_number,
          customer_id,
          shipment_id,
          subtotal,
          delivery_charge,
          total,
          status,
          issued_at,
          due_at,
          created_at,
          updated_at,
          other_charge,
          discount_amount,
          discount_reason,
          other_charge_label
        )
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `,
      )
      .bind(
        id,
        number,
        shipment.customer_id,
        shipment.id,
        shipment.shipping_charge,
        values.delivery_charge,
        baseTotal,
        values.status,
        values.issued_at,
        values.due_at,
        timestamp,
        timestamp,
        values.other_charge,
        Number(shipment.discount_amount ?? 0),
        Number(shipment.discount_amount ?? 0) > 0 ? discountLabel(shipment.discount_percent) : null,
        // The shipment's additional fee label goes with it when the other charge is that fee.
        values.other_charge > 0 && values.other_charge === Number(shipment.additional_fee ?? 0) ? (shipment.additional_fee_label ?? "Additional fee") : null,
      ),

    db
      .prepare(
        `
        INSERT INTO activity_log (
          id,
          admin_user_id,
          action,
          entity_type,
          entity_id,
          old_value,
          new_value,
          notes,
          created_at
        )
        VALUES (?,?,?,?,?,NULL,?,?,?)
        `,
      )
      .bind(
        randomUUID(),
        adminId,
        "create_invoice",
        "invoices",
        id,
        JSON.stringify(snapshot),
        null,
        timestamp,
      ),
  ];

  if (values.status === "Unpaid") {
    statements.push(
      db
        .prepare(
          `
          UPDATE shipments
          SET
            payment_status = 'Unpaid',
            updated_at = ?
          WHERE id = ?
          `,
        )
        .bind(timestamp, shipment.id),
    );
  }

  try {
    await db.batch(statements);
  } catch (error) {
    if (
      String(error).includes("UNIQUE constraint")
    ) {
      throw new AdminError(
        "This shipment already has an invoice.",
        409,
      );
    }

    throw error;
  }

  return id;
}

export async function recordPayment(
  db: D1Database,
  raw: unknown,
  adminId: string,
) {
  const values =
    typeof (
      raw as {
        amount?: unknown;
      }
    )?.amount === "number"
      ? (raw as z.infer<typeof paymentSchema>)
      : paymentSchema.parse(raw);

  const invoice = await db
    .prepare(
      `
      SELECT
        i.*,
        COALESCE(SUM(p.amount),0) AS amount_paid
      FROM invoices i
      LEFT JOIN payments p
        ON p.invoice_id = i.id
      WHERE i.id = ? AND i.archived_at IS NULL
      GROUP BY i.id
      `,
    )
    .bind(values.invoice_id)
    .first<RecordData>();

  if (!invoice) {
    throw new AdminError(
      "Invoice not found.",
      404,
    );
  }

  const issuingDraft = invoice.status === "Draft";

  if (invoice.status === "Paid") {
    throw new AdminError(
      "This invoice is already fully paid.",
      409,
    );
  }

  const grandTotal =
    Number(invoice.total) +
    Number(invoice.other_charge);

  const remaining =
    grandTotal -
    Number(invoice.amount_paid);

  if (values.amount > remaining) {
    throw new AdminError(
      "Payment cannot exceed the remaining balance.",
      409,
    );
  }

  const id = randomUUID();
  const timestamp = new Date().toISOString();

  const payment = {
    ...values,
    id,
    customer_id: invoice.customer_id,
  };

  /*
   * A payment on a Draft invoice issues it first, dated on the payment
   * date, so the admin does not have to issue it in a separate step.
   */
  const issueStatements = issuingDraft
    ? [
        db
          .prepare(
            `
            UPDATE invoices
            SET
              status = 'Unpaid',
              issued_at = COALESCE(issued_at, ?),
              updated_at = ?
            WHERE
              id = ?
              AND status = 'Draft'
              AND archived_at IS NULL
            `,
          )
          .bind(
            values.payment_date,
            timestamp,
            invoice.id,
          ),
        db
          .prepare(
            `
            INSERT INTO activity_log (
              id,
              admin_user_id,
              action,
              entity_type,
              entity_id,
              old_value,
              new_value,
              notes,
              created_at
            )
            VALUES (?,?,?,?,?,?,?,?,?)
            `,
          )
          .bind(
            randomUUID(),
            adminId,
            "issue_invoice",
            "invoices",
            invoice.id,
            JSON.stringify({ status: "Draft" }),
            JSON.stringify({
              status: "Unpaid",
              issued_at: invoice.issued_at ?? values.payment_date,
              due_at: invoice.due_at ?? null,
            }),
            "Issued automatically when a payment was recorded.",
            timestamp,
          ),
      ]
    : [];

  const statements = [
    ...issueStatements,
    db
      .prepare(
        `
        INSERT INTO payments (
          id,
          invoice_id,
          customer_id,
          amount,
          payment_method,
          reference_number,
          payment_date,
          notes,
          created_at
        )
        SELECT ?,?,?,?,?,?,?,?,?
        WHERE EXISTS (
          SELECT 1
          FROM invoices i
          WHERE
            i.id = ?
            AND i.status IN ('Unpaid','Partial')
            AND ? <= (
              i.total +
              i.other_charge -
              COALESCE(
                (
                  SELECT SUM(amount)
                  FROM payments
                  WHERE invoice_id = i.id
                ),
                0
              )
            )
        )
        `,
      )
      .bind(
        id,
        invoice.id,
        invoice.customer_id,
        values.amount,
        values.payment_method,
        values.reference_number,
        values.payment_date,
        values.notes,
        timestamp,
        invoice.id,
        values.amount,
      ),

    db
      .prepare(
        `
        UPDATE invoices
        SET
          status =
            CASE
              WHEN
                COALESCE(
                  (
                    SELECT SUM(amount)
                    FROM payments
                    WHERE invoice_id = ?
                  ),
                  0
                )
                >= total + other_charge
              THEN 'Paid'
              ELSE 'Partial'
            END,
          updated_at = ?
        WHERE
          id = ?
          AND status IN ('Unpaid','Partial')
        `,
      )
      .bind(
        invoice.id,
        timestamp,
        invoice.id,
      ),

    db
      .prepare(
        `
        UPDATE shipments
        SET
          payment_status =
            CASE
              WHEN
                COALESCE(
                  (
                    SELECT SUM(amount)
                    FROM payments
                    WHERE invoice_id = ?
                  ),
                  0
                )
                >=
                (
                  SELECT total + other_charge
                  FROM invoices
                  WHERE id = ?
                )
              THEN 'Paid'
              ELSE 'Partial'
            END,
          updated_at = ?
        WHERE id = ?
        `,
      )
      .bind(
        invoice.id,
        invoice.id,
        timestamp,
        invoice.shipment_id,
      ),

    db
      .prepare(
        `
        INSERT INTO activity_log (
          id,
          admin_user_id,
          action,
          entity_type,
          entity_id,
          old_value,
          new_value,
          notes,
          created_at
        )
        SELECT ?,?,?,?,?,?,?,NULL,?
        WHERE EXISTS (
          SELECT 1
          FROM payments
          WHERE id = ?
        )
        `,
      )
      .bind(
        randomUUID(),
        adminId,
        "record_payment",
        "payments",
        id,
        null,
        JSON.stringify(payment),
        timestamp,
        id,
      ),

    db
      .prepare(
        `
        INSERT INTO activity_log (
          id,
          admin_user_id,
          action,
          entity_type,
          entity_id,
          old_value,
          new_value,
          notes,
          created_at
        )
        SELECT
          ?,?,?,?,?,?,
          json_object(
            'status',
            (
              SELECT status
              FROM invoices
              WHERE id = ?
            )
          ),
          NULL,
          ?
        WHERE EXISTS (
          SELECT 1
          FROM payments
          WHERE id = ?
        )
        `,
      )
      .bind(
        randomUUID(),
        adminId,
        "change_invoice_status",
        "invoices",
        invoice.id,
        JSON.stringify({
          status: invoice.status,
        }),
        invoice.id,
        timestamp,
        id,
      ),
  ];

  const result = await db.batch(statements);

  if (!result[issueStatements.length]?.meta.changes) {
    throw new AdminError(
      "Invoice changed while the payment was being saved. Reload and try again.",
      409,
    );
  }

  return String(invoice.id);
}

const paymentEditSchema = z.object({
  payment_id: z.string().uuid(),
  revision: z.string().min(1).max(40),
});

/**
 * Corrects or removes a recorded payment on its invoice (Em, 2026-12-22: the
 * payment method could not be fixed once saved). The invoice and shipment
 * payment status follow the new total. The activity log keeps the old values.
 */
export async function changePayment(db: D1Database, form: URLSearchParams, adminId: string) {
  const removing = form.get("action") === "remove_payment";
  const fields = removing
    ? ["payment_id", "revision", "confirm"]
    : ["payment_id", "revision", ...paymentKeys.filter((key) => key !== "invoice_id")];
  for (const key of form.keys()) {
    if (!["csrf", "action", ...fields].includes(key) || form.getAll(key).length !== 1)
      throw new AdminError("Unexpected or repeated form field.");
  }
  const { payment_id: paymentId, revision } = paymentEditSchema.parse({ payment_id: form.get("payment_id"), revision: form.get("revision") });
  if (removing && form.get("confirm") !== "yes") throw new AdminError("Tick the box to confirm removing this payment.");
  const old = await db.prepare(`SELECT id, invoice_id, customer_id, amount, payment_method, reference_number, payment_date, notes, created_at
    FROM payments WHERE id = ?`).bind(paymentId).first<RecordData>();
  if (!old) throw new AdminError("Payment not found.", 404);
  const invoiceId = String(old.invoice_id);
  const invoice = await db.prepare(`SELECT status, shipment_id, archived_at, updated_at, total + other_charge AS grand,
      (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = i.id AND id != ?) AS others
    FROM invoices i WHERE i.id = ?`).bind(paymentId, invoiceId).first<RecordData>();
  if (!invoice) throw new AdminError("Invoice not found.", 404);
  if (invoice.status === "Void" || invoice.archived_at) throw new AdminError("This invoice is voided or archived, so its payments cannot be changed.", 409);
  if (invoice.updated_at !== revision) throw new AdminError("This invoice changed since you opened it. Reload it and try again.", 409);

  const values = removing ? null : paymentSchema.parse(Object.fromEntries(
    paymentKeys.map((key) => [key, key === "invoice_id" ? invoiceId : form.get(key) ?? ""]),
  ));
  const others = Number(invoice.others);
  const paid = others + (values?.amount ?? 0);
  if (values && paid > Number(invoice.grand)) throw new AdminError("The payments cannot be more than the invoice total.", 409);
  const status = paid >= Number(invoice.grand) ? "Paid" : paid > 0 ? "Partial" : "Unpaid";
  const previousTime = Date.parse(revision);
  const now = new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
  // Every statement checks the revision, so a save from another tab in between changes nothing.
  const unchanged = "EXISTS (SELECT 1 FROM invoices WHERE id = ? AND updated_at = ?)";
  const log = (action: string, entity: string, entityId: string, before: unknown, after: unknown) => db.prepare(`INSERT INTO activity_log
      (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at)
      SELECT ?,?,?,?,?,?,?,NULL,? WHERE ${unchanged}`)
    .bind(randomUUID(), adminId, action, entity, entityId, JSON.stringify(before), after === null ? null : JSON.stringify(after), now, invoiceId, revision);
  const results = await db.batch([
    log(removing ? "remove_payment" : "edit_payment", "payments", paymentId, old, values),
    ...(status !== invoice.status ? [log("change_invoice_status", "invoices", invoiceId, { status: invoice.status }, { status })] : []),
    ...(values
      ? [db.prepare(`UPDATE payments SET amount = ?, payment_method = ?, reference_number = ?, payment_date = ?, notes = ? WHERE id = ? AND ${unchanged}`)
        .bind(values.amount, values.payment_method, values.reference_number, values.payment_date, values.notes, paymentId, invoiceId, revision)]
      : [
        db.prepare(`DELETE FROM payment_proofs WHERE entity_type = 'payment' AND entity_id = ? AND ${unchanged}`).bind(paymentId, invoiceId, revision),
        db.prepare(`DELETE FROM payments WHERE id = ? AND ${unchanged}`).bind(paymentId, invoiceId, revision),
      ]),
    db.prepare(`UPDATE shipments SET payment_status = ?, updated_at = ? WHERE id = ? AND ${unchanged}`)
      .bind(status, now, invoice.shipment_id, invoiceId, revision),
    db.prepare("UPDATE invoices SET status = ?, updated_at = ? WHERE id = ? AND updated_at = ?").bind(status, now, invoiceId, revision),
  ]);
  if (results.at(-1)?.meta.changes !== 1) throw new AdminError("This invoice changed while saving. Reload it and try again.", 409);
  return invoiceId;
}

// On a phone each payment is a small card, so Edit is visible without scrolling sideways.
const paymentHistoryCss = `<style>
@media(max-width:620px){.payment-history table{min-width:0!important}.payment-history thead{display:none}
.payment-history tr{display:grid;gap:10px;padding:12px;border-bottom:1px solid #d5e4ed}
.payment-history td{display:block;min-width:0;padding:0;border:0}.payment-history td[data-label]::before{content:attr(data-label);display:block;font-size:1rem;color:#3d3d3a}}
</style>`;

/** "Edit payment" box under Payment history. */
function editPaymentForm(csrf: string, invoice: RecordData, payment: RecordData, canRemove: boolean) {
  const base = `${hidden("csrf", csrf)}${hidden("payment_id", payment.id)}${hidden("revision", invoice.updated_at)}`;
  return `<div class="card" id="edit-payment"><h3>Edit payment</h3>
    <form method="post" action="${route}">${base}${hidden("action", "edit_payment")}
      <div class="grid">
        <label>Payment date *<input type="date" name="payment_date" value="${esc(payment.payment_date)}" required></label>
        <label>Amount (PHP) *<input name="amount" inputmode="decimal" value="${(Number(payment.amount) / 100).toFixed(2)}" required></label>
        <label>Method *<select name="payment_method">${paymentMethods.map((method) => `<option value="${esc(method)}"${method === payment.payment_method ? " selected" : ""}>${esc(method === "Cash" ? "Cash (owners)" : paymentMethodLabel(method))}</option>`).join("")}</select></label>
        <label>Reference number<input name="reference_number" maxlength="160" value="${esc(payment.reference_number)}"></label>
        <label class="wide">Notes<textarea name="notes" maxlength="1000">${esc(payment.notes)}</textarea></label>
      </div>
      <div class="actions"><button>Save payment</button><a href="${route}?id=${esc(invoice.id)}#payment-history">Cancel</a></div>
    </form>
    ${canRemove ? `<details><summary>Remove this payment</summary>
      <form method="post" action="${route}">${base}${hidden("action", "remove_payment")}
        <p>Use this only if the payment never happened. The invoice goes back to unpaid for this amount, and its proof file is deleted.</p>
        <label class="payment-confirm"><input type="checkbox" name="confirm" value="yes" required> Yes, remove ${esc(pesos(payment.amount))}</label>
        <div class="actions"><button>Remove payment</button></div>
      </form></details><style>.payment-confirm{display:flex;align-items:center;gap:8px}.payment-confirm input{width:auto;margin:0}</style>` : ""}
  </div>`;
}

export async function voidInvoice(
  db: D1Database,
  id: string,
  revision: string,
  adminId: string,
) {
  const existing = await db
    .prepare(
      `
      SELECT *
      FROM invoices
      WHERE id = ?
      `,
    )
    .bind(id)
    .first<RecordData>();

  if (!existing) {
    throw new AdminError(
      "Invoice not found.",
      404,
    );
  }

  if (existing.updated_at !== revision) {
    throw new AdminError(
      "Another admin changed this invoice. Reload it before voiding.",
      409,
    );
  }

  if (existing.status === "Void" || existing.archived_at) {
    throw new AdminError("This invoice is already voided or archived.", 409);
  }

  const timestamp = new Date().toISOString();

  const next = { ...existing, status: "Void", updated_at: timestamp };
  const result = await db.batch([
    db.prepare(`INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ? AND updated_at = ?)`)
      .bind(randomUUID(), adminId, "void", "invoices", id, JSON.stringify(existing), JSON.stringify(next), "Invoice voided; payment history preserved.", timestamp, id, revision),
    db.prepare("UPDATE invoices SET status = 'Void', updated_at = ? WHERE id = ? AND updated_at = ?")
      .bind(timestamp, id, revision),
  ]);
  if (!result.at(-1)?.meta.changes) throw new AdminError("Another admin changed this invoice. Reload it before voiding.", 409);

}

export async function archiveInvoice(
  db: D1Database,
  id: string,
  revision: string,
  adminId: string,
) {
  const existing = await db.prepare("SELECT * FROM invoices WHERE id = ?").bind(id).first<RecordData>();
  if (!existing) throw new AdminError("Invoice not found.", 404);
  if (existing.updated_at !== revision) throw new AdminError("Another admin changed this invoice. Reload and try again.", 409);
  // Archived invoices leave finance totals, so only invoices with no live money can be archived.
  if (existing.status !== "Draft" && existing.status !== "Void")
    throw new AdminError("Void this invoice before archiving it. Only Draft or Void invoices can be archived.", 409);
  const timestamp = new Date().toISOString();
  const next = { ...existing, archived_at: timestamp, updated_at: timestamp };
  const result = await db.batch([
    db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,old_value,new_value,notes,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ? AND updated_at = ?)")
      .bind(randomUUID(), adminId, "archive", "invoices", id, JSON.stringify(existing), JSON.stringify(next), "Invoice archived; payment history preserved.", timestamp, id, revision),
    db.prepare("UPDATE invoices SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ?").bind(timestamp, timestamp, id, revision),
  ]);
  if (!result.at(-1)?.meta.changes) throw new AdminError("Another admin changed this invoice. Reload and try again.", 409);
}

export async function issueInvoice(
  db: D1Database,
  raw: unknown,
  adminId: string,
) {
  const values = issueSchema.parse(raw);
  const timestamp = new Date().toISOString();

  const result = await db.batch([
    db
      .prepare(
        `
        UPDATE invoices
        SET
          status = 'Unpaid',
          issued_at = ?,
          due_at = ?,
          updated_at = ?
        WHERE
          id = ?
          AND status = 'Draft'
        `,
      )
      .bind(
        values.issued_at,
        values.due_at,
        timestamp,
        values.invoice_id,
      ),

    db
      .prepare(
        `
        UPDATE shipments
        SET
          payment_status = 'Unpaid',
          updated_at = ?
        WHERE id = (
          SELECT shipment_id
          FROM invoices
          WHERE
            id = ?
            AND status = 'Unpaid'
        )
        `,
      )
      .bind(
        timestamp,
        values.invoice_id,
      ),

    db
      .prepare(
        `
        INSERT INTO activity_log (
          id,
          admin_user_id,
          action,
          entity_type,
          entity_id,
          old_value,
          new_value,
          notes,
          created_at
        )
        SELECT ?,?,?,?,?,?,?,NULL,?
        WHERE EXISTS (
          SELECT 1
          FROM invoices
          WHERE
            id = ?
            AND status = 'Unpaid'
            AND updated_at = ?
        )
        `,
      )
      .bind(
        randomUUID(),
        adminId,
        "issue_invoice",
        "invoices",
        values.invoice_id,
        JSON.stringify({
          status: "Draft",
        }),
        JSON.stringify({
          status: "Unpaid",
          issued_at: values.issued_at,
          due_at: values.due_at,
        }),
        timestamp,
        values.invoice_id,
        timestamp,
      ),
  ]);

  if (!result[0]?.meta.changes) {
    throw new AdminError(
      "Only a Draft invoice can be issued.",
      409,
    );
  }

  return values.invoice_id;
}

function paymentForm(
  env: AdminEnv,
  userId: string,
  invoice: RecordData,
) {
  if (
    invoice.status === "Paid" ||
    invoice.status === "Void" ||
    invoice.archived_at
  ) {
    return "";
  }

  const today = philippineToday();

  return `
    <section class="invoice-pay">
      <h2>Record payment</h2>
      ${invoice.status === "Draft"
        ? '<p class="muted">This invoice is still a Draft. Recording a payment issues it automatically, dated on the payment date.</p>'
        : ""}

      <form method="post" action="${route}">
        ${hidden(
          "csrf",
          csrfToken(env, userId, route),
        )}

        ${hidden("action", "payment")}
        ${hidden("invoice_id", invoice.id)}

        <div class="grid">
          <label>
            Payment date *
            <input
              type="date"
              name="payment_date"
              value="${today}"
              required
            >
          </label>

          <label>
            Amount (PHP) *
            <input
              name="amount"
              inputmode="decimal"
              required
            >
          </label>

          <label>
            Method *
            <select name="payment_method">
              ${clientPaymentMethods
                .map(
                  (value) =>
                    `<option value="${esc(value)}">${esc(paymentMethodLabel(value))}</option>`,
                )
                .join("")}
            </select>
          </label>

          <label>
            Reference number
            <input
              name="reference_number"
              maxlength="160"
            >
          </label>

          <label class="wide">
            Notes
            <textarea
              name="notes"
              maxlength="1000"
            ></textarea>
          </label>
        </div>

        <div class="actions">
          <button>Record payment</button>
        </div>
      </form>
    </section>
  `;
}

function issueForm(
  env: AdminEnv,
  userId: string,
  invoice: RecordData,
) {
  if (invoice.status !== "Draft") {
    return "";
  }

  const today = philippineToday();

  return `
    <section class="invoice-issue">
      <h2>Issue invoice</h2>

      <form method="post" action="${route}">
        ${hidden(
          "csrf",
          csrfToken(env, userId, route),
        )}

        ${hidden("action", "issue")}
        ${hidden("invoice_id", invoice.id)}

        <div class="grid">
          <label>
            Issue date *
            <input
              type="date"
              name="issued_at"
              value="${today}"
              required
            >
          </label>

          <label>
            Due date
            <input
              type="date"
              name="due_at"
            >
          </label>
        </div>

        <p class="muted">
          Due date is optional.
        </p>

        <div class="actions">
          <button>Issue invoice</button>
        </div>
      </form>
    </section>
  `;
}

async function detail(
  db: D1Database,
  env: AdminEnv,
  user: {
    id: string;
    name: string;
    role: "owner" | "admin" | "viewer" | "staff";
  },
  id: string,
  saved: string,
  confirming: "" | "archive" | "void",
  editingPayment = "",
) {
  if (!/^[\da-f-]{36}$/i.test(id)) {
    throw new AdminError(
      "Invalid invoice ID.",
    );
  }

  const invoice = await db
    .prepare(
      `
      SELECT
        i.*,
        c.customer_code,
        c.full_name,
        c.company_name,
        c.email AS customer_email,
        c.mobile AS customer_mobile,
        s.tracking_number,
        s.service_type,
        s.china_warehouse,
        s.status AS shipment_status,
        s.package_quantity,
        s.gross_dimensions,
        s.cbm,
        s.weight_kg,
        s.verified_cbm,
        s.verified_weight_kg,
        ${cargoItemSql} AS cargo_item,
        s.shipping_charge AS shipment_shipping_charge,
        s.discount_amount AS shipment_discount_amount,
        s.additional_fee AS shipment_additional_fee,
        COALESCE(SUM(p.amount),0) AS amount_paid
      FROM invoices i
      JOIN customers c
        ON c.id = i.customer_id
      JOIN shipments s
        ON s.id = i.shipment_id
      LEFT JOIN quotations q
        ON q.id = s.source_quotation_id
      LEFT JOIN payments p
        ON p.invoice_id = i.id
      WHERE i.id = ?
      GROUP BY i.id
      `,
    )
    .bind(id)
    .first<RecordData>();

  if (!invoice) {
    throw new AdminError(
      "Invoice not found.",
      404,
    );
  }

  if (confirming) {
    requireAdminDelete(user);
    const voiding = confirming === "void";
    if (voiding ? invoice.status === "Void" : invoice.status !== "Draft" && invoice.status !== "Void") {
      throw new AdminError(
        voiding ? "This invoice is already void." : "Void this invoice before archiving it.",
        409,
      );
    }

    return page(
      `${voiding ? "Void" : "Archive"} Invoice ${invoice.invoice_number}`,
      `
        <section>
          <h2>Confirm ${voiding ? "void" : "archive"}</h2>

          <p>
            Are you sure you want to ${voiding ? "void" : "archive"}
            <strong>${esc(
              invoice.invoice_number,
            )}</strong>?
          </p>

          <p class="muted">
            ${voiding
              ? "A voided invoice no longer counts as revenue or receivable, and the shipment can be invoiced again. Payments already recorded stay in Cash Received; record any refund as an expense."
              : "Archived invoices are hidden from lists and from all finance totals, including their payments. Use this only for test or duplicate records."}
          </p>

          <div class="actions">
            <form
              method="post"
              action="${route}"
            >
              ${hidden(
                "csrf",
                csrfToken(env, user.id, route),
              )}
              ${hidden("action", confirming)}
              ${hidden("id", id)}
              ${hidden(
                "revision",
                String(invoice.updated_at ?? ""),
              )}
              ${hidden("confirm", "yes")}

              <button type="submit">
                ${voiding ? "Void invoice" : "Archive invoice"}
              </button>
            </form>

            <a
              class="button"
              href="${route}?id=${esc(id)}"
            >
              Cancel
            </a>
          </div>
        </section>
      `,
      user.name,
      200,
      {},
      canMutateAdmin(user),
    );
  }

  const grand =
    Number(invoice.total) +
    Number(invoice.other_charge);

  const paid = Number(invoice.amount_paid);

  const payments = (
    await db
      .prepare(
        `
        SELECT
          id,
          payment_date,
          amount,
          payment_method,
          reference_number,
          notes
        FROM payments
        WHERE invoice_id = ?
        ORDER BY
          payment_date DESC,
          created_at DESC,
          id
        `,
      )
      .bind(id)
      .all<RecordData>()
  ).results;

  const outdated =
    invoice.status !== "Void" &&
    (Number(invoice.subtotal) !== Number(invoice.shipment_shipping_charge) ||
      Number(invoice.discount_amount ?? 0) !== Number(invoice.shipment_discount_amount ?? 0) ||
      (Number(invoice.shipment_additional_fee ?? 0) > 0 && Number(invoice.other_charge ?? 0) !== Number(invoice.shipment_additional_fee)));

  const notice = (saved
    ? `<p class="notice" role="status">${saved === "proof" ? "Proof of payment uploaded." : saved === "payment" ? 'Payment recorded. You can now drop the proof of payment on it under <a href="#payment-history">Payment history</a>.' : saved === "edit_payment" ? "Payment updated." : saved === "remove_payment" ? "Payment removed." : saved === "emailed" ? "Email sent to the customer." : "Changes saved."}</p>`
    : "") + (outdated
    ? `<p class="notice" role="status">The shipment's charges changed (shipping charge ${esc(pesos(invoice.shipment_shipping_charge))}${Number(invoice.shipment_discount_amount ?? 0) > 0 ? ` after ${esc(pesos(invoice.shipment_discount_amount))} discount` : ""}${Number(invoice.shipment_additional_fee ?? 0) > 0 ? `, additional fee ${esc(pesos(invoice.shipment_additional_fee))}` : ""}), but this invoice shows ${esc(pesos(invoice.subtotal))}${Number(invoice.discount_amount ?? 0) > 0 ? ` after ${esc(pesos(invoice.discount_amount))} discount` : ""}${Number(invoice.other_charge ?? 0) > 0 ? `, other charge ${esc(pesos(invoice.other_charge))}` : ""}. ${
        invoice.status === "Draft" || invoice.status === "Unpaid"
          ? "Save the shipment again to update this invoice."
          : "Payments are already recorded, so it was not changed automatically. Void it and create a new invoice if the customer should pay the new amount."
      }</p>`
    : "");

  const proofs = await readProofs(db, "payment", payments.map((payment) => String(payment.id)));
  const proofCsrf = canMutateAdmin(user) ? csrfToken(env, user.id, route) : "";
  const canEditPayments = canMutateAdmin(user) && invoice.status !== "Void" && !invoice.archived_at;
  const editing = canEditPayments ? payments.find((payment) => payment.id === editingPayment) : undefined;
  const paymentHistory = payments.length
    ? `
      ${canMutateAdmin(user) ? '<p class="muted proof-hint">Drag the GCash or bank screenshot (or PDF) onto a payment\'s Proof box, or click Add proof.</p>' : ""}
      <div class="table payment-history">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Amount</th>
              <th>Proof</th>
              <th>Method</th>
              <th>Reference</th>
              ${canEditPayments ? "<th></th>" : ""}
            </tr>
          </thead>

          <tbody>
            ${payments
              .map(
                (payment) => `
                  <tr>
                    <td data-label="Date">${esc(
                      payment.payment_date,
                    )}</td>

                    <td data-label="Amount">${esc(
                      pesos(payment.amount),
                    )}</td>

                    <td data-label="Proof">${proofCell({
                      kind: "payment",
                      id: String(payment.id),
                      proof: proofs.get(String(payment.id)),
                      csrf: proofCsrf,
                      canWrite: canMutateAdmin(user),
                      back: `${route}?id=${id}#payment-history`,
                    }).inline}</td>

                    <td data-label="Method">${esc(paymentMethodLabel(String(payment.payment_method)))}</td>

                    <td data-label="Reference">${
                      esc(
                        payment.reference_number,
                      ) || "—"
                    }</td>
                    ${canEditPayments ? `<td><a class="button" href="${route}?id=${esc(id)}&amp;edit_payment=${esc(payment.id)}#edit-payment">Edit</a></td>` : ""}
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
      </div>
      ${proofCss}${paymentHistoryCss}
    `
    : "<p>No payments recorded.</p>";

  return page(
    `Invoice ${invoice.invoice_number}`,
    `
      ${invoiceViewCss}
      <div class="invoice-page">
      ${notice}

      ${invoiceDetailsCard({
        invoice,
        grand,
        paid,
        canVoid: canDeleteAdmin(user) && invoice.status !== "Void" && !invoice.archived_at,
        canArchive: canDeleteAdmin(user) && (invoice.status === "Draft" || invoice.status === "Void") && !invoice.archived_at,
      })}

      ${canMutateAdmin(user) ? issueForm(
        env,
        user.id,
        invoice,
      ) : ""}

      ${canMutateAdmin(user) ? paymentForm(
        env,
        user.id,
        invoice,
      ) : ""}

      <section id="payment-history">
        <h2>Payment history</h2>
        ${paymentHistory}
        ${editing ? editPaymentForm(proofCsrf, invoice, editing, canDeleteAdmin(user)) : ""}
      </section>

      ${canMutateAdmin(user) ? invoiceMessageSection(invoice, grand, paid, proofCsrf, await messagesEmailed(db, INVOICE_EMAIL, id)) : ""}
      </div>

    `,
    user.name, 200, {}, canMutateAdmin(user),
  );
}

const INVOICE_EMAIL = "email_invoice";
const invoiceEmailSubjects: Record<string, string> = {
  "invoice-issued": "Your KargoDoor PH invoice",
  "payment-reminder": "Payment reminder",
  "partial-payment": "We received your payment",
  "payment-received": "Payment received, thank you",
};

/** Why this message must not be emailed for this invoice right now: an email goes out in one click. */
function invoiceEmailHold(key: string, invoice: RecordData, grand: number, paid: number): string {
  if (invoice.status === "Void" || invoice.archived_at) return "This invoice is void or archived, so its messages can't be emailed.";
  if (key === "payment-reminder" && paid >= grand) return "Fully paid, so a reminder can't be emailed.";
  if (key === "partial-payment" && (paid <= 0 || paid >= grand)) return "Send email appears when the invoice is partly paid.";
  if (key === "payment-received" && (paid <= 0 || paid < grand)) return "Send email appears when the invoice is fully paid.";
  return "";
}

/** Emails one invoice message, as edited on the page. Returns the invoice ID. */
async function emailInvoiceMessage(db: D1Database, form: URLSearchParams, env: AdminEnv, user: Parameters<typeof emailMessage>[2]) {
  const allowed = new Set(["csrf", "action", "invoice_id", "stage", "message"]);
  for (const key of form.keys()) if (!allowed.has(key) || form.getAll(key).length !== 1) throw new AdminError("Unexpected or repeated form field.");
  const id = form.get("invoice_id") ?? "", key = form.get("stage") ?? "";
  if (!Object.hasOwn(invoiceEmailSubjects, key)) throw new AdminError("Choose an invoice message to send.");
  const invoice = await db.prepare(`SELECT i.*, c.email AS customer_email, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS amount_paid
    FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.id=?`).bind(id).first<RecordData>();
  if (!invoice) throw new AdminError("Invoice not found.", 404);
  const hold = invoiceEmailHold(key, invoice, Number(invoice.total) + Number(invoice.other_charge ?? 0), Number(invoice.amount_paid));
  if (hold) throw new AdminError(hold, 409);
  await emailMessage(db, { action: INVOICE_EMAIL, entityType: "invoices", entityId: id, key, to: invoice.customer_email, subject: `${invoiceEmailSubjects[key]} | ${String(invoice.invoice_number)}`, message: form.get("message") }, user, resendSender(env));
  return id;
}

function invoiceMessageSection(invoice: RecordData, grand: number, paid: number, csrf: string, sent: Map<string, string>) {
  const messages = invoiceMessages({
    customerName: invoice.full_name,
    cargoCode: invoice.customer_code,
    invoiceNumber: invoice.invoice_number,
    tracking: invoice.tracking_number,
    shippingFee: invoice.subtotal,
    discount: invoice.discount_amount,
    discountLabel: invoice.discount_reason,
    deliveryFee: invoice.delivery_charge,
    otherCharge: invoice.other_charge,
    otherChargeLabel: invoice.other_charge_label,
    total: grand,
    paid,
    dueDate: invoice.due_at,
    item: invoice.cargo_item,
    quantity: invoice.package_quantity,
    grossDimensions: invoice.gross_dimensions,
    declaredCbm: invoice.cbm,
    declaredWeight: invoice.weight_kg,
    verifiedCbm: invoice.verified_cbm,
    verifiedWeight: invoice.verified_weight_kg,
    warehouse: invoice.china_warehouse,
    status: invoice.shipment_status,
  });
  return `<section class="invoice-messages" id="invoice-messages">
    <h2>Invoice Messages</h2>
    <p class="muted">Messages are personalized from this invoice. Review before sending. Copying or sending a message does not change the invoice or record a payment.</p>
    ${messages.map(([key, title, body]) => {
      const messageId = `invoice-message-${String(invoice.id || "").replace(/[^\w-]/g, "")}-${key}`;
      return `<details class="customer-notification"${key === invoiceMessageFor(invoice.status) ? " open" : ""}>
        <summary>${esc(title)}</summary>
        <textarea id="${esc(messageId)}" aria-label="${esc(title)} customer message" style="min-height:260px;white-space:pre-wrap">${esc(body)}</textarea>
        <div class="actions">${copyButton(messageId, `Copy ${title}`)}</div>
        ${sendButtons({ boxId: messageId, body, phone: invoice.customer_mobile, email: invoice.customer_email, path: route, csrf, fields: { action: INVOICE_EMAIL, invoice_id: String(invoice.id), stage: key }, last: sent.get(key), hold: invoiceEmailHold(key, invoice, grand, paid) })}
      </details>`;
    }).join("")}
    ${copyScript()}${sendButtonsScript}
  </section>`;
}

export async function createView(
  db: D1Database,
  env: AdminEnv,
  user: {
    id: string;
    name: string;
  },
  url: URL,
) {
  const q = (
    url.searchParams.get("shipment_search") ?? ""
  ).trim();

  const selected =
    url.searchParams.get("shipment_id") ?? "";

  if (
    q.length > 160 ||
    (selected &&
      !/^[\da-f-]{36}$/i.test(selected))
  ) {
    throw new AdminError(
      "Invalid shipment search.",
    );
  }

  /*
   * "Create or view invoice" links pass the shipment. When that shipment
   * already has an active invoice, open it instead of an empty create form.
   */
  if (selected) {
    const existing = await db
      .prepare(
        `
        SELECT id
        FROM invoices
        WHERE
          shipment_id = ?
          AND status != 'Void'
          AND archived_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        `,
      )
      .bind(selected)
      .first<RecordData>();

    if (existing) {
      return page(
        "Invoice",
        "",
        user.name,
        303,
        {
          Location: `${route}?id=${encodeURIComponent(String(existing.id))}`,
        },
      );
    }
  }

  const shipments = (
    await db
      .prepare(
        `
        SELECT
          s.id,
          s.tracking_number,
          s.shipping_charge,
          s.delivery_charge,
          s.additional_fee,
          c.customer_code,
          c.full_name
        FROM shipments s
        JOIN customers c
          ON c.id = s.customer_id
        LEFT JOIN invoices i
          ON i.shipment_id = s.id
          AND i.status != 'Void'
          AND i.archived_at IS NULL
        WHERE
          s.archived_at IS NULL
          AND c.archived_at IS NULL
          AND i.id IS NULL
          AND (
            (
              ? != ''
              AND (
                instr(
                  lower(s.tracking_number),
                  lower(?)
                ) > 0
                OR instr(
                  lower(c.full_name),
                  lower(?)
                ) > 0
                OR instr(
                  lower(c.customer_code),
                  lower(?)
                ) > 0
              )
            )
            OR s.id = ?
          )
        ORDER BY
          CASE
            WHEN s.id = ? THEN 0
            ELSE 1
          END,
          s.updated_at DESC
        LIMIT 50
        `,
      )
      .bind(
        q,
        q,
        q,
        q,
        selected,
        selected,
      )
      .all<RecordData>()
  ).results;

  const chosen = shipments.find(
    (shipment) => shipment.id === selected,
  );

  return page(
    "Create invoice",
    `
      <section>
        <form
          method="get"
          action="${route}"
          class="search"
        >
          ${hidden("new", "1")}

          <label>
            Find shipment or customer
            <input
              name="shipment_search"
              maxlength="160"
              value="${esc(q)}"
            >
          </label>

          <button>Find shipment</button>
        </form>

        <p class="muted">
          Only shipments without an active invoice appear. A shipment whose invoice was voided can be invoiced again.
          Customer and shipment information comes
          from connected records.
        </p>
      </section>

      <section>
        <form method="post" action="${route}">
          ${hidden(
            "csrf",
            csrfToken(env, user.id, route),
          )}

          ${hidden("action", "invoice")}

          <div class="grid">
            <label class="wide">
              Shipment *

              <select
                name="shipment_id"
                required
              >
                <option value="">
                  Choose an existing shipment
                </option>

                ${shipments
                  .map(
                    (shipment) => `
                      <option
                        value="${esc(
                          shipment.id,
                        )}"${
                          selected === shipment.id
                            ? " selected"
                            : ""
                        }
                      >
                        ${esc(
                          shipment.tracking_number,
                        )} — ${esc(
                          shipment.customer_code,
                        )} — ${esc(
                          shipment.full_name,
                        )}
                      </option>
                    `,
                  )
                  .join("")}
              </select>
            </label>

            ${
              chosen
                ? `
                  <div class="wide notice">
                    <strong>
                      Auto-filled from connected records
                    </strong>
                    <br>
                    Customer:
                    ${esc(
                      chosen.customer_code,
                    )} — ${esc(
                      chosen.full_name,
                    )}
                    <br>
                    KargoDoor charge:
                    ${esc(
                      pesos(
                        chosen.shipping_charge,
                      ),
                    )}
                  </div>
                `
                : ""
            }

            <label>
              Delivery charge (PHP)

              <input
                name="delivery_charge"
                inputmode="decimal"
                value="${
                  chosen
                    ? (
                        Number(
                          chosen.delivery_charge,
                        ) / 100
                      ).toFixed(2)
                    : "0"
                }"
              >
            </label>

            <label>
              Other charge (PHP)

              <input
                name="other_charge"
                inputmode="decimal"
                value="${chosen ? (Number(chosen.additional_fee ?? 0) / 100).toFixed(2) : "0"}"
                required
              >
            </label>

            <label>
              Status *

              <select name="status">
                <option>Draft</option>
                <option>Unpaid</option>
              </select>
            </label>

            <label>
              Issue date
              <input
                type="date"
                name="issued_at"
              >
            </label>

            <label>
              Due date
              <input
                type="date"
                name="due_at"
              >
            </label>
          </div>

          <p class="muted">
            The invoice number and total are generated
            when saved. Issue date is required when
            creating an invoice directly as Unpaid.
          </p>

          <div class="actions">
            <button>Create invoice</button>
            <a href="${route}">Cancel</a>
          </div>
        </form>
      </section>
    `,
    user.name,
  );
}

const invoiceDateSql = "COALESCE(NULLIF(i.issued_at, ''), i.created_at)";
const invoiceSorts: readonly SortOption[] = [
  { value: "updated", label: "Last updated", sql: "i.updated_at DESC, i.id" },
  { value: "newest", label: "Date (newest)", sql: `${invoiceDateSql} DESC, i.id` },
  { value: "oldest", label: "Date (oldest)", sql: `${invoiceDateSql} ASC, i.id` },
  { value: "total-high", label: "Total (highest)", sql: "invoice_total DESC, i.id" },
  { value: "total-low", label: "Total (lowest)", sql: "invoice_total ASC, i.id" },
  { value: "balance", label: "Balance due (highest)", sql: "(invoice_total - amount_paid) DESC, i.id" },
  { value: "name", label: "Customer name (A–Z)", sql: "c.full_name COLLATE NOCASE, i.id" },
  { value: "number", label: "Invoice no.", sql: "i.invoice_number COLLATE NOCASE, i.id" },
];

export async function list(
  db: D1Database,
  user: {
    name: string;
    role: "owner" | "admin" | "viewer" | "staff";
  },
  url: URL,
) {
  const q = (
    url.searchParams.get("q") ?? ""
  ).trim();

  // Tick-box filters, all ticked to start (Em, 2026-11-13).
  const statusPicks = pickMany(url.searchParams, "status", invoiceStatuses);
  const statusClause = inClause("i.status", statusPicks, invoiceStatuses);

  const number = Number(
    url.searchParams.get("page") ?? 1,
  );

  // Sort and payment-method filter (Em, 2026-11-13). Default = old order.
  const sort = pickSort(invoiceSorts, url.searchParams.get("sort"));
  const methodOptions = [...paymentMethods.map((value) => [value, paymentMethodLabel(value)] as const), ["none", "Not paid yet"] as const];
  const methodPicks = pickMany(url.searchParams, "method", methodOptions);
  const paidMethods = methodPicks.filter((value) => value !== "none");
  const methodClause = allPicked(methodPicks, methodOptions) ? "" : `AND (${[
    paidMethods.length ? `EXISTS (SELECT 1 FROM payments pm WHERE pm.invoice_id = i.id AND pm.payment_method IN (${paidMethods.map(() => "?").join(", ")}))` : "",
    methodPicks.includes("none") ? "NOT EXISTS (SELECT 1 FROM payments pm WHERE pm.invoice_id = i.id)" : "",
  ].filter(Boolean).join(" OR ") || "0"})`;

  if (
    q.length > 160 ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > 100_000
  ) {
    throw new AdminError(
      "Invalid invoice search.",
    );
  }

  const rows = (
    await db
      .prepare(
        `
        SELECT
          i.id,
          i.invoice_number,
          i.status,
          i.issued_at,
          i.created_at,
          i.subtotal,
          i.delivery_charge,
          i.other_charge,
          s.transfer_fee_collected,
          i.total + i.other_charge AS invoice_total,
          COALESCE(SUM(p.amount),0) AS amount_paid,
          (SELECT group_concat(DISTINCT payment_method) FROM payments WHERE invoice_id = i.id) AS payment_methods,
          c.full_name,
          s.tracking_number
        FROM invoices i
        JOIN customers c
          ON c.id = i.customer_id
        JOIN shipments s
          ON s.id = i.shipment_id
        LEFT JOIN payments p
          ON p.invoice_id = i.id
        WHERE
          i.archived_at IS NULL
          AND (
            instr(
              lower(i.invoice_number),
              lower(?)
            ) > 0
            OR instr(
              lower(c.full_name),
              lower(?)
            ) > 0
            OR instr(
              lower(s.tracking_number),
              lower(?)
            ) > 0
          )
          ${statusClause.sql ? `AND ${statusClause.sql}` : ""}
          ${methodClause}
        GROUP BY i.id
        ORDER BY
          ${sort.sql}
        LIMIT 26
        OFFSET ?
        `,
      )
      .bind(
        q,
        q,
        q,
        ...statusClause.bindings,
        ...paidMethods.filter(() => !allPicked(methodPicks, methodOptions)),
        (number - 1) * 25,
      )
      .all<RecordData>()
  ).results;

  const link = (pageNumber: number) => {
    const params = new URLSearchParams(
      url.searchParams,
    );

    params.set(
      "page",
      String(pageNumber),
    );

    return `${route}?${esc(
      params.toString(),
    )}`;
  };

  // Columns Em asked for (2026-11-03): the KargoDoor charge, the ₱30
  // transfer fee inside it and the delivery fee apart, then the total and how
  // the customer paid. Click a row to open (and edit) the invoice.
  const invoiceLines = rows.slice(0, 25).map((row) => {
    const { base, fee } = splitFreightCharge(row.subtotal, row.transfer_fee_collected);
    return { row, kargodoor: base + Number(row.other_charge ?? 0), fee };
  });
  const table = rows.length
    ? `
      <div class="table">
        <table class="invoice-list">
          <thead>
            <tr>
              <th>Date</th><th>Invoice no.</th><th>Name</th><th>Tracking no.</th>
              <th class="inv-num">KargoDoor charge</th><th class="inv-num">Transfer fee</th><th class="inv-num">Delivery fee</th>
              <th class="inv-num">Total</th><th>Status</th><th>Payment method</th>
            </tr>
          </thead>
          <tbody>
            ${invoiceLines.map(({ row, kargodoor, fee }) => {
              const href = `${route}?id=${encodeURIComponent(String(row.id))}`;
              const balance = Number(row.invoice_total) - Number(row.amount_paid);
              const methods = String(row.payment_methods ?? "").split(",").filter(Boolean).map((method) => paymentMethodLabel(method));
              return `<tr class="inv-row" data-href="${esc(href)}" tabindex="0" title="Click to open">
                <td class="inv-tight">${esc(String(row.issued_at || row.created_at || "").slice(0, 10))}</td>
                <td class="inv-tight"><a href="${esc(href)}">${esc(row.invoice_number)}</a></td>
                <td>${esc(row.full_name)}</td>
                <td class="inv-tight">${esc(row.tracking_number)}</td>
                <td class="inv-num">${esc(pesos(kargodoor))}</td>
                <td class="inv-num">${esc(pesos(fee))}</td>
                <td class="inv-num">${esc(pesos(row.delivery_charge))}</td>
                <td class="inv-num"><strong>${esc(pesos(row.invoice_total))}</strong></td>
                <td class="inv-tight"><span class="status-pill" data-k="${statusTones[String(row.status)] ?? "grey"}">${esc(row.status)}</span>${balance > 0 && (row.status === "Unpaid" || row.status === "Partial") ? `<small class="inv-due">${esc(pesos(balance))} due</small>` : ""}</td>
                <td>${methods.length ? methods.map(esc).join("<br>") : '<span class="muted">Not paid yet</span>'}</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
      <style>.invoice-list .inv-tight,.invoice-list .inv-num{white-space:nowrap}.invoice-list .inv-num{text-align:right;font-variant-numeric:tabular-nums}.compact-list .invoice-list td:nth-child(2){white-space:normal;overflow-wrap:normal;word-break:normal;min-width:132px}.invoice-list .inv-due{display:block;margin:2px 0 0 2px}.invoice-list td{line-height:1.35}.invoice-list tr.inv-row{cursor:pointer}.invoice-list tr.inv-row:hover td{background:#f1f7ff}</style>
      <script src="/admin-row-link.js" defer></script>
    `
    : "<p>No matching invoices.</p>";

  const proofsPanel = await pendingProofsPanel(db);
  // Only on the plain list, so a search or filter shows its results first.
  const toBill = url.search ? "" : await shipmentsToBill(db, canMutateAdmin(user));
  return page(
    "Invoices & Payments",
    `${compactListCss}<div class="compact-list">${proofsPanel}${toBill}
      <section>
        <form
          method="get"
          action="${route}"
          class="search"
        >
          <label>
            Search invoice, shipment or customer

            <input
              name="q"
              maxlength="160"
              value="${esc(q)}"
            >
          </label>

          ${checkFilter("status", "Status", invoiceStatuses, statusPicks)}
          ${checkFilter("method", "Payment method", methodOptions, methodPicks)}
          ${filteredMarker}${checkFilterAssets}
          ${sortSelect(invoiceSorts, sort)}

          <button>Search</button>
          <a href="${route}">Clear</a>
          ${canMutateAdmin(user) ? `<a class="button list-add" href="${route}?new=1">Create invoice</a>` : ""}
        </form>
      </section>

      <section>
        <h2>Invoices</h2>
        ${table}

        <div class="actions">
          ${
            number > 1
              ? `<a href="${link(
                  number - 1,
                )}">Previous</a>`
              : ""
          }

          <span>Page ${number}</span>

          ${
            rows.length > 25
              ? `<a href="${link(
                  number + 1,
                )}">Next</a>`
              : ""
          }
        </div>
      </section>
      </div>
    `,
    user.name, 200, {}, canMutateAdmin(user),
  );
}

export async function handleBilling(
  request: Request,
) {
  let localChallenge = false;

  try {
    const { env: cf } =
      await getCloudflareContext();

    const env =
      cf as unknown as AdminEnv;

    localChallenge =
      env.ADMIN_LOCAL_DEV === "true" &&
      [
        "localhost",
        "127.0.0.1",
      ].includes(
        new URL(
          canonicalOrigin(env),
        ).hostname,
      );

    const user = await authenticate(
      request,
      env,
    );

    const db = env.ADMIN_DB;
    const url = new URL(request.url);

    if (
      url.pathname !== route &&
      url.pathname !== `${route}/`
    ) {
      throw new AdminError(
        "Admin page not found.",
        404,
      );
    }

    if (
      request.method !== "GET" &&
      request.method !== "POST"
    ) {
      throw new AdminError(
        "Method not allowed.",
        405,
      );
    }

    if (request.method === "POST") {
      requireAdminMutation(user);
      const form = await readForm(
        request,
        env,
        user.id,
      );

      const action = form.get("action");

      if (action === "archive" || action === "void") {
        requireAdminDelete(user);

        const allowed = new Set([
          "csrf",
          "action",
          "id",
          "revision",
          "confirm",
        ]);

        for (const key of form.keys()) {
          if (
            !allowed.has(key) ||
            form.getAll(key).length !== 1
          ) {
            throw new AdminError(
              "Unexpected or repeated form field.",
            );
          }
        }

        const deleteId =
          form.get("id") ?? "";

        const deleteRevision =
          form.get("revision") ?? "";

        if (
          !/^[\da-f-]{36}$/i.test(deleteId) ||
          !deleteRevision ||
          deleteRevision.length > 40
        ) {
          throw new AdminError(
            "Invalid invoice revision.",
          );
        }

        if (form.get("confirm") !== "yes") {
          throw new AdminError(
            `Confirm the invoice ${action}.`,
          );
        }

        if (action === "void") {
          await voidInvoice(
            db,
            deleteId,
            deleteRevision,
            user.id,
          );

          return page(
            "Invoice voided",
            "",
            user.name,
            303,
            {
              Location:
                `${route}?id=${encodeURIComponent(deleteId)}&saved=1`,
            },
          );
        }

        await archiveInvoice(
          db,
          deleteId,
          deleteRevision,
          user.id,
        );

        return page(
          "Invoice archived",
          "",
          user.name,
          303,
          {
            Location:
              `${route}?archived=1`,
          },
        );
      }

      if (action === INVOICE_EMAIL) {
        const id = await emailInvoiceMessage(db, form, env, user);
        return page("Saved", "", user.name, 303, {
          Location: `${route}?id=${encodeURIComponent(id)}&saved=emailed`,
        });
      }

      if (action === "edit_payment" || action === "remove_payment") {
        if (action === "remove_payment") requireAdminDelete(user);
        const id = await changePayment(db, form, user.id);
        return page("Saved", "", user.name, 303, {
          Location: `${route}?id=${encodeURIComponent(id)}&saved=${action}#payment-history`,
        });
      }

      if (action === "invoice") {
        const values = parse(
          form,
          "invoice",
        );

        const id = await createInvoice(
          db,
          values,
          user.id,
        );

        return page(
          "Saved",
          "",
          user.name,
          303,
          {
            Location:
              `${route}?id=${encodeURIComponent(
                id,
              )}&saved=invoice`,
          },
        );
      }

      if (action === "issue") {
        const values = parse(
          form,
          "issue",
        );

        const id = await issueInvoice(
          db,
          values,
          user.id,
        );

        return page(
          "Saved",
          "",
          user.name,
          303,
          {
            Location:
              `${route}?id=${encodeURIComponent(
                id,
              )}&saved=issue`,
          },
        );
      }

      if (action === "payment") {
        const values = parse(
          form,
          "payment",
        );

        const id = await recordPayment(
          db,
          values,
          user.id,
        );

        return page(
          "Saved",
          "",
          user.name,
          303,
          {
            Location:
              `${route}?id=${encodeURIComponent(
                id,
              )}&saved=payment`,
          },
        );
      }

      throw new AdminError(
        "Choose an invoice or payment action.",
      );
    }

    const id =
      url.searchParams.get("id");

    if (id) {
      return await detail(
        db,
        env,
        user,
        id,
        url.searchParams.get("saved") ?? (url.searchParams.get("proof") === "1" ? "proof" : ""),
        url.searchParams.get("void") === "1"
          ? "void"
          : url.searchParams.get("archive") === "1"
            ? "archive"
            : "",
        url.searchParams.get("edit_payment") ?? "",
      );
    }

    if (
      url.searchParams.get("new") === "1"
    ) {
      requireAdminMutation(user);
      return await createView(
        db,
        env,
        user,
        url,
      );
    }

    return await list(
      db,
      user,
      url,
    );
  } catch (error) {
    const known =
      error instanceof AdminError;

    const invalid =
      error instanceof ZodError;

    if (!known && !invalid) {
      console.error(
        "KargoDoor billing request failed",
        {
          path: new URL(
            request.url,
          ).pathname,

          error:
            error instanceof Error
              ? error.message
              : "Unknown error",
        },
      );
    }

    const message = known
      ? error.message
      : invalid
        ? error.issues
            .map(
              (issue) =>
                `${issue.path.join(
                  " ",
                )}: ${issue.message}`,
            )
            .join("; ")
        : "Unable to complete this request. Please try again.";

    const status = known
      ? error.status
      : invalid
        ? 400
        : 500;

    return page(
      "Invoices",
      `
        <p
          class="notice"
          role="alert"
        >
          ${esc(message)}
        </p>

        <p>
          Use your browser’s Back button
          to correct form values.
        </p>

        <a href="${route}">
          Return to invoices
        </a>
      `,
      "",
      status,
      status === 401 &&
        localChallenge
        ? {
            "WWW-Authenticate":
              'Basic realm="KargoDoor local admin", charset="UTF-8"',
          }
        : {},
    );
  }
}

/**
 * Makes the Draft invoice once the cargo is at Malabon Warehouse, never earlier
 * (Em, 2026-12-23), and it has a KargoDoor charge. A shipment that already has an active invoice is left alone
 * (that invoice is kept in step by syncVerifiedFreightToInvoice). Returns the
 * new invoice id, or null when nothing was made.
 */
export async function autoDraftInvoice(db: D1Database, shipmentId: string, adminId: string) {
  const shipment = await db.prepare(`SELECT s.id, s.shipping_charge, s.discount_amount, s.additional_fee, s.delivery_charge, s.status, s.archived_at,
      EXISTS (SELECT 1 FROM invoices i WHERE i.shipment_id = s.id AND i.status != 'Void' AND i.archived_at IS NULL) AS invoiced
    FROM shipments s WHERE s.id = ?`).bind(shipmentId).first<RecordData>();
  if (!shipment || shipment.archived_at || Number(shipment.invoiced)) return null;
  const { readyToBill } = await import("./finance-summary");
  if (!readyToBill({ status: String(shipment.status) })) return null;
  if (!(Number(shipment.shipping_charge) + Number(shipment.discount_amount ?? 0) > 0)) return null;
  try {
    return await createInvoice(db, {
      shipment_id: shipmentId,
      delivery_charge: Number(shipment.delivery_charge ?? 0),
      other_charge: Number(shipment.additional_fee ?? 0),
      status: "Draft",
      issued_at: null,
      due_at: null,
    }, adminId);
  } catch (error) {
    // Two saves at once: the other one made the invoice.
    if (error instanceof AdminError && error.status === 409) return null;
    throw error;
  }
}
