"use client";

/**
 * Pick one room (or every room) from a drop-down: stays one neat bar however many rooms a
 * course gets. "ALL" means every room.
 */
export function RoomSelect({
  rooms,
  value,
  onChange,
  counts,
  allowAll = true,
}: {
  rooms: string[];
  value: string;
  onChange: (room: string) => void;
  /** Optional head count shown after each room, e.g. "CED 1 DE-RA (32)". */
  counts?: (room: string) => number;
  /** Offer "ทุกห้อง" as the first choice. */
  allowAll?: boolean;
}) {
  const label = (r: string) => `${r === "ALL" ? "ทุกห้อง" : `ห้อง ${r}`}${counts ? ` (${counts(r)})` : ""}`;
  return (
    <label className="relative flex items-center">
      <span className="material-symbols-outlined pointer-events-none absolute left-3 text-lg text-primary">meeting_room</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="เลือกห้อง"
        className="min-w-[13rem] cursor-pointer appearance-none rounded-xl border border-outline-variant/40 bg-surface-container py-2 pl-10 pr-10 text-sm font-semibold text-on-surface outline-none hover:border-primary/60 focus:border-primary"
      >
        {(allowAll ? ["ALL", ...rooms] : rooms).map((r) => (
          <option key={r} value={r} className="bg-surface-container text-on-surface">
            {label(r)}
          </option>
        ))}
      </select>
      <span className="material-symbols-outlined pointer-events-none absolute right-3 text-lg text-on-surface-variant">expand_more</span>
    </label>
  );
}
