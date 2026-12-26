import { MODES, MODE_ORDER, NEEDS, NEED_ORDER, type ModeKey, type NeedKey } from "@/lib/modes";

interface Props {
  mode: ModeKey;
  customNeeds: NeedKey[];
  onChange: (mode: ModeKey, customNeeds: NeedKey[]) => void;
  compact?: boolean; // 結果頁的篩選區用窄版
}

// 原生 radio／checkbox：方向鍵切換、螢幕報讀會念出「第幾個，共幾個」；整列都是點擊範圍（至少 44px 高）
export default function ModePicker({ mode, customNeeds, onChange, compact = false }: Props) {
  const sfx = compact ? "-p" : "";
  const toggleNeed = (n: NeedKey) =>
    onChange("custom", customNeeds.includes(n) ? customNeeds.filter((x) => x !== n) : [...customNeeds, n]);

  return (
    <div>
      <fieldset>
        <legend className={compact ? "sr-only" : "text-left font-semibold md:text-center md:text-sm md:tracking-[0.15em] md:text-ink-soft"}>
          選擇你的需求模式
        </legend>
        <div className={compact ? "space-y-1" : "mt-3 grid grid-cols-2 gap-2 text-left md:grid-cols-3"}>
          {MODE_ORDER.map((k) => {
            const m = MODES[k];
            const checked = mode === k;
            return (
              <label
                key={k}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 ${
                  checked ? "border-ink bg-white shadow-[inset_0_0_0_1px_#1c2430]" : "border-line bg-white hover:border-ink-soft"
                }`}
              >
                <input
                  type="radio"
                  name={compact ? "mode-panel" : "mode-home"}
                  value={k}
                  checked={checked}
                  onChange={() => onChange(k, customNeeds)}
                  className="mt-1 h-5 w-5 shrink-0"
                  aria-labelledby={`mode-name-${k}${sfx}`}
                  aria-describedby={`mode-desc-${k}${sfx}`}
                />
                <span className="min-w-0">
                  <span id={`mode-name-${k}${sfx}`} className="block font-semibold">
                    {m.label}
                  </span>
                  {/* 手機與結果頁只展開選中那一項的說明，其餘收起來省空間；報讀軟體仍念得到 */}
                  <span
                    id={`mode-desc-${k}${sfx}`}
                    className={`text-sm text-ink-soft ${checked ? "block" : compact ? "sr-only" : "sr-only md:not-sr-only md:block"}`}
                  >
                    {m.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {mode === "custom" && (
        <fieldset className={`mt-3 rounded-xl border border-line bg-white px-3 py-2 text-left ${compact ? "" : "md:mx-auto md:max-w-xl"}`}>
          <legend className="px-1 font-semibold">我需要（可複選）</legend>
          {NEED_ORDER.map((n) => (
            <label key={n} className="flex min-h-11 cursor-pointer items-start gap-3 py-1">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0"
                checked={customNeeds.includes(n)}
                onChange={() => toggleNeed(n)}
              />
              <span>
                <span className="block">{NEEDS[n].label}</span>
                <span className="block text-sm text-ink-soft">{NEEDS[n].hint}</span>
              </span>
            </label>
          ))}
          {customNeeds.length === 0 && <p className="text-sm text-ink-soft">還沒勾選，暫時和「一般市民」一樣顯示所有設施。</p>}
        </fieldset>
      )}
    </div>
  );
}
