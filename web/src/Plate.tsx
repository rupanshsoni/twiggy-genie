import { type CSSProperties, type ReactNode, memo } from "react";
import { ART_DEFS, CHUTNEY, SAMBAR, dishArt } from "./art";

export interface Serving { id: string; name: string; quantity: number }
export type Phase = "welcome" | "plate" | "tracking" | "group";

/** Drawing constants from art.ts. No text from users or restaurants is ever passed here. */
const Art = memo(({ svg }: { svg: string }) => <g dangerouslySetInnerHTML={{ __html: svg }} />);

/** One dish as a small picture, for lists. */
export const DishPicture = memo(({ name }: { name: string }) => {
  const dish = dishArt(name);
  return <svg className="art" viewBox={dish.long ? "-170 -142 340 284" : "-132 -110 264 220"} aria-hidden="true"><Art svg={dish.art} /></svg>;
});

const PlusIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v14M3 10h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>;

const ROUND: Record<number, Array<[x: number, y: number, size: number]>> = {
  1: [[320, 418, 1]], 2: [[226, 408, 0.82], [414, 408, 0.82]], 3: [[222, 372, 0.66], [418, 372, 0.66], [320, 474, 0.66]], 4: [[240, 360, 0.55], [400, 360, 0.55], [240, 480, 0.55], [400, 480, 0.55]],
};
/** Where the second, third, … dish of an order goes: three bowls along the top, then two small ones at the sides. */
const WELLS: Array<[x: number, y: number, size: number]> = [[320, 158, 0.61], [183, 215, 0.61], [457, 215, 0.61], [136, 325, 0.37], [504, 325, 0.37]];
const WELL_NAMES = ["top", "left", "right"];

