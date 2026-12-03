import { z } from "zod"
import { ID_PROOF_ADVANCE, isValidGstin, normalizeIdProof } from "@/lib/gst-invoice.mjs"

const numericText = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .transform((value) => {
    if (value == null) return ""
    return String(value).trim()
  })

const requiredNumericText = numericText.refine(
  (value) => value !== "" && Number.isFinite(Number(value)),
  { message: "Required" }
)

const requiredText = z.string().trim().min(1, "Required")
const numericOnly = (val) => !val || /^\d+$/.test(val)
const numericOnlyMsg = "Only numbers allowed"
const invoiceFormat = (val) => !val || /^[A-Z0-9/-]+$/.test(val)
const invoiceFormatMsg = "Only A-Z, 0-9, / and - allowed"

// Deliveries very occasionally arrive with no transport paperwork at all — no
// transporter, no plate, no driver. Those still need logging, so the three
// fields are optional at the type level and required by this refinement unless
// the user explicitly ticks "No transporter details", which demands a written
// reason in its place. Shared by all three arrival forms: tile, bag and stone
// disagreed on which of the three were mandatory, for no reason anyone recorded.
const TRANSPORTER_FIELDS = [
  ["transporterName", "transporter"],
  ["truckLicensePlate", "truck number"],
  ["driverName", "driver name"],
]

