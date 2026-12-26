import { useEffect, useRef } from "react";
import { WEIGHTS, alternativeSummary, type AlternativesResult } from "@/lib/alternatives";
import { FIT_STYLE, QUALITY_STYLE, formatDistance, formatRadius } from "@/lib/format";
import type { FacilityDetail } from "@/lib/types";

interface Props {
  facility: FacilityDetail;
  /** 官方狀態是異常／維修中／暫停使用：自動列出替代設施 */
  autoReason: string | null;
  open: boolean;
  marked: boolean; // 使用者這次瀏覽標記這裡不能用
  loading: boolean;
  error: string | null;
  result: AlternativesResult | null;
  focusOnResult: boolean; // 使用者按了按鈕才移焦點；自動觸發時不搶焦點
  onFocused: () => void; // 移過一次焦點就關掉，之後重新查詢不再搶焦點
  onReport: () => void;
  onUnmark: () => void;
  onSelect: (id: number) => void;
}

export default function AlternativesSection({
  facility,
  autoReason,
  open,
  marked,
  loading,
  error,
  result,
  focusOnResult,
  onFocused,
  onReport,
  onUnmark,
  onSelect,
}: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const reportBtn = useRef<HTMLButtonElement>(null);
  const backToButton = useRef(false);
  useEffect(() => {
    if (open && focusOnResult && !loading && (result || error)) {
      heading.current?.focus();
      onFocused();
    }
  }, [open, focusOnResult, loading, result, error, onFocused]);
  // 取消標記後區塊收起：焦點回到「這個不能用」按鈕，不要掉到頁面最上面
  useEffect(() => {
    if (!open && backToButton.current) {
      backToButton.current = false;
      reportBtn.current?.focus();
    }
  }, [open]);

  const allUnknown = !!result && result.items.length > 0 && result.items.every((a) => a.statusUnknown);

  return (
    <div className="mt-3">
      {!open && (
        <>
          <button ref={reportBtn} type="button" className="btn-quiet" onClick={onReport}>
            這個不能用，幫我找替代設施
          </button>
          <p className="mt-1 text-sm text-ink-soft">例如到了現場發現故障、上鎖或施工。只記在這次瀏覽，不會送出回報。</p>
        </>
      )}

      {open && (
        <section className="card mt-1 p-3" aria-labelledby="alt-h" aria-busy={loading}>
          <h4 id="alt-h" ref={heading} tabIndex={-1} className="font-semibold">
            附近的替代設施
          </h4>
          {autoReason ? (
            <p className="mt-1 text-sm">{autoReason}</p>
          ) : (
            marked && (
              <p className="mt-1 text-sm">
                你標記了「{facility.name}」不能用（只在這次瀏覽有效）。
                <button
                  type="button"
                  className="ml-1 min-h-11 text-link"
                  onClick={() => {
                    backToButton.current = true;
                    onUnmark();
                  }}
                >
                  取消標記
                </button>
              </p>
            )
          )}

          {loading && <p className="mt-2 text-ink-soft">尋找中…</p>}
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-900">
              {error}
            </p>
          )}

          {result && !loading && (
            <>
              {result.items.length === 0 ? (
                <p className="mt-2">
                  原設施 {formatRadius(result.radiusM)}內沒有找到可替代的設施。可以回到清單改看其他類型的設施，或換個地點搜尋。
                </p>
              ) : (
                <>
                  {result.feature && <p className="mt-2 text-sm">只列出也有「{result.feature}」的設施（資料不足的會註明）。</p>}
                  {allUnknown && <p className="mt-2 text-sm">這些設施目前都沒有即時狀態資料（狀態未知），請以現場為準。</p>}
                  <ol className="mt-2 divide-y divide-line" aria-label="替代設施，分數高的在前">
                    {result.items.map((a, i) => (
                      <li key={a.facility.id}>
                        <button
                          type="button"
                          onClick={() => onSelect(a.facility.id)}
                          className="min-h-11 w-full py-2 text-left hover:bg-mist"
                        >
                          <span className="block font-semibold">
                            {i + 1}. {a.facility.name}
                          </span>
                          <span className="block text-sm text-ink-soft">
                            {a.facility.type_label}・{formatDistance(a.fromOriginM).replace("直線", "距原設施")}
                          </span>
                          <span className="sr-only">{alternativeSummary(a, allUnknown)}</span>
                          <span aria-hidden="true" className="mt-1 flex flex-wrap gap-2 text-sm">
                            <span className="rounded border border-slate-700 px-1.5 py-0.5">推薦分數 {a.score}</span>
                            {a.evaluation.fit === "match" && (
                              <span className={`rounded border px-1.5 py-0.5 ${FIT_STYLE.match}`}>符合需求</span>
                            )}
                            {a.evaluation.fit === "unknown" && (
                              <span className={`rounded border px-1.5 py-0.5 ${FIT_STYLE.unknown}`}>需求資料不足</span>
                            )}
                            {a.statusUnknown && !allUnknown && (
                              <span className="rounded border border-slate-500 bg-slate-100 px-1.5 py-0.5 text-slate-800">
                                狀態未知
                              </span>
                            )}
                            <span className={`rounded border px-1.5 py-0.5 ${QUALITY_STYLE[a.quality.level]}`}>
                              資料品質{a.quality.label}
                            </span>
                          </span>
                        </button>
                        <details className="pb-2 text-sm">
                          <summary className="min-h-11 cursor-pointer py-2.5 text-link">
                            為什麼推薦<span className="sr-only">「{a.facility.name}」</span>
                          </summary>
                          <dl className="divide-y divide-line">
                            {(
                              [
                                ["個人需求", a.parts.need],
                                ["設施狀態", a.parts.status],
                                ["距離", a.parts.distance],
                                ["資料品質", a.parts.quality],
                              ] as const
                            ).map(([label, p]) => (
                              <div key={label} className="grid grid-cols-[6rem_1fr] gap-2 py-1">
                                <dt className="text-ink-soft">{label}</dt>
                                <dd>
                                  <strong>
                                    {p.points} / {p.max} 分
                                  </strong>
                                  <span className="block text-ink-soft">{p.note}</span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      </li>
                    ))}
                  </ol>
                </>
              )}
              <p className="mt-2 text-sm text-ink-soft">
                排序權重：個人需求 {WEIGHTS.need}%、設施狀態 {WEIGHTS.status}%、距離 {WEIGHTS.distance}%、資料品質{" "}
                {WEIGHTS.quality}%。 推薦分數只用來排序，不代表設施好壞或一定能用。官方標示異常、維修中、暫停使用
                {result.excluded.mismatch > 0 ? "、確定不符合你需求" : ""}
                {result.excluded.lacking > 0 && result.feature ? `、確定沒有${result.feature}` : ""}
                的設施已排除
                {excludedCount(result) > 0 ? `（${excludedCount(result)} 個）` : ""}。
              </p>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function excludedCount(r: AlternativesResult): number {
  return r.excluded.unusable + r.excluded.mismatch + r.excluded.lacking;
}