function Food({ servings }: { servings: Serving[] }) {
  const [main, ...others] = servings;
  if (!main) return null;
  const place = (key: string, x: number, y: number, size: number, svg: string, turn = 0) => (
    <g key={key} transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`}><g className="land"><Art svg={svg} /></g></g>
  );
  const badge = (key: string, x: number, y: number, text: string) => (
    <g key={key} transform={`translate(${x} ${y})`}><rect x={-10 - text.length * 6} y="-16" width={20 + text.length * 12} height="32" rx="16" fill="#98104a" stroke="#fff" strokeWidth="3" /><text className="count" y="7">{text}</text></g>
  );
  const dish = dishArt(main.name);
  const shown = Math.min(main.quantity, 4);
  const out: ReactNode[] = [];
  if (dish.south && others.length < 4) out.push(place("sambar", 136, 325, 0.37, SAMBAR), place("chutney", 504, 325, 0.37, CHUTNEY));
  for (let i = 0; i < shown; i++) {
    if (dish.long) out.push(place(`${main.id}-${i}`, 320, 420 + (i - (shown - 1) / 2) * Math.min(74, 150 / shown), 1, dish.art, i % 2 ? 3 : -5));
    else out.push(place(`${main.id}-${i}`, ...ROUND[shown]![i]!, dish.art));
  }
  if (main.quantity > 4) out.push(badge("main-count", 320, 545, `×${main.quantity}`));
  others.slice(0, WELLS.length).forEach((s, i) => {
    const [x, y, size] = WELLS[i]!, art = dishArt(s.name);
    out.push(place(s.id, x, y, art.long ? size * 0.66 : size, art.art, art.long ? -24 : 0));
    if (s.quantity > 1) out.push(badge(`${s.id}-count`, x + size * 74, y + size * 74, `×${s.quantity}`));
  });
  if (others.length > WELLS.length) out.push(badge("more", 320, 262, `+${others.length - WELLS.length} more`));
  return <>{out}</>;
}

/** The steel plate is the cart: what is ordered lies on it, and the rules Genie must keep are engraved on its rim. */
export function Thali({ servings, rules, limit, onWell, onMain }: { servings: Serving[]; rules: string; limit: string; onWell?: () => void; onMain?: () => void }) {
  const used = servings.length - 1;
  return (
    <div className="thali">
      <div className="rim" /><div className="wall" /><div className="floor" />
      <svg className="engrave" viewBox="0 0 640 640" aria-hidden="true">
        <defs><path id="arcTop" d="M85.3,455.5A271,271 0 1 1 554.7,455.5" /><path id="arcBottom" d="M103,508A287,287 0 0 0 537,508" /></defs>
        {[["glint", "translate(1.2 1.6)"], ["cut", undefined]].map(([name, shift]) => (
          <g key={name} className={name} transform={shift}>
            <text><textPath href="#arcTop" startOffset="50%">{rules}</textPath></text>
            <text><textPath href="#arcBottom" startOffset="50%">{limit}</textPath></text>
          </g>
        ))}
      </svg>
      <svg className="food" viewBox="0 0 640 640" aria-hidden="true"><Food servings={servings} /></svg>
      {onWell && servings.length > 0 && WELLS.slice(0, 3).map(([x, y], i) => i >= used && (
        <button key={i} type="button" className="spot" style={{ left: `${x / 6.4}%`, top: `${y / 6.4}%` }} onClick={onWell} aria-label={`Add another dish, ${WELL_NAMES[i]} bowl`}><PlusIcon /><span>Add</span></button>
      ))}
      {onMain && !servings.length && (
        <>
          {WELLS.slice(0, 3).map(([x, y], i) => <div key={i} className="spot dent" style={{ left: `${x / 6.4}%`, top: `${y / 6.4}%` }} />)}
          <button type="button" className="spot main" style={{ left: "50%", top: "64.5%" }} onClick={onMain}><PlusIcon /><span>What would you like?</span></button>
        </>
      )}
      <div className="lid" />
    </div>
  );
}

const TOP = "M-20,350V16C90,4 170,20 262,12L250,44L278,11C420,3 520,18 640,9C760,3 850,17 968,10L952,52L986,9C1100,3 1190,20 1290,10C1360,4 1420,14 1460,10V350Z";
const BOTTOM = "M-20,350V688C80,697 190,682 330,691L318,655L348,690C470,698 610,684 730,692C830,697 930,684 1070,690L1056,650L1088,689C1200,697 1330,684 1460,690V350Z";
const veins = (offset: number) => Array.from({ length: 71 }, (_, i) => {
  const x = -120 + i * 23 + offset, w = ((x - offset) * 7) % 11;
  return `M${x},350C${x + 14},240 ${x + 40 + w},110 ${x + 86 + w},0M${x},350C${x + 14},460 ${x + 40 + w},590 ${x + 86 + w},700`;
}).join("");
const VEINS = [veins(0), veins(3)];

/** The banana leaf everything is served on. */
const Leaf = memo(() => (
  <svg className="leaf" viewBox="0 0 1440 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <g dangerouslySetInnerHTML={{ __html: ART_DEFS }} />
      <linearGradient id="gTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1f5a2a" /><stop offset="1" stopColor="#28692f" /></linearGradient>
      <linearGradient id="gBottom" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#205b2a" /><stop offset="1" stopColor="#1b5026" /></linearGradient>
      <clipPath id="cLeaf"><path d={TOP} /><path d={BOTTOM} /></clipPath>
    </defs>
    <path d={TOP} fill="url(#gTop)" /><path d={BOTTOM} fill="url(#gBottom)" />
    <g clipPath="url(#cLeaf)" fill="none"><path d={VEINS[0]} stroke="#154420" strokeWidth="2" opacity=".42" /><path d={VEINS[1]} stroke="#4c9152" strokeWidth="1.2" opacity=".28" /></g>
    <path d="M-20,343C400,340 1000,341 1460,344V356C1000,359 400,360 -20,357Z" fill="#2c6d38" /><path d="M-20,358C400,361 1000,360 1460,357" stroke="#123d1b" strokeWidth="3" fill="none" opacity=".6" />
  </svg>
));

/** The page every screen shares: yellow table, green leaf, plate. `stage` moves the plate along the leaf while an order travels. */
export function Table({ phase, stage = 0, header, footer, plate, route, children }: {
  phase: Phase; stage?: number; header: ReactNode; footer: ReactNode; plate: ReactNode; route?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="app" data-phase={phase} data-s={stage} style={{ "--s": stage } as CSSProperties}>
      <header className="top"><h1 className="brand"><img src="/favicon.svg" alt="" width="32" height="32" />Twiggy Genie</h1>{header}</header>
      <main className="stage"><Leaf />{children}<div className="table">{route}{plate}</div></main>
      <footer className="foot">{footer}</footer>
    </div>
  );
}
