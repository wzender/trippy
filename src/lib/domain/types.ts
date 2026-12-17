import { z } from "zod";

export const CATEGORIES = [
  "attraction", "museum", "restaurant", "hotel", "flight", "cruise", "train",
  "car_rental", "shopping", "walking", "transportation", "free_time", "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const TRANSPORT_MODES = ["walk", "drive", "taxi", "transit", "train", "shuttle", "ferry", "flight", "other"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const PRIORITIES = ["must", "high", "normal", "low"] as const;
export const STATUSES = ["idea", "planned", "booked", "confirmed", "done", "cancelled"] as const;
export const ROLES = ["owner", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** "HH:MM", 24-hour. */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)");
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export interface OpeningHours {
  weekly?: Partial<Record<Weekday, [string, string][]>>;
  notes?: string;
}

export interface Location {
  id: string;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  coordinatesSource: string | null;
  website: string | null;
  openingHours: OpeningHours | null;
  openingHoursSource: string | null;
  openingHoursVerifiedAt: string | null;
}

export interface Day {
  id: string;
  date: string;
  timezone: string;
  title: string | null;
  notes: string | null;
}

export interface Item {
  id: string;
  dayId: string;
  date: string;
  title: string;
  category: Category;
  startTime: string | null;
  endTime: string | null;
  position: number;
  locationId: string | null;
  admissionFee: string | null;
  reservationInfo: string | null;
  notes: string | null;
  transportMode: TransportMode | null;
  estTravelMinutes: number | null;
  estimatedCost: number | null;
  costCurrency: string | null;
  priority: (typeof PRIORITIES)[number];
  status: (typeof STATUSES)[number];
  isLocked: boolean;
  lockReason: string | null;
  anchor: "arrival" | "departure" | null;
  dataSource: string | null;
  version: number;
  updatedAt: string;
}

export interface TransportSegment {
  id: string;
  fromItemId: string;
  toItemId: string;
  mode: TransportMode;
  durationMinutes: number | null;
  distanceMeters: number | null;
  source: string;
  isVerified: boolean;
  verifiedAt: string | null;
}

export type ConstraintKind =
  | "return_by" | "meal_window" | "min_buffer_minutes" | "max_daily_walking_km"
  | "max_daily_budget" | "max_active_hours" | "preferred_transport" | "accessibility";

export interface Constraint {
  id: string;
  dayId: string | null;
  kind: ConstraintKind;
  params: Record<string, unknown>;
  isHard: boolean;
  description: string | null;
}

export interface Trip {
  id: string;
  name: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  defaultCurrency: string;
  defaultLanguage: string;
  defaultTimezone: string;
  status: "active" | "archived";
  role: Role;
  createdAt: string;
  updatedAt: string;
}

/** Everything the itinerary screens, validator and assistant work from. */
export interface TripState {
  trip: Trip;
  days: Day[];
  items: Item[];
  locations: Location[];
  segments: TransportSegment[];
  constraints: Constraint[];
}

// ---------------------------------------------------------------------------
// Change operations: the only way the itinerary changes.
// ---------------------------------------------------------------------------

export const locationInputSchema = z.object({
  name: z.string().min(1).max(300),
  address: z.string().max(500).nullish(),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  website: z.string().url().max(500).nullish(),
});
export type LocationInput = z.infer<typeof locationInputSchema>;

/** Fields a change may set on an item. Locking is deliberately not here. */
export const itemFieldsSchema = z.object({
  title: z.string().min(1).max(300),
  category: z.enum(CATEGORIES),
  startTime: timeSchema.nullable(),
  endTime: timeSchema.nullable(),
  admissionFee: z.string().max(200).nullable(),
  reservationInfo: z.string().max(1000).nullable(),
  notes: z.string().max(5000).nullable(),
  transportMode: z.enum(TRANSPORT_MODES).nullable(),
  estTravelMinutes: z.number().int().min(0).max(24 * 60).nullable(),
  estimatedCost: z.number().min(0).max(1e9).nullable(),
  costCurrency: z.string().length(3).nullable(),
  priority: z.enum(PRIORITIES),
  status: z.enum(STATUSES),
  location: locationInputSchema.nullable(),
}).partial();
export type ItemFields = z.infer<typeof itemFieldsSchema>;

export const changeOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("create_item"),
    /** Optional fixed id (used by undo to recreate a deleted item). */
    id: z.string().uuid().optional(),
    date: dateSchema,
    fields: itemFieldsSchema.extend({ title: z.string().min(1).max(300) }),
    /** Only used when undo recreates a deleted locked item. */
    restoreLock: z.object({ locked: z.boolean(), reason: z.string().nullable(), anchor: z.enum(["arrival", "departure"]).nullable() }).optional(),
  }),
  z.object({ op: z.literal("update_item"), itemId: z.string().uuid(), fields: itemFieldsSchema }),
  z.object({
    op: z.literal("move_item"),
    itemId: z.string().uuid(),
    toDate: dateSchema,
    startTime: timeSchema.nullable().optional(),
    endTime: timeSchema.nullable().optional(),
  }),
  z.object({ op: z.literal("delete_item"), itemId: z.string().uuid() }),
  z.object({ op: z.literal("set_lock"), itemId: z.string().uuid(), locked: z.boolean(), reason: z.string().max(300).nullable().optional() }),
]);
export type ChangeOp = z.infer<typeof changeOpSchema>;

export type ChangeSource = "manual" | "ai" | "undo" | "import" | "system";

export type Severity = "error" | "warning" | "info";
export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  /** Values for translated messages (see i18n issue templates). */
  params: Record<string, string | number>;
  itemIds: string[];
  date?: string;
  /** Stable key so before/after comparisons can tell which issues are new. */
  key: string;
}
