import { z, ZodError } from "zod";

import { airItems, itemCategories } from "./quotation-pricing";
import { kargodoorAccountIds, nihaoAccountIds } from "./bank-accounts";

export const warehouses = [
  "Guangzhou",
  "Yiwu",
  "Shishi",
  "Tongda Air Cargo",
  "Hong Kong",
  "Taiwan",
] as const;

export const seaFreightStatuses = [
  "Awaiting Supplier Dispatch",
  "China Warehouse",
  "China Port",
  "Sea Transit",
  "Manila Port",
  "Gatepass",
  "Malabon Warehouse",
  "Delivered",
  "Cancelled",
] as const;

/** Air Freight follows the same stages, with Air Transit in place of Sea Transit. */
export const airFreightStatuses = [
  "Awaiting Supplier Dispatch",
  "China Warehouse",
  "China Port",
  "Air Transit",
  "Manila Port",
  "Gatepass",
  "Malabon Warehouse",
  "Delivered",
  "Cancelled",
] as const;

export const legacyShipmentStatuses = [
  "Pending Warehouse Receipt",
  "Received at Warehouse",
  "In Transit",
  "Arrived in Philippines",
  "Ready for Release",
] as const;

export const statuses = [...seaFreightStatuses, "Air Transit", ...legacyShipmentStatuses] as const;

/** Item / Commodity choices for a hand-added shipment, the same list quotations use. */
export const seaCargoItems = Object.keys(itemCategories);
export const shipmentCargoItems = [...seaCargoItems, ...airItems] as string[] as [string, ...string[]];

/** Category for an Item / Commodity: the sea category group, or the air item itself. */
export function shipmentCargoCategory(serviceType: string, item: string | null | undefined): string | null {
  if (!item) return null;
  if (serviceType === "Sea Freight") return Object.hasOwn(itemCategories, item) ? itemCategories[item] : null;
  if (serviceType === "Air Freight") return (airItems as readonly string[]).includes(item) ? item : null;
  return null;
}

/** Who brought a client. Labels live in partner-split.ts. */
export const clientSourceIds = ["ae", "pk", "company", "ref_ae", "ref_pk", "ref_company"] as const;

const required = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Required value is missing")
    .max(max);

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null);

// Browsers send a number typed as ".08" exactly like that (Em, 2026-11-26:
// Declared CBM ".08" was refused while the same Verified CBM saved), and
// "1,250.5" may be pasted. Both mean an ordinary number, so read them as one.
const cleanNumber = (value: string) => {
  const normalizedThousands = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)
    ? value.replaceAll(",", "")
    : value;
  return normalizedThousands.startsWith(".")
    ? `0${normalizedThousands}`
    : normalizedThousands;
};

const decimal = (max: number, precision = 3) =>
  required(30)
    .transform(cleanNumber)
    .refine(
      (value) => new RegExp(`^\\d+(\\.\\d{1,${precision}})?$`).test(value),
      `Use a positive number with up to ${precision} decimals`,
    )
    .transform(Number)
    .refine(
      (number) =>
        Number.isFinite(number) &&
        number <= max,
      "Number is too large",
    );

const optionalDecimal = (max: number, precision = 3) =>
  z
    .string()
    .trim()
    .transform(cleanNumber)
    .refine(
      (value) =>
        !value ||
        new RegExp(`^\\d+(\\.\\d{1,${precision}})?$`).test(value),
      `Enter only a number with up to ${precision} decimal places`,
    )
    .transform((value) => (value ? Number(value) : null))
    .refine(
      (value) =>
        value === null ||
        (Number.isFinite(value) && value <= max),
      "Number is too large",
    );

const optionalWhole = (max: number) =>
  z
    .string()
    .trim()
    .refine((value) => !value || /^\d+$/.test(value), "Enter a whole number")
    .transform((value) => (value ? Number(value) : null))
    .refine((value) => value === null || (value >= 1 && value <= max), `Enter a whole number from 1 to ${max}`);

