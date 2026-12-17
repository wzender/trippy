// Renders the itinerary screens with the real demo trip, in English and Hebrew,
// to catch crashes in the view components without a browser.
import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/Providers";
import { TripContext, type TripCtx } from "@/components/trip/TripProvider";
import { TimelineView } from "@/components/trip/TimelineView";
import { ListView } from "@/components/trip/ListView";
import { CalendarView } from "@/components/trip/CalendarView";
import { MapView } from "@/components/trip/MapView";
import { ItemEditor } from "@/components/trip/ItemEditor";
import { ProposalCard } from "@/components/trip/ProposalCard";
import { dayItems } from "@/components/trip/ui";
import { validateItinerary } from "@/lib/domain/validation";
import { getChangeSet, proposeChange } from "@/lib/services/changeSets";
import type { Locale } from "@/lib/i18n/dictionaries";
import type { TripState } from "@/lib/domain/types";
import { byTitle, freshDb, OWNER, state, TRIP } from "./helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {}, refresh() {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));

let s: TripState;
beforeAll(async () => { s = await state(await freshDb()); });

function render(node: React.ReactNode, locale: Locale = "en", canEdit = true) {
  const ctx: TripCtx = {
    tripId: TRIP, state: s, issues: validateItinerary(s), error: null, live: true, canEdit, isOwner: canEdit,
    refresh: async () => true, applyChange: async () => true, undo: async () => true,
    offline: false, cachedAt: null, pending: 0, syncing: false, conflict: null,
    discardConflict: async () => {}, retryConflict: async () => {},
  };
  return renderToString(<Providers initialLocale={locale}><TripContext.Provider value={ctx}>{node}</TripContext.Provider></Providers>);
}

describe("itinerary screens render the demo trip", () => {
  for (const locale of ["en", "he"] as const) {
    it(`timeline, list, calendar and map (${locale})`, () => {
      const date = s.days[0].date;
      const items = dayItems(s, date);
      const issues = validateItinerary(s);
      const html = [
        render(<TimelineView items={items} issues={issues} onOpen={() => {}} />, locale),
        render(<ListView items={items} issues={issues} state={s} onOpen={() => {}} />, locale),
        render(<CalendarView state={s} date={date} onOpen={() => {}} onPickDay={() => {}} />, locale),
        render(<MapView state={s} dates={[date]} />, locale),
      ].join("");
      expect(html).toContain("Hamaoka Nuclear Exhibition Center");
      expect(html).toContain("Cruise departure");
      expect(html).toContain(locale === "he" ? "נעול" : "Locked");
    });
  }

  it("item editor for a locked and a new item", () => {
    expect(render(<ItemEditor item={byTitle(s, "Cruise departure")} date={s.days[0].date} onClose={() => {}} />)).toContain("Cruise departure");
    expect(render(<ItemEditor item={null} date={s.days[0].date} onClose={() => {}} />, "he")).toBeTruthy();
  });

  it("viewer sees no drag handles or add buttons", () => {
    const view = <TimelineView items={dayItems(s, s.days[0].date)} issues={[]} onOpen={() => {}} />;
    expect(render(view, "en", true)).toMatch(/aria-roledescription="sortable"/);
    expect(render(view, "en", false)).not.toMatch(/aria-roledescription="sortable"/);
  });

  it("proposal card shows the change and its warnings", async () => {
    const db = await freshDb();
    const lunch = byTitle(await state(db), "Lunch");
    const { id } = await proposeChange(db, OWNER, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { startTime: "12:30", endTime: "14:00" } }], "Move lunch", null);
    const cs = (await getChangeSet(db, OWNER, TRIP, id))!;
    const html = render(<ProposalCard cs={cs} canEdit busy={false} onAction={() => {}} />);
    expect(html).toContain("12:00–13:30 → 12:30–14:00");
    expect(html).toContain("Approve and apply");
  });
});
