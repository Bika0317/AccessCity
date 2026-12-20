import { useEffect, useRef } from "react";
import {
  ACCESSIBILITY_LABELS,
  EXTRA_LABELS,
  STATUS_STYLE,
  formatDateTime,
  formatDistance,
  triState,
} from "@/lib/format";
import type { FacilityDetail } from "@/lib/types";

interface Props {
  facility: FacilityDetail;
  onBack: () => void;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5">
      <dt className="text-slate-700">{label}</dt>
      <dd className="break-words">{value ?? "未提供"}</dd>
    </div>
  );
}

export default function FacilityDetailPanel({ facility: f, onBack }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [f.id]);

  const extras = Object.entries(f.extra).filter(([, v]) => v !== null && v !== "");
  const access = Object.entries(f.accessibility);
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`;

  return (
    <article className="px-4 py-3" aria-labelledby="facility-title">
      <button
        type="button"
        onClick={onBack}
        className="mb-2 min-h-11 rounded border border-slate-400 px-3 py-2 font-semibold text-slate-900 hover:bg-slate-50"
      >
        ← 回到設施清單
      </button>
      <h2 id="facility-title" ref={heading} tabIndex={-1} className="text-xl font-bold leading-snug">
        {f.name}
      </h2>
      <p className="text-slate-700">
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
          <p className="mt-1 text-sm text-slate-800">目前沒有這個設施的即時狀態資料，請以現場為準。</p>
        )}
        {f.status_note && <p className="mt-1 text-sm text-slate-700">{f.status_note}</p>}
        <p className="text-sm text-slate-700">最後確認時間：{formatDateTime(f.status_checked_at)}</p>
      </section>

      <a
        href={mapsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex min-h-11 items-center rounded bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800"
      >
        用 Google 地圖導航（另開視窗）
      </a>
      <p className="mt-1 text-sm text-slate-700">導航路線不保證符合無障礙需求，出發前請留意現場狀況。</p>

      <dl className="mt-3 divide-y divide-slate-100">
        <Row label="地址" value={f.address} />
        <Row label="行政區" value={f.district} />
        <Row label="開放時間" value={f.opening_hours} />
        <Row label="管理單位" value={f.managing_unit} />
        <Row
          label="電話"
          value={f.phone ? <a className="text-blue-800 underline" href={`tel:${f.phone.replace(/[^\d+]/g, "")}`}>{f.phone}</a> : null}
        />
        {extras.map(([k, v]) => (
          <Row key={k} label={EXTRA_LABELS[k] ?? k} value={String(v)} />
        ))}
      </dl>

      {access.length > 0 && (
        <section className="mt-3" aria-labelledby="access-h">
          <h3 id="access-h" className="font-semibold">無障礙資訊</h3>
          <p className="text-sm text-slate-700">「資料未提供」代表原始資料沒有這項，不代表沒有。</p>
          <dl className="mt-1 divide-y divide-slate-100">
            {access.map(([k, v]) => (
              <Row key={k} label={ACCESSIBILITY_LABELS[k] ?? k} value={triState(v)} />
            ))}
          </dl>
        </section>
      )}

      <section className="mt-3 rounded bg-slate-50 px-3 py-2" aria-labelledby="source-h">
        <h3 id="source-h" className="font-semibold">資料來源</h3>
        <p>
          <a className="text-blue-800 underline" href={f.source.dataset_url} target="_blank" rel="noopener noreferrer">
            {f.source.name}（另開視窗）
          </a>
        </p>
        <p className="text-sm text-slate-700">提供單位：{f.source.publisher}</p>
        <p className="text-sm text-slate-700">授權：{f.source.license}</p>
        <p className="text-sm text-slate-700">本站最後同步：{formatDateTime(f.source.last_success_at)}</p>
      </section>
    </article>
  );
}
