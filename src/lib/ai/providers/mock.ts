import { addMinutes, durationMinutes, toMinutes } from "@/lib/domain/time";
import type { ChangeOp, Item, TripState } from "@/lib/domain/types";
import { validateItinerary } from "@/lib/domain/validation";
import type { AiProvider, ProviderInput } from "../types";

/**
 * Offline demo assistant. It is NOT an AI model: it understands a handful of
 * English sentence patterns so the approve / reject / undo flow can be tried
 * without an API key. Its proposals go through exactly the same validation and
 * approval path as a real model's.
 */
export const mockProvider: AiProvider = {
  id: "mock",
  label: "Offline demo assistant (simulated, rule-based)",
  simulated: true,
  async respond(input: ProviderInput) {
    const text = input.history.at(-1)?.content.trim() ?? "";
    const { state, contextDate } = input.context;
    const lower = text.toLowerCase();
    const date = contextDate ?? state.days[0]?.date ?? null;

    if (/\b(problem|issue|conflict|check)/.test(lower)) return describeIssues(state);
    if (/\b(summary|summari[sz]e|overview|what('?s| is) (planned|on)|show (me )?the (day|plan))/.test(lower)) return describeDay(state, date);

    const parsed = parseCommand(lower, state, date);
    if ("error" in parsed) return parsed.error;
    const raw = await input.runTool("propose_changes", { summary: parsed.summary, ops: parsed.ops });
    const result = JSON.parse(raw) as { error?: string; status?: string; blockingProblems?: string[]; newWarnings?: string[]; resolvedProblems?: string[] };
    if (result.error) return `I couldn't prepare that change: ${result.error}`;
    const lines = [`I've prepared a change: ${parsed.summary}.`];
    if (result.blockingProblems?.length) {
      lines.push(`It can't be applied: ${result.blockingProblems.join(" ")}`);
      lines.push("Try a different time, or ask me to check the day for problems.");
    } else {
      lines.push("Nothing has changed yet. Review it below and approve or reject it.");
      if (result.newWarnings?.length) lines.push(`Heads up: ${result.newWarnings.join(" ")}`);
      if (result.resolvedProblems?.length) lines.push(`It also fixes: ${result.resolvedProblems.join(" ")}`);
    }
    return lines.join("\n\n");
  },
};

const HELP =
  "I'm the offline demo assistant, so I understand only simple requests. Try:\n" +
  "- \"Move lunch 30 minutes later\"\n- \"Move Marine Park to 13:45\"\n- \"Shorten the museum by 15 minutes\"\n" +
  "- \"Add coffee break at 14:20 for 15 minutes\"\n- \"Remove free time\"\n- \"Check for problems\" or \"Summarize the day\"\n" +
  "Add an Anthropic or OpenAI key to use a real model.";

type Parsed = { summary: string; ops: ChangeOp[] } | { error: string };

function parseCommand(text: string, state: TripState, date: string | null): Parsed {
  let m: RegExpExecArray | null;

  // move/push/shift X (by) N minutes|hours later|earlier
  if ((m = /^(?:please\s+)?(?:move|push|shift|delay|make)\s+(.+?)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\s+(later|earlier|forward|back)/.exec(text))) {
    const item = findItem(state, m[1], date);
    if (!item) return notFound(m[1]);
    const delta = Math.round(Number(m[2]) * (m[3].startsWith("h") ? 60 : 1)) * (m[4] === "earlier" || m[4] === "back" ? -1 : 1);
    if (!item.startTime) return { error: `${item.title} has no start time to move.` };
    const start = addMinutes(item.startTime, delta);
    const end = item.endTime ? addMinutes(item.endTime, delta) : null;
    if (!start || (item.endTime && !end)) return { error: "That would move it past midnight." };
    return { summary: `Move ${item.title} to ${start}${end ? `–${end}` : ""}`, ops: [{ op: "update_item", itemId: item.id, fields: { startTime: start, endTime: end } }] };
  }

  // move X to HH:MM
  if ((m = /^(?:please\s+)?(?:move|reschedule|start)\s+(.+?)\s+(?:to|at)\s+(.+)$/.exec(text))) {
    const item = findItem(state, m[1], date);
    if (!item) return notFound(m[1]);
    const start = parseTime(m[2]);
    if (!start) return { error: `I couldn't read the time "${m[2]}". Use something like 13:45.` };
    const dur = durationMinutes(item.startTime, item.endTime);
    const end = dur !== null ? addMinutes(start, dur) : null;
    return { summary: `Move ${item.title} to ${start}${end ? `–${end}` : ""}`, ops: [{ op: "update_item", itemId: item.id, fields: { startTime: start, endTime: end } }] };
  }

  // extend / shorten X by N minutes
  if ((m = /^(?:please\s+)?(extend|lengthen|shorten|cut)\s+(.+?)\s+by\s+(\d+)\s*(?:minutes?|mins?|m)\b/.exec(text))) {
    const item = findItem(state, m[2], date);
    if (!item) return notFound(m[2]);
    if (!item.endTime) return { error: `${item.title} has no end time.` };
    const delta = Number(m[3]) * (m[1] === "shorten" || m[1] === "cut" ? -1 : 1);
    const end = addMinutes(item.endTime, delta);
    if (!end) return { error: "That end time doesn't fit in the day." };
    return { summary: `${delta > 0 ? "Extend" : "Shorten"} ${item.title} to end at ${end}`, ops: [{ op: "update_item", itemId: item.id, fields: { endTime: end } }] };
  }

  // remove / delete / cancel X
  if ((m = /^(?:please\s+)?(?:remove|delete|cancel|drop)\s+(.+)$/.exec(text))) {
    const item = findItem(state, m[1], date);
    if (!item) return notFound(m[1]);
    return { summary: `Remove ${item.title}`, ops: [{ op: "delete_item", itemId: item.id }] };
  }

  // add X at HH:MM (for N minutes) | add X from HH:MM to HH:MM
  if ((m = /^(?:please\s+)?add\s+(?:an?\s+)?(.+?)\s+(?:at|from)\s+([0-9:.apm\s]+?)(?:\s+(?:to|until|-)\s+([0-9:.apm\s]+?))?(?:\s+for\s+(\d+)\s*(minutes?|mins?|hours?|h))?$/.exec(text))) {
    if (!date) return { error: "Open a day first so I know where to add it." };
    const start = parseTime(m[2]);
    if (!start) return { error: `I couldn't read the time "${m[2]}".` };
    let end: string | null = m[3] ? parseTime(m[3]) : null;
    if (!end && m[4]) end = addMinutes(start, Number(m[4]) * (m[5].startsWith("h") ? 60 : 1));
    if (!end) end = addMinutes(start, 30);
    const title = capitalize(m[1]);
    return {
      summary: `Add ${title} at ${start}–${end}`,
      ops: [{ op: "create_item", date, fields: { title, category: guessCategory(title), startTime: start, endTime: end } }],
    };
  }

  return { error: HELP };
}

const STOP = new Set(["the", "a", "an", "to", "at", "in", "of", "near", "visit", "my", "our", "time", "and", "for"]);

/** Picks the activity whose title shares the most words with the phrase, preferring the day in view. */
function findItem(state: TripState, phrase: string, date: string | null): Item | undefined {
  const words = phrase.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
  if (words.length === 0) return undefined;
  let best: { item: Item; score: number } | undefined;
  for (const item of state.items) {
    const title = item.title.toLowerCase();
    let score = words.filter((w) => title.includes(w)).length * 10;
    if (score === 0) continue;
    if (title.startsWith(words[0])) score += 5;
    if (item.date === date) score += 2;
    if (item.category === "transportation") score -= 3; // "museum" means the visit, not the drive to it
    if (!best || score > best.score) best = { item, score };
  }
  return best?.item;
}

function notFound(phrase: string): Parsed {
  return { error: `I couldn't find an activity matching "${phrase}". Use a word from its title, like "lunch" or "lighthouse".` };
}

function parseTime(raw: string): string | null {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*$/.exec(raw);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function guessCategory(title: string) {
  const t = title.toLowerCase();
  if (/lunch|dinner|breakfast|coffee|cafe|restaurant|sushi|ramen|meal/.test(t)) return "restaurant" as const;
  if (/museum|gallery/.test(t)) return "museum" as const;
  if (/shop|market|souvenir/.test(t)) return "shopping" as const;
  if (/walk|stroll|hike/.test(t)) return "walking" as const;
  if (/break|rest|free/.test(t)) return "free_time" as const;
  return "attraction" as const;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function describeIssues(state: TripState): string {
  const issues = validateItinerary(state).filter((i) => i.severity !== "info");
  if (issues.length === 0) return "I don't see any scheduling problems. (I check times, overlaps, the return-to-port deadline, opening hours and missing transport; travel times themselves are not verified.)";
  return `I found ${issues.length} thing${issues.length > 1 ? "s" : ""} to look at:\n` + issues.map((i) => `- ${i.message}`).join("\n");
}

function describeDay(state: TripState, date: string | null): string {
  const day = state.days.find((d) => d.date === date);
  if (!day) return "There's nothing planned yet.";
  const items = state.items.filter((i) => i.dayId === day.id).sort((a, b) => (toMinutes(a.startTime) ?? 9999) - (toMinutes(b.startTime) ?? 9999));
  return `Plan for ${day.date}:\n` + items.map((i) => `- ${i.startTime ?? "--:--"}${i.endTime ? `–${i.endTime}` : ""} ${i.title}${i.isLocked ? " (locked)" : ""}`).join("\n");
}