const money = required(30)
  .regex(
    /^\d+(\.\d{1,2})?$/,
    "Use a non-negative peso amount with at most 2 decimals",
  )
  .transform((value) => {
    const [pesos, cents = ""] =
      value.split(".");

    return (
      Number(pesos) * 100 +
      Number(cents.padEnd(2, "0"))
    );
  })
  .refine(
    (number) =>
      Number.isSafeInteger(number) &&
      number <= 100000000000,
    "Amount is too large",
  );

const date = z
  .string()
  .refine(
    (value) =>
      !value ||
      (
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value)
          .toISOString()
          .slice(0, 10) === value
      ),
    "Enter a valid date",
  )
  .transform((value) => value || null);

export const cashEntryTypes = [
  "Opening Cash Balance", "Owner Contribution", "Other Cash Received",
  "Customer Reimbursement Due", "Customer Payment Received",
  "Adjustment Increase", "Adjustment Decrease",
] as const;

export const cashEntrySchema = z.object({
  entry_date: date.refine((value) => value !== null, "Date is required"),
  entry_type: z.enum(cashEntryTypes),
  customer_id: z.union([z.string().uuid(), z.literal("")]).transform((value) => value || null),
  related_entry_id: z.union([z.string().uuid(), z.literal("")]).transform((value) => value || null),
  amount: money.refine((value) => value > 0, "Amount must be greater than zero"),
  reference_number: optional(160),
  notes: required(4000),
  bank_account: z.union([z.enum(kargodoorAccountIds), z.literal("")]).transform((value) => value || null),
}).superRefine((values, context) => {
  if (["Customer Reimbursement Due", "Customer Payment Received"].includes(values.entry_type) && !values.customer_id)
    context.addIssue({ code: "custom", path: ["customer_id"], message: "Choose the customer" });
  if (values.entry_type !== "Customer Payment Received" && values.related_entry_id)
    context.addIssue({ code: "custom", path: ["related_entry_id"], message: "Only customer payments may settle a balance due" });
  if (values.entry_type === "Customer Reimbursement Due" && values.bank_account)
    context.addIssue({ code: "custom", path: ["bank_account"], message: "A balance due is not money in a bank account yet" });
});

export const customerSchema = z
  .object({
    customer_code: required(40)
      .regex(
        /^[a-zA-Z0-9-]+$/,
        "Use letters, numbers and hyphens",
      )
      .transform((value) =>
        value.toUpperCase(),
      ),

    full_name: required(160),

    company_name: optional(160),

    mobile: required(40).regex(
      /^[+\d() .-]{5,40}$/,
      "Enter a valid phone number",
    ),

    email: z
      .string()
      .trim()
      .max(254)
      .refine(
        (value) =>
          !value ||
          z
            .string()
            .email()
            .safeParse(value)
            .success,
        "Enter a valid email",
      )
      .transform(
        (value) =>
          value.toLowerCase() || null,
      ),

    address: optional(1000),

    notes: optional(4000),

    // Who brought this client (partner split) and the friend who referred them (Em, 2026-11-04).
    client_source: z.preprocess(
      (value) => String(value ?? "").trim() || "company",
      z.enum(clientSourceIds),
    ),

    referral_code: z.preprocess(
      (value) => value ?? "",
      optional(40)
        .refine((value) => !value || /^[A-Za-z0-9-]+$/.test(value), "Use letters, numbers and hyphens")
        .transform((value) => (value ? value.toUpperCase() : value)),
    ),

    referrer_name: z.preprocess((value) => value ?? "", optional(160)),

    referrer_pay_to: z.preprocess((value) => value ?? "", optional(160)),

    client_since: z.preprocess((value) => value ?? "", date),
  })
  .strict();

