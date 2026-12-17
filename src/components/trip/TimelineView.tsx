"use client";

import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Lock, MapPin } from "lucide-react";
import type { Issue, Item, TripState } from "@/lib/domain/types";
import { reorderOps } from "@/lib/domain/reorder";
import { googleMapsDirectionsUrl } from "@/lib/maps/types";
import { useT } from "../Providers";
import { CATEGORY_COLOR, CategoryIcon, SeverityIcon, worstSeverity } from "./ui";
import { useTrip } from "./TripProvider";

export function TimelineView({ items, issues, onOpen }: { items: Item[]; issues: Issue[]; onOpen(i: Item): void }) {
  const t = useT();
  const { state, canEdit, applyChange } = useTrip();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  if (!state) return null;

  async function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = items.findIndex((i) => i.id === e.active.id);
    const to = items.findIndex((i) => i.id === e.over!.id);
    if (from < 0 || to < 0) return;
    const ops = reorderOps(items, from, to);
    if (ops.length) await applyChange(ops, `Reorder: ${items[from].title}`);
  }

  if (items.length === 0) return <p className="card p-6 text-center text-sm text-stone-500">{t("it.noActivities")}</p>;
  return (
    <div>
      {canEdit && <p className="mb-2 text-xs text-stone-500">{t("it.dragHint")}</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-2">
            {items.map((item, idx) => (
              <TimelineCard key={item.id} item={item} prev={items.slice(0, idx).reverse()} next={items.slice(idx + 1)} state={state}
                issues={issues.filter((i) => i.itemIds.includes(item.id))} canEdit={canEdit} onOpen={() => onOpen(item)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function TimelineCard({ item, prev, next, state, issues, canEdit, onOpen }: {
  item: Item; prev: Item[]; next: Item[]; state: TripState; issues: Issue[]; canEdit: boolean; onOpen(): void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !canEdit || item.isLocked });
  const loc = item.locationId ? state.locations.find((l) => l.id === item.locationId) : undefined;
  const locOf = (i: Item) => (i.locationId ? state.locations.find((l) => l.id === i.locationId && l.lat != null && l.lng != null) : undefined);
  const worst = worstSeverity(issues);
  let directions: string | null = null;
  if (item.transportMode) {
    const from = prev.map(locOf).find(Boolean);
    const to = locOf(item) ?? next.map(locOf).find(Boolean);
    if (from && to && from.id !== to.id) directions = googleMapsDirectionsUrl({ lat: from.lat!, lng: from.lng! }, { lat: to.lat!, lng: to.lng! }, item.transportMode);
  }
  const isMove = item.category === "transportation";
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`card flex items-stretch gap-2 p-0 ${isDragging ? "z-10 opacity-80 shadow-lg" : ""} ${item.isLocked ? "border-sky-300 dark:border-sky-800" : ""}
        ${worst === "error" ? "ring-2 ring-red-300 dark:ring-red-800" : ""} ${isMove ? "bg-stone-50 dark:bg-stone-900/60" : ""}`}>
      <div className="flex w-20 shrink-0 flex-col items-center justify-center border-e border-stone-100 py-2 text-sm font-semibold tabular-nums dark:border-stone-800" dir="ltr">
        <span>{item.startTime ?? "--:--"}</span>
        {item.endTime && <span className="text-xs font-normal text-stone-500">{item.endTime}</span>}
      </div>
      <button className="min-w-0 flex-1 py-2 text-start" onClick={onOpen}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`chip ${CATEGORY_COLOR[item.category]}`}><CategoryIcon category={item.category} size={13} />{t(`cat.${item.category}`)}</span>
          {item.isLocked && <span className="chip bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200" title={item.lockReason ?? ""}><Lock size={12} />{t("it.locked")}</span>}
          {item.priority === "must" && <span className="chip bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200">{t("prio.must")}</span>}
          {worst && <SeverityIcon severity={worst} size={15} />}
        </div>
        <p className={`mt-1 font-medium ${isMove ? "text-sm text-stone-700 dark:text-stone-300" : ""}`}>{item.title}</p>
        {loc && <p className="flex items-center gap-1 text-xs text-stone-500"><MapPin size={12} />{loc.name}</p>}
        {item.transportMode && (
          <p className="text-xs text-stone-500">
            {t("it.travel", { mode: t(`mode.${item.transportMode}`), min: item.estTravelMinutes ?? "?" })} · {t("it.unverified")}
          </p>
        )}
        {item.notes && <p className="mt-0.5 line-clamp-2 text-xs text-stone-600 dark:text-stone-400">{item.notes}</p>}
        {issues.length > 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{issues.length} {t("it.issues").toLowerCase()}</p>}
      </button>
      <div className="flex shrink-0 flex-col items-center justify-center gap-1 pe-2">
        {directions && <a href={directions} target="_blank" rel="noreferrer" className="text-[11px] text-brand-600 underline" onClick={(e) => e.stopPropagation()}>{t("it.directions")}</a>}
        {canEdit && !item.isLocked && (
          <span {...attributes} {...listeners} aria-label="Drag" className="cursor-grab touch-none rounded p-1 text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800">
            <GripVertical size={18} />
          </span>
        )}
      </div>
    </li>
  );
}
