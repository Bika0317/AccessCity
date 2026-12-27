import { useEffect, useRef } from "react";
import {
  ACCESSIBILITY_LABELS,
  EXTRA_LABELS,
  FIT_STYLE,
  QUALITY_STYLE,
  STATUS_STYLE,
  formatDateTime,
  formatDistance,
  triState,
} from "@/lib/format";
import { FIT_LABEL, VERDICT_LABEL, type Evaluation } from "@/lib/modes";
import { quality as scoreQuality } from "@/lib/quality";
import type { FacilityDetail } from "@/lib/types";
import OfficialNotices from "./OfficialNotices";
import ReportSection from "./ReportSection";

interface Props {
  facility: FacilityDetail;
  onBack: () => void;
  children?: React.ReactNode; // 例如輪椅路線
  statusActions?: React.ReactNode; // 設施狀態下方：「這個不能用」與替代設施
  evaluation?: Evaluation; // 個人化模式的判定
  modeLabel?: string;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5">
      <dt className="text-ink-soft">{label}</dt>
      <dd className="break-words">{value ?? "未提供"}</dd>
    </div>
  );
}

export default function FacilityDetailPanel({ facility: f, onBack, children, statusActions, evaluation, modeLabel }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [f.id]);

  const extras = Object.entries(f.extra).filter(([, v]) => v !== null && v !== "");
  const access = Object.entries(f.accessibility);
  const q = scoreQuality(f);
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`;

  return (
    <article className="px-4 py-3" aria-labelledby="facility-title">
      <button
        type="button"
        onClick={onBack}
        className="mb-2 min-h-11 rounded border border-slate-400 px-3 py-2 font-semibold text-slate-900 hover:bg-mist"
      >
        ← 回到設施清單
      </button>
      <h2 id="facility-title" ref={heading} tabIndex={-1} className="text-xl font-bold leading-snug">
        {f.name}
      </h2>
      <p className="text-ink-soft">
        {f.type_label}
        {f.distance_m !== null ? `・距搜尋中心${formatDistance(f.distance_m)}` : ""}
      </p>

      {f.is_test_data && (
        <p className="mt-2 rounded border border-orange-700 bg-orange-50 px-3 py-2 text-orange-900">
          這是測試資料，不是真實設施。
        </p>
      )}

      <section className="mt-3" aria-labelledby="status-h">
        <h3 id="status-h" className="font-semibold">設施狀態</h3>
        <p className="mt-1">
          <span className={`rounded border px-2 py-0.5 ${STATUS_STYLE[f.status]}`}>{f.status_label}</span>
        </p>
        {f.status === "unknown" && (
          <p className="mt-1 text-sm text-ink">目前沒有這個設施的即時狀態資料，請以現場為準。</p>
        )}
        {f.status_note && <p className="mt-1 text-sm text-ink-soft">{f.status_note}</p>}
        <p className="text-sm text-ink-soft">最後確認時間：{formatDateTime(f.status_checked_at)}</p>
        {f.official && <OfficialNotices info={f.official} />}
        {statusActions}
      </section>

      <ReportSection facility={f} />

      <section className="mt-3" aria-labelledby="quality-h">
        <h3 id="quality-h" className="font-semibold">
          資料可信度：
          <span className={`ml-1 rounded border px-2 py-0.5 font-normal ${QUALITY_STYLE[q.level]}`}>
            {q.label}（{q.score} 分）
          </span>
        </h3>
        <p className="mt-1 text-sm text-ink">
          這是「資料可不可信」的參考分數，不代表設備一定能用；能不能用請看上面的「設施狀態」。
        </p>
        <details className="mt-1">
          <summary className="min-h-11 cursor-pointer py-2.5 text-link">看評估依據</summary>
          <dl className="divide-y divide-line">
            {q.factors.map((x) => (
              <div key={x.key} className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5">
                <dt className="text-ink-soft">{x.label}</dt>
                <dd className="break-words">
                  <strong>{x.max > 0 ? `${x.points} / ${x.max} 分` : x.points < 0 ? `扣 ${-x.points} 分` : "不扣分"}</strong>
                  <span className="block text-sm text-ink-soft">{x.evidence}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-1 text-sm text-ink-soft">80 分以上為「高」、50 到 79 分為「中」、未滿 50 分為「低」。</p>
        </details>
      </section>

      {evaluation && (
        <section className="card mt-3 p-3" aria-labelledby="fit-h">
          <h3 id="fit-h" className="font-semibold">
            依「{modeLabel}」模式
            {evaluation.fit !== "none" && (
              <>
                ：<span className={`ml-1 rounded border px-2 py-0.5 font-normal ${FIT_STYLE[evaluation.fit]}`}>{FIT_LABEL[evaluation.fit]}</span>
              </>
            )}
          </h3>
          {evaluation.checks.length > 0 ? (
            <dl className="mt-1 divide-y divide-line">
              {evaluation.checks.map((c) => (
                <div key={c.need} className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5">
                  <dt className="text-ink-soft">
                    {c.label}
                    {c.prefer && <span className="block text-sm">（加分項）</span>}
                  </dt>
                  <dd className="break-words">
                    <strong>{VERDICT_LABEL[c.verdict]}</strong>
                    <span className="block text-sm text-ink-soft">{c.evidence}</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-1 text-sm">這類設施沒有這個模式要判斷的項目。</p>
          )}
          {evaluation.checks.some((c) => c.prefer) && (
            <p className="mt-1 text-sm text-ink-soft">「加分項」有的話會特別標出、排在前面；沒有也不算不符合。</p>
          )}
          <p className="mt-1 text-sm text-ink-soft">「資料不足」代表原始資料沒有這項或無法判定，不代表符合或不符合，請以現場為準。</p>
        </section>
      )}

      <a
        href={mapsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="btn-primary mt-3"
      >
        用 Google 地圖導航（另開視窗）
      </a>
      <p className="mt-1 text-sm text-ink-soft">導航路線不保證符合無障礙需求，出發前請留意現場狀況。</p>
      {children}

      <dl className="mt-3 divide-y divide-line">
        <Row label="地址" value={f.address} />
        <Row label="行政區" value={f.district} />
        <Row label="開放時間" value={f.opening_hours} />
        <Row label="管理單位" value={f.managing_unit} />
        <Row
          label="電話"
          value={f.phone ? <a className="text-link" href={`tel:${f.phone.replace(/[^\d+]/g, "")}`}>{f.phone}</a> : null}
        />
        {extras.map(([k, v]) => (
          <Row key={k} label={EXTRA_LABELS[k] ?? k} value={String(v)} />
        ))}
      </dl>

      {access.length > 0 && (
        <section className="mt-3" aria-labelledby="access-h">
          <h3 id="access-h" className="font-semibold">無障礙資訊</h3>
          <p className="text-sm text-ink-soft">「資料未提供」代表原始資料沒有這項，不代表沒有。</p>
          <dl className="mt-1 divide-y divide-line">
            {access.map(([k, v]) => (
              <Row key={k} label={ACCESSIBILITY_LABELS[k] ?? k} value={triState(v)} />
            ))}
          </dl>
        </section>
      )}

      <section className="mt-3 rounded bg-mist px-3 py-2" aria-labelledby="source-h">
        <h3 id="source-h" className="font-semibold">資料來源</h3>
        <p>
          <a className="text-link" href={f.source.dataset_url} target="_blank" rel="noopener noreferrer">
            {f.source.name}（另開視窗）
          </a>
        </p>
        <p className="text-sm text-ink-soft">提供單位：{f.source.publisher}</p>
        <p className="text-sm text-ink-soft">授權：{f.source.license}</p>
        <p className="text-sm text-ink-soft">本站最後同步：{formatDateTime(f.source.last_success_at)}</p>
      </section>
    </article>
  );
}