export function refineTransporter(form, ctx) {
  if (form.transporterUnknown) {
    if (!String(form.notes || "").trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Explain why transporter details are unavailable.",
        path: ["notes"],
      })
    }
    return
  }

  for (const [path, label] of TRANSPORTER_FIELDS) {
    if (!String(form[path] || "").trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Enter the ${label}, or tick "No transporter details".`,
        path: [path],
      })
    }
  }
}

const optionalText = z.string().optional().default("")

export const arrivalItemSchema = z.object({
  itemId: z.string().optional().default(""),
  itemName: requiredText,
  brandName: requiredText,
  divisionName: requiredText,
  finish: requiredText,
  grade: requiredText,
  sizeLabel: z.string().optional().default(""),
  sizeWidthMm: requiredNumericText,
  sizeLengthMm: requiredNumericText,
  sizeUnit: z.string().optional().default("mm"),
  hsnCode: requiredText.refine(numericOnly, { message: numericOnlyMsg }),
  thicknessMm: requiredNumericText,
  qtySqm: numericText,
  costPerSqm: requiredNumericText,
  piecesPerBox: requiredNumericText,
  reorderLevel: numericText,
  description: z.string().optional().default(""),
  orderedBoxes: requiredNumericText,
  wholeQty: numericText,
  brokenQty: numericText,
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
}).superRefine((item, ctx) => {
  const hasWhole = Number(item.wholeQty || 0) > 0
  const hasBroken = Number(item.brokenQty || 0) > 0
  if (!hasWhole && !hasBroken) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter whole or broken quantity for each purchase row.",
      path: ["wholeQty"],
    })
  }
})

const dispatchItemShape = z.object({
  itemCategory: z.enum(["tile", "bag", "stone"]).default("tile"),
  itemId: z.string().min(1, "Select a stock item"),
  loadedWholeQty: numericText,
  loadedBrokenQty: numericText.optional().default(""),
  fromBroken: z.boolean().optional().default(false),
  sellUnit: z.enum(["box", "piece", "bag", "sqft"]).default("box"),
  ratePerUnit: numericText.optional().default(""),
  notes: z.string().optional().default(""),
  // Tile return fields — not editable by stock_maintainer (enforced in UI)
  returnWholeQty: numericText.optional().default(""),
  returnBrokenQty: numericText.optional().default(""),
  // Bag fields
  qtyBags: numericText.optional().default(""),
  // Legacy alias kept for backward compatibility with older payloads.
  ratePerBag: numericText.optional().default(""),
  returnQtyBags: numericText.optional().default(""),
  // Stone fields — fractional square feet, see lib/stock-sqft.js
  qtySqft: numericText.optional().default(""),
  returnQtySqft: numericText.optional().default(""),
})

function refineDispatchItem(item, ctx) {
  const isBag = item.itemCategory === "bag"
  const isStone = item.itemCategory === "stone"
  if (isStone) {
    if (Number(item.qtySqft || 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter quantity in sqft.", path: ["qtySqft"] })
    }
  } else if (isBag) {
    if (Number(item.qtyBags || 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter quantity in bags.", path: ["qtyBags"] })
    }
  } else if (item.fromBroken) {
    if (Number(item.loadedBrokenQty || 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter broken quantity sold.", path: ["loadedBrokenQty"] })
    }
  } else {
    if (Number(item.loadedWholeQty || 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter whole quantity for each dispatch row.", path: ["loadedWholeQty"] })
    }
  }
}

export const dispatchItemSchema = dispatchItemShape.superRefine(refineDispatchItem)

export const arrivalFormSchema = z.object({
  // Set when the goods are received against a purchase order.
  purchaseOrderId: z.string().optional().default(""),
  shipmentNumber: z.string().optional().default(""),
  supplierName: requiredText,
  truckLicensePlate: optionalText,
  driverName: optionalText,
  invoiceNumber: requiredText.refine(invoiceFormat, { message: invoiceFormatMsg }),
  invoiceDate: requiredText,
  originCity: requiredText,
  destinationWarehouseName: requiredText,
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).default("unpaid"),
  paidAmount: numericText,
  paymentDate: z.string().optional().default(""),
  paymentReference: z.string().optional().default(""),
  paymentMode: z.string().optional().default(""),
  transporterName: optionalText,
  transporterUnknown: z.boolean().default(false),
  // Truck trip this invoice rides on; "" means a delivery of its own.
  tripId: z.union([z.string(), z.number(), z.null(), z.undefined()]).transform((v) => (v == null ? "" : String(v))),
  // The operator's answer to "does this invoice share a truck?", which is not
  // the same question as tripId. "" is unanswered and blocks the save: while
  // "separate delivery" was the pre-selected default, the freight already typed
  // into the boxes got booked a second time without anyone deciding anything.
  // TripPicker writes "none" when this truck has no other trip to share.
  tripChoice: z
    .string()
    .optional()
    .default("")
    .refine((v) => v !== "", { message: "Say whether this invoice came on a truck already recorded." }),
  transportCost: requiredNumericText,
  laborCost: requiredNumericText,
  handlingCostPercent: requiredNumericText,
  fuelCostPercent: requiredNumericText,
  gstPercent: requiredNumericText,
  freightWeightKg: requiredNumericText,
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
  items: z.array(arrivalItemSchema).min(1, "Add at least one purchase item."),
}).superRefine((form, ctx) => {
  refineTransporter(form, ctx)

  const requiresPaymentDetails = form.paymentStatus === "partial" || form.paymentStatus === "paid"

  if (requiresPaymentDetails && Number(form.paidAmount || 0) <= 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter the paid amount.",
      path: ["paidAmount"],
    })
  }

  if (requiresPaymentDetails && !form.paymentDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Select the payment date.",
      path: ["paymentDate"],
    })
  }

  if (form.paymentStatus === "paid" && !form.paymentMode) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter the payment mode.",
      path: ["paymentMode"],
    })
  }
})

export const bagArrivalItemSchema = z.object({
  id: z.number().optional(),
  itemCategory: z.string().default("bag"),
  itemId: z.string().optional().default(""),
  itemName: requiredText,
  brandName: requiredText,
  typeName: requiredText,
  qtyBags: requiredNumericText,
  weightPerUnitKg: numericText,
  ratePerBag: requiredNumericText,
  hsnCode: z.string().optional().default("").refine(numericOnly, { message: numericOnlyMsg }),
  description: z.string().optional().default(""),
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
})

export const bagArrivalFormSchema = z.object({
  // Set when the goods are received against a purchase order.
  purchaseOrderId: z.string().optional().default(""),
  supplierName: requiredText,
  truckLicensePlate: optionalText,
  driverName: optionalText,
  invoiceNumber: requiredText.refine(invoiceFormat, { message: invoiceFormatMsg }),
  invoiceDate: requiredText,
  originCity: z.string().optional().default(""),
  destinationWarehouseName: z.string().optional().default(""),
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).default("unpaid"),
  paidAmount: numericText,
  paymentDate: z.string().optional().default(""),
  paymentReference: z.string().optional().default(""),
  paymentMode: z.string().optional().default(""),
  transporterName: optionalText,
  transporterUnknown: z.boolean().default(false),
  // Truck trip this invoice rides on; "" means a delivery of its own.
  tripId: z.union([z.string(), z.number(), z.null(), z.undefined()]).transform((v) => (v == null ? "" : String(v))),
  // The operator's answer to "does this invoice share a truck?", which is not
  // the same question as tripId. "" is unanswered and blocks the save: while
  // "separate delivery" was the pre-selected default, the freight already typed
  // into the boxes got booked a second time without anyone deciding anything.
  // TripPicker writes "none" when this truck has no other trip to share.
  tripChoice: z
    .string()
    .optional()
    .default("")
    .refine((v) => v !== "", { message: "Say whether this invoice came on a truck already recorded." }),
  transportCost: numericText,
  laborCost: numericText,
  handlingCostPercent: numericText,
  fuelCostPercent: numericText,
  gstPercent: numericText,
  freightWeightKg: numericText,
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
  items: z.array(bagArrivalItemSchema).min(1, "Add at least one bag item."),
}).superRefine(refineTransporter)

export const bagDispatchItemSchema = z.object({
  itemCategory: z.string().default("bag"),
  itemId: z.string().min(1, "Select a bag product"),
  qtyBags: requiredNumericText,
  ratePerUnit: numericText.optional().default(""),
  // Legacy alias kept for backward compatibility with older payloads.
  ratePerBag: numericText,
  notes: z.string().optional().default(""),
  returnQtyBags: numericText,
})

export const bagDispatchFormSchema = z.object({
  shipmentNumber: z.string().optional().default(""),
  customerName: z.string().trim().min(1, "Customer name is required"),
  customerPhoneNumber: z.string().default("").refine(
    (val) => !val || /^\+?[\d\s()\-]{10,15}$/.test(val),
    { message: "Enter a valid phone number (10–15 digits)" }
  ),
  truckLicensePlate: z.string().optional().default(""),
  driverName: z.string().optional().default(""),
  invoiceNumber: z.string().trim().min(1, "Invoice number is required").refine(invoiceFormat, { message: invoiceFormatMsg }),
  salespersonName: z.string().optional().default(""),
  dispatchDate: z.string().min(1, "Invoice date is required"),
  transportCost: numericText,
  laborCost: numericText,
  notes: z.string().optional().default(""),
  items: z.array(bagDispatchItemSchema).min(1, "Add at least one bag item."),
})

// ---- Stone (Kota etc) arrivals: quantity is total sqft, fractional. GST is 5%.
// Stone DISPATCH needs no schema of its own — dispatchItemSchema above handles it
// via itemCategory === 'stone', because dispatches are one form with mixed rows. ----

export const stoneArrivalItemSchema = z.object({
  id: z.number().optional(),
  itemCategory: z.string().default("stone"),
  itemId: z.string().optional().default(""),
  itemName: requiredText,
  brandName: requiredText,
  typeName: requiredText,
  // Slab size is recorded per consignment for the record only — it changes
  // between deliveries, so it is NOT used to derive stock. qtySqft is the truth.
  sizeLabel: z.string().optional().default(""),
  qtySqft: requiredNumericText.refine((v) => Number(v) > 0, { message: "Enter quantity in sqft." }),
  ratePerSqft: requiredNumericText.refine((v) => Number(v) > 0, { message: "Enter a rate per sqft." }),
  thicknessMm: numericText,
  hsnCode: z.string().optional().default("").refine(numericOnly, { message: numericOnlyMsg }),
  description: z.string().optional().default(""),
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
})

export const stoneArrivalFormSchema = z.object({
  // Set when the goods are received against a purchase order.
  purchaseOrderId: z.string().optional().default(""),
  supplierName: requiredText,
  truckLicensePlate: optionalText,
  driverName: optionalText,
  invoiceNumber: requiredText.refine(invoiceFormat, { message: invoiceFormatMsg }),
  invoiceDate: requiredText,
  originCity: z.string().optional().default(""),
  destinationWarehouseName: z.string().optional().default(""),
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).default("unpaid"),
  paidAmount: numericText,
  paymentDate: z.string().optional().default(""),
  paymentReference: z.string().optional().default(""),
  paymentMode: z.string().optional().default(""),
  transporterName: optionalText,
  transporterUnknown: z.boolean().default(false),
  // Truck trip this invoice rides on; "" means a delivery of its own.
  tripId: z.union([z.string(), z.number(), z.null(), z.undefined()]).transform((v) => (v == null ? "" : String(v))),
  // The operator's answer to "does this invoice share a truck?", which is not
  // the same question as tripId. "" is unanswered and blocks the save: while
  // "separate delivery" was the pre-selected default, the freight already typed
  // into the boxes got booked a second time without anyone deciding anything.
  // TripPicker writes "none" when this truck has no other trip to share.
  tripChoice: z
    .string()
    .optional()
    .default("")
    .refine((v) => v !== "", { message: "Say whether this invoice came on a truck already recorded." }),
  transportCost: numericText,
  laborCost: numericText,
  handlingCostPercent: numericText,
  fuelCostPercent: numericText,
  // Stone is taxed at 5%, tiles at 18%. Still editable — this is only the default.
  gstPercent: numericText,
  freightWeightKg: numericText,
  discountAmount: numericText.optional().default(""),
  notes: z.string().optional().default(""),
  items: z.array(stoneArrivalItemSchema).min(1, "Add at least one stone item."),
}).superRefine(refineTransporter)



export const dispatchFormSchema = z.object({
  shipmentNumber: z.string()
    .optional()
    .default("")
    .refine((val) => !val || /^[A-Za-z0-9/_-]+$/.test(val), { message: "Only letters, numbers, /, - or _ allowed" }),
  customerName: z.string().trim().min(1, "Customer name is required"),
  // Set when a saved customer is picked from the suggestions (CustomerPhoneNameFields).
  customerId: z.string().optional().default(""),
  customerPhoneNumber: z.string()
    .default("")
    .refine(
      (val) => !val || /^\+?[\d\s()\-]{10,15}$/.test(val),
      { message: "Enter a valid phone number (10–15 digits)" }
    ),
  truckLicensePlate: z.string().trim().min(1, "Truck license plate is required")
    .refine((val) => /^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{1,4}$/i.test(val), {
      message: "Enter a valid license plate (e.g. RJ 14 XY 0000)",
    }),
  driverName: z.string().trim().min(1, "Driver name is required")
    .refine((val) => /^[A-Za-z\s.'-]{2,}$/.test(val), { message: "Enter a valid driver name" }),
  invoiceNumber: z.string().trim().min(1, "Invoice number is required")
    .refine(invoiceFormat, { message: invoiceFormatMsg }),
  salespersonName: z.string().optional().default(""),
  salespersonUserId: z.string().trim().min(1, "Select a salesperson from the list"),
  dispatchDate: z.string().min(1, "Invoice date is required"),
  transportCost: numericText,
  laborCost: numericText,
  notes: z.string().optional().default(""),
  items: z.array(dispatchItemSchema).min(1, "Add at least one dispatch item."),
})

// Estimate / tax invoice. Lines are dispatch rows plus HSN and GST rate, so an
// approved invoice prefills the dispatch form without any mapping.
const invoiceItemSchema = dispatchItemShape.extend({
  // 6 digits minimum: required on every tax invoice once turnover exceeds ₹5 crore.
  hsnCode: z.string().trim().default("").refine((val) => !val || /^\d{6,8}$/.test(val), { message: "HSN is 6–8 digits" }),
  gstRate: numericText.optional().default("18"),
}).superRefine((item, ctx) => {
  refineDispatchItem({ ...item, fromBroken: false }, ctx)
  if (Number(item.ratePerUnit || 0) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a rate.", path: ["ratePerUnit"] })
  }
})

export const invoiceFormSchema = z.object({
  locationId: z.string().min(1, "Select the branch this sale is made from"),
  customerName: z.string().trim().min(1, "Customer name is required"),
  customerId: z.string().optional().default(""),
  customerPhoneNumber: z.string().default("").refine(
    (val) => !val || /^\+?[\d\s()\-]{10,15}$/.test(val),
    { message: "Enter a valid phone number (10–15 digits)" }
  ),
  billToAddress: optionalText,
  billToGstin: z.string().trim().toUpperCase().default(""),
  billToStateCode: z.string().min(1, "Select the customer's state (place of supply)"),
  // City and PIN are needed by the e-invoice and e-way bill portals.
  billToCity: z.string().trim().min(3, "Enter the city"),
  billToPincode: z.string().trim().regex(/^[1-9]\d{5}$/, "6-digit PIN code"),
  shipToAddress: optionalText,
  shipToPincode: z.string().trim().default("").refine((val) => !val || /^[1-9]\d{5}$/.test(val), { message: "6-digit PIN code" }),
  salespersonName: optionalText,
  salespersonUserId: optionalText,
  // Who sent the customer (thekedar / mistri). Internal; never printed.
  referredByName: optionalText,
  referredByPhone: z.string().default("").refine(
    (val) => !val || /^\+?[\d\s()\-]{10,15}$/.test(val),
    { message: "Enter a valid phone number (10–15 digits)" }
  ),
  notes: optionalText,
  items: z.array(invoiceItemSchema).min(1, "Add at least one item."),
  // Optional cartage / loading billed with the goods: a service line (SAC 99…).
  charges: z.array(z.object({
    label: z.string().trim().min(1, "Name the charge"),
    sacCode: z.string().trim().regex(/^99\d{4}$/, "SAC is 6 digits starting with 99"),
    amount: requiredNumericText.refine((val) => Number(val) > 0, { message: "Enter an amount" }),
    gstRate: numericText.optional().default("18"),
  })).default([]),
  // Advance the customer paid against this estimate; the server checks it against the bill.
  advanceAmount: numericText.optional().default(""),
  advanceDate: optionalText,
  advanceMode: optionalText,
  advanceIdProof: optionalText,
  // Form only: billing address copied from the delivery address.
  sameAddress: z.boolean().optional().default(true),
}).superRefine((form, ctx) => {
  // The billing PIN is required, so with "same address" the delivery PIN is.
  if (form.sameAddress && !/^[1-9]\d{5}$/.test(form.shipToPincode || "")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "6-digit PIN code", path: ["shipToPincode"] })
  }
  if (Number(form.advanceAmount) > 0 && !form.advanceMode) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "How was it paid?", path: ["advanceMode"] })
  }
  if (Number(form.advanceAmount) > ID_PROOF_ADVANCE && form.advanceIdProof && !normalizeIdProof(form.advanceIdProof)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "PAN (ABCDE1234F) or 12-digit Aadhaar", path: ["advanceIdProof"] })
  }
  if (form.billToGstin && !isValidGstin(form.billToGstin, form.billToStateCode)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "15 characters, starting with the state code", path: ["billToGstin"] })
  }
})