const shipmentObjectSchema = z
  .object({
    customer_id: z
      .string()
      .uuid(),

    tracking_number: z.union([
      z.literal("").transform(() => null),
      required(60)
        .regex(
          /^(?:KD-?(?:SEA|AIR|FCL)-?\d{6,}|(?:AIR-)?KDOOR-?\d{4,})$/i,
          "Use KDSEA-482731 or KDAIR-915204. Existing formats are also accepted.",
        )
        .transform((value) => value.toUpperCase()),
    ]),

    // Legacy field retained for existing records and the separate tracking editor.
    // New admin shipments are identified publicly by tracking_number.
    cargo_code: optional(60)
      .refine(
        (value) => value === null || /^[A-Za-z0-9-]+$/.test(value),
        "Use letters, numbers and hyphens",
      )
      .transform((value) => value?.toUpperCase() ?? null),

    service_type: z.enum([
      "Sea Freight",
      "Air Freight",
      "FCL",
    ]),

    china_warehouse:
      z.enum(warehouses),

    warehouse_received_date:
      date,

    departure_date:
      date,

    cbm: decimal(1000000, 6),

    weight_kg:
      decimal(100000000),

    status: z.enum(statuses),

    estimated_arrival:
      date,

    actual_arrival:
      date,

    delivered_date:
      date,

    tracking_remarks:
      optional(2000),

    // Hand-added shipments only; quotation-linked ones read these from the quotation.
    cargo_description: optional(200).optional(),
    cargo_item: z.union([
      z.literal("").transform(() => null),
      z.enum(shipmentCargoItems),
    ]).optional(),
    cargo_quantity: optionalWhole(1000000).optional(),

    shipping_charge:
      money,

    nihao_cost: z.union([
      z
        .literal("")
        .transform(() => null),
      money,
    ]),

    // Blank delivery saves as ₱0: staff only type it when there is a delivery fee (Em, 2026-12-13).
    delivery_charge: z.preprocess(
      (value) => String(value ?? "").trim() || "0",
      money,
    ),

    // Special discount, % off the KargoDoor base fee (Em, 2026-11-17), e.g. 10 or 12.5. Blank = none.
    discount_percent: z.preprocess(
      (value) => String(value ?? "").trim().replace(/%$/, "").trim() || "0",
      z.string()
        .regex(/^\d{1,3}(\.\d{1,2})?$/, "Type the discount as a percent, e.g. 10 or 12.5")
        .transform(Number)
        .refine((value) => value >= 0 && value < 100, "The discount must be below 100%"),
    ),

    // Extra fee passed on to the customer (e.g. Ni Hao's large-shipment fee), with a short label. Blank = none.
    additional_fee: z.preprocess((value) => String(value ?? "").trim() || "0", money),
    additional_fee_label: z.preprocess((value) => value ?? "", optional(80)),

    payment_status: z.enum([
      "Unpaid",
      "Partial",
      "Paid",
    ]),

    supplier_waybill_number: optional(120),
    supplier_courier: optional(120),
    // Display only in customer messages (Em, 2026-12-19); not used for pricing.
    package_quantity: optionalWhole(100000),
    gross_dimensions: optional(120),
    verified_cbm: optionalDecimal(1000000, 6),
    verified_weight_kg: optionalDecimal(100000000),
  })
  .strict();

function checkCargoItem(
  values: { service_type: string; cargo_item?: string | null },
  context: z.RefinementCtx,
) {
  const item = values.cargo_item;
  if (!item || values.service_type === "FCL") return;
  if (!shipmentCargoCategory(values.service_type, item))
    context.addIssue({
      code: "custom",
      path: ["cargo_item"],
      message: values.service_type === "Air Freight"
        ? "Choose an Air Freight item for an Air Freight shipment."
        : "Choose a Sea Freight item for a Sea Freight shipment.",
    });
}

