import { useEffect, useRef, useState, type ReactNode } from "react";
import { type Diet, type Meta, type Profile, allergenLabel } from "./api";

/** The square veg / non-veg mark printed on every food pack in India. */
export function FoodMark({ type }: { type: "veg" | "egg" | "nonveg" }) {
  const label = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" }[type];
  return <span className={`mark ${type}`} role="img" aria-label={label} title={label} />;
}

export const Spice = ({ level }: { level: number }) => <span className="muted">{level === 0 ? "no spice" : `spice ${level}/5`}</span>;

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-labelledby="dialog-title">
      <div className="dialog-body">
        <header>
          <h2 id="dialog-title">{title}</h2>
          <button className="quiet" onClick={() => ref.current?.close()}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function CopyRow({ label, value, block }: { label: string; value: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="copy-row">
      <div className="copy-head">
        <span>{label}</span>
        <button className="quiet" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>
      {block ? <pre>{value}</pre> : <code>{value}</code>}
    </div>
  );
}

const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian + egg", nonveg: "Everything" };
export interface ProfileDraft { diet: Diet; allergens: string[]; city: string; area: string; address: string; budget: string }

export const draftFrom = (meta: Meta, p?: Profile): ProfileDraft => {
  const city = p?.city ?? "Bengaluru";
  const area = meta.areas[city]!.find((a) => p?.address.includes(a)) ?? meta.areas[city]![0]!;
  return { diet: p?.diet ?? "veg", allergens: p?.allergens ?? [], city, area, address: p?.address ?? "", budget: p?.budget ? String(p.budget) : "" };
};
export const draftBody = (d: ProfileDraft) => ({
  diet: d.diet, allergens: d.allergens, city: d.city, area: d.area, address: d.address.trim() || undefined, budget: d.budget ? Number(d.budget) : null,
});

export function ProfileFields({ meta, value, onChange }: { meta: Meta; value: ProfileDraft; onChange: (v: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  const allergens = [...new Set([...meta.allergens, ...value.allergens])];
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="chips">
          {(Object.keys(DIET_LABELS) as Diet[]).map((diet) => (
            <label key={diet} className="chip">
              <input type="radio" name="diet" checked={value.diet === diet} onChange={() => set({ diet })} />
              {DIET_LABELS[diet]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="chips">
          {allergens.map((a) => (
            <label key={a} className="chip">
              <input
                type="checkbox" checked={value.allergens.includes(a)}
                onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, a] : value.allergens.filter((x) => x !== a) })}
              />
              {allergenLabel(a)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field-pair">
        <label className="field">
          City
          <select value={value.city} onChange={(e) => set({ city: e.target.value, area: meta.areas[e.target.value]![0]!, address: "" })}>
            {Object.keys(meta.areas).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="field">
          Area
          <select value={value.area} onChange={(e) => set({ area: e.target.value, address: "" })}>
            {meta.areas[value.city]!.map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
      </div>
      <div className="field-pair">
        <label className="field">
          Address
          <input value={value.address} maxLength={200} placeholder={`${value.area}, ${value.city}`} onChange={(e) => set({ address: e.target.value })} />
        </label>
        <label className="field">
          Budget per order (₹)
          <input value={value.budget} inputMode="numeric" placeholder="No limit" onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "").slice(0, 5) })} />
        </label>
      </div>
    </>
  );
}
