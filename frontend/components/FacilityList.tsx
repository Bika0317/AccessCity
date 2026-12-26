import { FIT_STYLE, STATUS_STYLE, TYPE_COLORS, formatDistance, walkText } from "@/lib/format";
import type { Evaluation } from "@/lib/modes";
import type { FacilitySummary } from "@/lib/types";

interface Props {
  items: FacilitySummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  walks?: Record<number, { duration_s: number }>; // 實際步行時間
  evaluations?: Record<number, Evaluation>; // 個人化模式的判定；一般模式不傳
  markedIds?: number[]; // 使用者這次瀏覽標記「不能用」的設施
}

/** 個人化模式的標籤：必要需求的判定＋加分項（例如高齡模式的無障礙廁所）。文字本身就說明，不只靠顏色 */
export function FitBadges({ e, className = "" }: { e: Evaluation; className?: string }) {
  if (e.fit === "none" && !e.highlight) return null;
  return (
    <span className={`flex flex-wrap gap-2 text-sm ${className}`}>
      {e.fit !== "none" && <span className={`rounded border px-1.5 py-0.5 ${FIT_STYLE[e.fit]}`}>{e.summary}</span>}
      {e.highlight && <span className={`rounded border px-1.5 py-0.5 ${FIT_STYLE.match}`}>無障礙：{e.highlight}</span>}
    </span>
  );
}

export default function FacilityList({ items, selectedId, onSelect, walks = {}, evaluations, markedIds = [] }: Props) {
  return (
    <ol
      className="divide-y divide-line"
      aria-label={evaluations ? "附近設施，符合需求的在前，同一級再依距離由近到遠" : "附近設施，依距離由近到遠"}
    >
      {items.map((f) => (
        <li key={f.id}>
          <button
            type="button"
            data-facility-id={f.id}
            onClick={() => onSelect(f.id)}
            aria-current={selectedId === f.id ? "true" : undefined}
            className={`flex min-h-11 w-full items-start gap-3 px-4 py-3 text-left hover:bg-mist ${
              selectedId === f.id ? "bg-mist shadow-[inset_4px_0_0_#1c2430]" : ""
            }`}
          >
            <span
              aria-hidden="true"
              className="mt-1.5 h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: TYPE_COLORS[f.type] }}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold leading-snug">{f.name}</span>
              <span className="block text-sm text-ink-soft">
                {f.type_label}
                {f.district ? `・${f.district}` : ""}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <span className={`rounded border px-1.5 py-0.5 ${STATUS_STYLE[f.status]}`}>{f.status_label}</span>
                {markedIds.includes(f.id) && (
                  <span className="rounded border border-red-700 bg-red-50 px-1.5 py-0.5 text-red-900">你標記不能用</span>
                )}
                {evaluations?.[f.id] && <FitBadges e={evaluations[f.id]} />}
                {f.is_test_data && (
                  <span className="rounded border border-orange-700 bg-orange-50 px-1.5 py-0.5 text-orange-900">
                    測試資料
                  </span>
                )}
              </span>
            </span>
            <span className="shrink-0 text-right text-sm tabular-nums">
              <span className="block font-medium text-ink">{formatDistance(f.distance_m)}</span>
              <span className="block text-ink-soft">{walkText(f.distance_m, walks[f.id])}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