/** Sea Transit is for sea cargo and Air Transit for air cargo. */
function checkTransitStatus(
  values: { service_type: string; status: string },
  context: z.RefinementCtx,
) {
  if (values.status === "Air Transit" && values.service_type !== "Air Freight")
    context.addIssue({ code: "custom", path: ["status"], message: "Air Transit is only for Air Freight shipments." });
  if (values.status === "Sea Transit" && values.service_type === "Air Freight")
    context.addIssue({ code: "custom", path: ["status"], message: "Use Air Transit for Air Freight shipments." });
}

/** Adds the category that goes with the chosen Item / Commodity. */
const withCargoCategory = <T extends { service_type: string; cargo_item?: string | null }>(values: T) =>
  values.cargo_item === undefined ? values : { ...values, cargo_category: shipmentCargoCategory(values.service_type, values.cargo_item) };

export const shipmentSchema =
  shipmentObjectSchema.superRefine(
    (values, context) => {
      checkCargoItem(values, context);
      if (
        values.departure_date &&
        values.warehouse_received_date &&
        values.departure_date <
          values.warehouse_received_date
      ) {
        context.addIssue({
          code: "custom",
          path: ["departure_date"],
          message:
            "Flight date cannot be before the CH warehouse received date",
        });
      }

      if (
        values.actual_arrival &&
        values.departure_date &&
        values.actual_arrival <
          values.departure_date
      ) {
        context.addIssue({
          code: "custom",
          path: ["actual_arrival"],
          message:
            "Actual arrival cannot be before the departure date",
        });
      }

      if (values.status !== "Awaiting Supplier Dispatch" && !values.tracking_number) {
        context.addIssue({
          code: "custom",
          path: ["tracking_number"],
          message: "Tracking number is required after supplier dispatch",
        });
      }

      if (
        values.service_type === "Sea Freight" &&
        !seaFreightStatuses.includes(values.status as (typeof seaFreightStatuses)[number])
      ) {
        context.addIssue({
          code: "custom",
          path: ["status"],
          message: "Choose a Sea Freight tracking status.",
        });
      }

      checkTransitStatus(values, context);
    },
  ).transform(withCargoCategory);

export const schemas = {
  customers: customerSchema,
  shipments: shipmentSchema,
};

export type Entity =
  keyof typeof schemas;

export type RecordData = Record<
  string,
  string | number | null
>;

export const schemaKeys: Record<
  Entity,
  readonly string[]
> = {
  customers: [
    "customer_code",
    "full_name",
    "company_name",
    "mobile",
    "email",
    "address",
    "notes",
    "client_source",
    "referral_code",
    "referrer_name",
    "referrer_pay_to",
    "client_since",
  ],

  shipments: [
    "customer_id",
    "tracking_number",
    "cargo_code",
    "service_type",
    "china_warehouse",
    "warehouse_received_date",
    "departure_date",
    "cbm",
    "weight_kg",
    "status",
    "estimated_arrival",
    "actual_arrival",
    "delivered_date",
    "tracking_remarks",
    "cargo_description",
    "cargo_item",
    "cargo_quantity",
    "shipping_charge",
    "nihao_cost",
    "delivery_charge",
    "discount_percent",
    "additional_fee",
    "additional_fee_label",
    "payment_status",
    "supplier_waybill_number",
    "supplier_courier",
    "verified_cbm",
    "verified_weight_kg",
    "package_quantity",
    "gross_dimensions",
  ],
};

const formKeys: Record<Entity, readonly string[]> = {
  customers: schemaKeys.customers.filter((key) => key !== "customer_code"),
  shipments: schemaKeys.shipments.filter(
    (key) => key !== "tracking_number" && key !== "cargo_code",
  ),
};

