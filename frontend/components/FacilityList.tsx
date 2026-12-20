import { STATUS_STYLE, TYPE_COLORS, formatDistance } from "@/lib/format";
import type { FacilitySummary } from "@/lib/types";

interface Props {
  items: FacilitySummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}

export default function FacilityList({ items, selectedId, onSelect }: Props) {
  return (
    <ol className="divide-y divide-slate-200" aria-label="附近設施，依距離由近到遠">
      {items.map((f) => (
        <li key={f.id}>
          <button
            type="button"
            data-facility-id={f.id}
            onClick={() => onSelect(f.id)}
            aria-current={selectedId === f.id ? "true" : undefined}
            className={`flex min-h-11 w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 ${
              selectedId === f.id ? "bg-blue-50 shadow-[inset_4px_0_0_#1d4ed8]" : ""
            }`}
          >
            <span
              aria-hidden="true"
              className="mt-1.5 h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: TYPE_COLORS[f.type] }}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold leading-snug">{f.name}</span>
              <span className="block text-sm text-slate-700">
                {f.type_label}
                {f.district ? `・${f.district}` : ""}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <span className={`rounded border px-1.5 py-0.5 ${STATUS_STYLE[f.status]}`}>{f.status_label}</span>
                {f.is_test_data && (
                  <span className="rounded border border-orange-700 bg-orange-50 px-1.5 py-0.5 text-orange-900">
                    測試資料
                  </span>
                )}
              </span>
            </span>
            <span className="shrink-0 text-sm font-medium tabular-nums text-slate-800">
              {formatDistance(f.distance_m)}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
