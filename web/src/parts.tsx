import { useEffect, useRef, useState, type ReactNode } from "react";
import { type Diet, type Meta, type Profile, allergenLabel, rupees } from "./api";

/** The square veg / non-veg mark printed on every food pack in India. */
export function FoodMark({ type, short }: { type: "veg" | "egg" | "nonveg"; short?: boolean }) {
  const label = { veg: "Veg", egg: "Contains egg", nonveg: "Non-veg" }[type];
  const color = { veg: "#0b7a30", egg: "#8a5a00", nonveg: "#8f2a10" }[type];
  return (
    <span className="mark" title={label}>
      <svg viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="2" fill="#fff" /><rect x="2" y="2" width="14" height="14" fill="none" stroke={color} strokeWidth="2" /><circle cx="9" cy="9" r="3.6" fill={color} /></svg>
      <span className={short ? "sr" : undefined}>{label}</span>
    </span>
  );
}

export const spiceLabel = (level: number) => (level === 0 ? "not spicy" : `spice ${level} of 5`);
export const Spice = ({ level }: { level: number }) => (
  <div className="spice">
    <svg viewBox="0 0 110 25" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => <path key={i} transform={`translate(${i * 22 + 2} 3)`} d="M13,4C16,12 9,20 1,19C7,17 8,10 7,5C8,2 12,2 13,4ZM10,3C10,1 12,-1 14,-1" fill={i < level ? "#f7b718" : "none"} stroke={i < level ? "#f7b718" : "#cfe2d0"} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />)}
    </svg>
    {level === 0 ? "Not spicy" : `Spice ${level} of 5`}
  </div>
);

const ICONS = {
  group: "M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.500 20c0-4 3-6.500 6.500-6.500s6.500 2.500 6.500 6.500M15.500 4.800a3.500 3.500 0 0 1 0 6.400M18 14.200c2.200.9 3.500 3 3.500 5.800",
  plug: "M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4.500 3.500-7 8-7s8 2.500 8 7",
  track: "M2.500 6.500h11v10h-11zM13.500 10h4l4 3.500v3h-8M7 19.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  mic: "M12 2.500a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0v-6a3 3 0 0 1 3-3ZM5 11.500a7 7 0 0 0 14 0M12 18.500V22",
  send: "M12 20V4M5 11l7-7 7 7",
  sound: "M4 9.500v5h3.500L12 18.500v-13L7.500 9.500ZM15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11",
};
export const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;
export const Tick = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.500 8.500l3.500 3.500 7.500-8" /></svg>;

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-labelledby="dialog-title">
      <div className="dlg">
        <div className="dhead"><h2 id="dialog-title">{title}</h2><button type="button" onClick={() => ref.current?.close()}>Close</button></div>
        {children}
      </div>
    </dialog>
  );
}

export function CopyRow({ label, value, block }: { label: string; value: string; block?: boolean }) {
  const [state, setState] = useState("Copy");
  const copy = async () => {
    setState(await navigator.clipboard.writeText(value).then(() => "Copied", () => "Select and copy"));
    setTimeout(() => setState("Copy"), 1800);
  };
  return (
    <div className="copy">
      <div><span className="lab">{label}</span><button type="button" className="plain" onClick={copy}>{state}</button></div>
      {block ? <pre tabIndex={0}>{value}</pre> : <code>{value}</code>}
    </div>
  );
}

export const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian + egg", nonveg: "Everything" };
export interface ProfileDraft { diet: Diet; allergens: string[]; city: string; area: string; address: string; budget: string }

export const draftFrom = (meta: Meta, p?: Profile): ProfileDraft => {
  const city = p?.city ?? "Bengaluru";
  const area = meta.areas[city]!.find((a) => p?.address.includes(a)) ?? meta.areas[city]![0]!;
  return { diet: p?.diet ?? "veg", allergens: p?.allergens ?? [], city, area, address: p?.address ?? "", budget: p ? String(p.budget ?? "") : "500" };
};
export const draftBody = (d: ProfileDraft) => ({
  diet: d.diet, allergens: d.allergens, city: d.city, area: d.area, address: d.address.trim() || undefined, budget: d.budget ? Number(d.budget) : null,
});

/** What the rim of the plate says. */
export const rulesText = (diet: Diet, allergens: string[]) => {
  const names = allergens.map(allergenLabel);
  const no = names.length > 3 ? `no ${names.slice(0, 2).join(", ")} + ${names.length - 2} more` : names.length ? `no ${names.join(", ")}` : "";
  return [DIET_LABELS[diet], no].filter(Boolean).join("  ·  ");
};
export const limitText = (budget: number | string | null) => (budget ? `up to ${rupees(Number(budget))}` : "any budget");

export function AllergyPicks({ all, value, onChange }: { all: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="picks">
      {all.map((a) => (
        <label key={a} className="pick"><input type="checkbox" checked={value.includes(a)} onChange={(e) => onChange(e.target.checked ? [...value, a] : value.filter((x) => x !== a))} /><Tick />{allergenLabel(a).replace(/^./, (c) => c.toUpperCase())}</label>
      ))}
    </div>
  );
}

export function ProfileFields({ meta, value, onChange, withAddress }: { meta: Meta; value: ProfileDraft; onChange: (v: ProfileDraft) => void; withAddress?: boolean }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="picks">
          {(Object.keys(DIET_LABELS) as Diet[]).map((diet) => (
            <label key={diet} className="pick"><input type="radio" name="diet" checked={value.diet === diet} onChange={() => set({ diet })} /><Tick />{DIET_LABELS[diet]}</label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Anything to avoid?</legend>
        <AllergyPicks all={[...new Set([...meta.allergens, ...value.allergens])]} value={value.allergens} onChange={(allergens) => set({ allergens })} />
      </fieldset>
      <div className="sels">
        <label><span className="lab">City</span>
          <select value={value.city} onChange={(e) => set({ city: e.target.value, area: meta.areas[e.target.value]![0]!, address: "" })}>{Object.keys(meta.areas).map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label><span className="lab">Area</span>
          <select value={value.area} onChange={(e) => set({ area: e.target.value, address: "" })}>{meta.areas[value.city]!.map((a) => <option key={a}>{a}</option>)}</select>
        </label>
        <label><span className="lab">Budget per order</span>
          <span className="money"><input className="field" value={value.budget} inputMode="numeric" placeholder="No limit" onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "").slice(0, 5) })} /></span>
        </label>
      </div>
      {withAddress && (
        <label className="line"><span className="lab">Address</span><input className="field" value={value.address} maxLength={200} placeholder={`${value.area}, ${value.city}`} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} /></label>
      )}
    </>
  );
}