const customerFormSchema = customerSchema.omit({ customer_code: true });
const shipmentFormSchema = shipmentObjectSchema
  .omit({ tracking_number: true, cargo_code: true })
  // A blank charge on a hand-added shipment is filled from the KargoDoor rates when it is saved.
  .extend({ shipping_charge: z.union([z.literal("").transform(() => null), money]) })
  .superRefine((values, context) => {
    checkCargoItem(values, context);
    checkTransitStatus(values, context);
    if (values.departure_date && values.warehouse_received_date && values.departure_date < values.warehouse_received_date)
      context.addIssue({ code: "custom", path: ["departure_date"], message: "Flight date cannot be before the CH warehouse received date" });
    if (values.actual_arrival && values.departure_date && values.actual_arrival < values.departure_date)
      context.addIssue({ code: "custom", path: ["actual_arrival"], message: "Malabon warehouse received date cannot be before the flight date" });
    if (values.delivered_date && values.actual_arrival && values.delivered_date < values.actual_arrival)
      context.addIssue({ code: "custom", path: ["delivered_date"], message: "Delivered date cannot be before the Malabon warehouse received date" });
  })
  .transform(withCargoCategory);

export function parseForm(
  entity: Entity,
  form: URLSearchParams,
) {
  const keys = formKeys[entity];

  const allowed = [
    ...keys,
    "id",
    "revision",
    "csrf",
  ];

  for (const key of form.keys()) {
    if (
      !allowed.includes(key) ||
      form.getAll(key).length !== 1
    ) {
      throw new ZodError([
        {
          code: "custom",
          path: [key],
          message:
            "Unexpected or repeated form field",
        },
      ]);
    }
  }

  const raw =
    Object.fromEntries(
      keys.map((key) => [
        key,
        form.get(key) ?? "",
      ]),
    );

  if (entity === "customers") {
    return customerFormSchema.parse(raw);
  }

  return shipmentFormSchema.parse(raw);
}

export const expenseCategories = [
  "Freight / Ni Hao Cost",
  "Local Delivery / Trucking",
  "Marketing / Advertising",
  "Salaries / Wages",
  "Management / Administrative",
  "Office / Rent",
  "Website / Technology",
  "Permits / Government Fees",
  "Transportation / Fuel / Parking",
  "Supplies / Packaging",
  "Professional Fees",
  "Utilities",
  "Bank / Payment Fees",
  "Referral Commission",
  "Repairs / Maintenance",
  "Meals / Representation",
  "Taxes",
  "Miscellaneous",
] as const;

export const expensePaymentMethods = [
  "Cash", "Bank Transfer", "GCash", "Credit Card", "Debit Card", "Check", "Other",
] as const;

export const expenseSchema = z.object({
  expense_date: date.refine((value) => value !== null, "Expense date is required"),
  category: z.enum(expenseCategories),
  payee: optional(160),
  description: required(2000),
  amount: money.refine((value) => value > 0, "Amount must be greater than zero"),
  payment_method: z.union([z.enum(expensePaymentMethods), z.literal("")]).transform((value) => value || null),
  reference_number: optional(160),
  tracking_number: optional(40),
  notes: optional(4000),
  paid_from_account: z.union([z.enum(kargodoorAccountIds), z.literal("")]).transform((value) => value || null),
  paid_to_account: z.union([z.enum(nihaoAccountIds), z.literal("")]).transform((value) => value || null),
}).strict();

export function parseExpenseForm(form: URLSearchParams) {
  const keys = Object.keys(expenseSchema.shape);
  for (const key of form.keys()) {
    if (![...keys, "csrf"].includes(key) || form.getAll(key).length !== 1) {
      throw new ZodError([{ code: "custom", path: [key], message: "Unexpected or repeated form field" }]);
    }
  }
  return expenseSchema.parse(Object.fromEntries(keys.map((key) => [key, form.get(key) ?? ""])));
}

/** Ni Hao's paper for a shipment (Edit shipment → Ni Hao details). */
export const niHaoDetailsSchema = z.object({
  nihao_no: optional(40),
  nihao_doc_no: optional(40),
  nihao_date: date,
  nihao_tracking: optional(80),
}).strict();
export type NiHaoDetailsInput = z.infer<typeof niHaoDetailsSchema>;
