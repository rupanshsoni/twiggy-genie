/**
 * Every dish on the menu, drawn as SVG. One light, from the top left. A drawing is centred on 0,0 and about 200 units
 * across; "long" ones (dosa, roll, fish) are 300 wide and 90 high. The strings are constants: nothing a user or a
 * restaurant typed ever goes into them.
 */
type Point = [x: number, y: number];

/** Gradients and clips shared by all drawings. Mounted once per page. */
export const ART_DEFS = `
<linearGradient id="gSteel" x1="0" y1="0" x2="1" y2="1"><stop offset=".05" stop-color="#fff"/><stop offset=".45" stop-color="#cdd5d8"/><stop offset=".95" stop-color="#7c898f"/></linearGradient>
<linearGradient id="gWell" x1="0" y1="0" x2="1" y2="1"><stop offset=".05" stop-color="#59666c"/><stop offset=".5" stop-color="#a7b2b6"/><stop offset=".95" stop-color="#fbfcfc"/></linearGradient>
<linearGradient id="gIron" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7b7f7d"/><stop offset=".4" stop-color="#3a3f3d"/><stop offset="1" stop-color="#171b19"/></linearGradient>
<linearGradient id="gDosa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e79a35"/><stop offset=".25" stop-color="#f8c468"/><stop offset=".6" stop-color="#dc8a2a"/><stop offset="1" stop-color="#9a4f12"/></linearGradient>
<linearGradient id="gWrap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3bd83"/><stop offset=".28" stop-color="#fae6bf"/><stop offset="1" stop-color="#a9753a"/></linearGradient>
<linearGradient id="gFoil" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfd6d9"/><stop offset=".3" stop-color="#fff"/><stop offset=".65" stop-color="#aab4b9"/><stop offset="1" stop-color="#6f7c82"/></linearGradient>
<linearGradient id="gFish" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9782a"/><stop offset=".3" stop-color="#f0a048"/><stop offset="1" stop-color="#8d3a0c"/></linearGradient>
<radialGradient id="gLight" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#1a0800" stop-opacity=".42"/></radialGradient>
<filter id="soft" x="-40%" y="-60%" width="190%" height="230%"><feGaussianBlur stdDeviation="7"/></filter>
<clipPath id="cDosa"><path d="M-150,-4C-150,-32 -122,-37 -92,-37L108,-41C138,-41 153,-22 153,0C153,24 138,41 108,39L-96,36C-130,35 -150,22 -150,-4Z"/></clipPath>
<clipPath id="cBowl"><circle r="78"/></clipPath>
<clipPath id="cPlate"><circle r="92"/></clipPath>`;

const at = (x: number, y: number, turn: number, art: string, size = 1) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})">${art}</g>`;
const each = (points: Array<[number, number, number?]>, draw: (x: number, y: number, turn: number, i: number) => string) => points.map(([x, y, turn = 0], i) => draw(x, y, turn, i)).join("");
const dots = (points: Point[], r: number, fill: string) => points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join("");
const shadow = (r = 99) => `<circle cx="${r * 0.13}" cy="${r * 0.2}" r="${r}" fill="#1d2b30" opacity=".5" filter="url(#soft)"/>`;
/** Evenly spread points in a circle that look random but never change between renders. */
const spread = (n: number, radius: number, seed = 1): Array<[number, number, number]> =>
  Array.from({ length: n }, (_, i) => {
    const r = radius * Math.sqrt((i + 0.5) / n), a = i * 2.39996 + seed, j = Math.sin(i * 12.9898 * seed) * 5;
    return [Math.round(r * Math.cos(a) + j), Math.round(r * Math.sin(a) - j), Math.round((i * 67 * seed) % 180)];
  });

/* ---------- ingredients ---------- */
const herb = (x: number, y: number, turn: number, size = 1) =>
  at(x, y, turn, `<path d="M0,0C4,-9 14,-9 18,0C14,7 4,7 0,0Z" fill="#3f8a2f"/><path d="M1,0H16" stroke="#8fc46a" stroke-width="1.2"/>`, size);
const herbs = `${herb(-10, -8, -30, 1.5)}${herb(0, -3, 38, 1.4)}${herb(16, 10, 5, 1.1)}`;
const ball = (color: string, r: number) => `<circle cx="${r * 0.15}" cy="${r * 0.2}" r="${r * 1.04}" fill="#2a0f03" opacity=".45"/><circle r="${r}" fill="${color}"/><circle r="${r}" fill="url(#gLight)"/>`;
const cube = `<rect x="-13" y="-10" width="32" height="30" rx="5" fill="#5e1704" opacity=".5"/><rect x="-16" y="-15" width="32" height="30" rx="5" fill="#fbeecb"/><path d="M-16,8V10Q-16,15 -11,15H11Q16,15 16,10V8Z" fill="#dcae62"/><path d="M-9,-8L3,-8M-3,2L9,1" stroke="#c07a2c" stroke-width="3.5" stroke-linecap="round" opacity=".75"/>`;
const meat = (color: string) => `<path d="M-20,2C-24,-14 -6,-22 8,-18C24,-14 28,2 18,13C6,22 -16,20 -20,2Z" transform="translate(3 5)" fill="#2a0a02" opacity=".5"/><path d="M-20,2C-24,-14 -6,-22 8,-18C24,-14 28,2 18,13C6,22 -16,20 -20,2Z" fill="${color}"/><path d="M-12,-5C-6,-13 6,-13 14,-8" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".35"/><path d="M-8,8C0,12 8,10 13,5" stroke="#2a0a02" stroke-width="3" stroke-linecap="round" fill="none" opacity=".35"/>`;
const drumstick = (color: string) => `<path d="M14,-5L44,-9C52,-14 56,-4 50,0C56,5 50,13 43,8L14,7Z" fill="#f4e7cf"/>${at(-6, 0, 0, meat(color), 1.35)}`;
const pepper = (color: string) => `<path d="M-16,-6Q0,-15 16,-6L13,7Q0,-1 -13,7Z" fill="${color}"/><path d="M-11,-5Q0,-11 11,-5" stroke="#fff" stroke-width="2" fill="none" opacity=".4"/>`;
const peppers = `${at(-4, -56, 10, pepper("#4f9a34"))}${at(56, 14, 70, pepper("#4f9a34"))}${at(-54, 34, -40, pepper("#d3281a"))}${at(8, 60, 190, pepper("#4f9a34"))}${at(4, 4, 130, pepper("#d3281a"))}`;
const chilli = `<path d="M-24,4C-12,-12 10,-10 24,2C8,-2 -8,2 -24,4Z" fill="#c4170f"/><path d="M-24,4l-7,1" stroke="#3f7a26" stroke-width="4" stroke-linecap="round"/><path d="M-14,-2C-6,-7 4,-7 12,-3" stroke="#ff8a70" stroke-width="2" fill="none"/>`;
const onion = `<g fill="none" stroke="#d98bb0"><circle r="17" stroke-width="4"/><circle r="10" stroke-width="2.5" stroke="#f3cfe0"/></g>`;
const lemon = `<path d="M-20,-4A20,20 0 0 0 20,-4Z" fill="#e2c21c"/><path d="M-16,-3A16,16 0 0 0 16,-3Z" fill="#fbf3a4"/><path d="M0,-3V12M-2,-3L-10,8M2,-3L10,8" stroke="#e2c21c" stroke-width="1.6"/>`;
const egg = `<ellipse cx="3" cy="4" rx="22" ry="18" fill="#3a1a05" opacity=".35"/><ellipse rx="22" ry="18" fill="#fffdf6"/><circle cx="-1" r="10.5" fill="#f5a81c"/><circle cx="-4" cy="-3" r="3.5" fill="#ffd97a"/>`;
const peanut = `<path d="M-11,0C-11,-8 -3,-8 0,-5C3,-8 11,-8 11,0C11,8 3,8 0,5C-3,8 -11,8 -11,0Z" fill="#dba45a"/><path d="M-7,-3C-5,-5 -3,-4 -2,-2" stroke="#fbe2b0" stroke-width="2" fill="none"/>`;
const cashew = `<path d="M-11,4C-10,-10 10,-10 11,4C5,-2 -4,-2 -11,4Z" fill="#f7e5bd" stroke="#c99a52" stroke-width="1.5"/>`;
const tomato = `<circle r="15" fill="#d5331b"/><circle r="11.5" fill="#ee6a4a"/><path d="M0,-10V10M-9,-5L9,5M-9,5L9,-5" stroke="#f8b59f" stroke-width="2.2"/>`;
const cucumber = `<circle r="15" fill="#3c8135"/><circle r="12.5" fill="#d8eeb4"/>${dots([[0, -5], [4, 3], [-5, 2]], 1.8, "#8fb86a")}`;
const leafy = (color: string) => `<path d="M-26,6C-30,-10 -14,-22 -4,-16C6,-26 26,-14 24,0C30,12 12,22 2,16C-8,24 -24,18 -26,6Z" fill="${color}"/><path d="M-18,4C-4,0 8,-4 18,-4M-4,1L-8,-10M4,-1L10,8" stroke="#d9efb2" stroke-width="2" fill="none" opacity=".7"/>`;
const cream = `<path d="M-46,-6C-38,-42 30,-46 42,-10C48,18 6,34 -14,18C-26,6 -6,-12 8,-2" fill="none" stroke="#fff3df" stroke-width="7" stroke-linecap="round" opacity=".92"/>`;
const prawn = `<path d="M-34,8C-38,-34 24,-42 33,-6C37,17 16,30 -2,22" stroke="#5a1604" stroke-width="22" stroke-linecap="round" fill="none" opacity=".4" transform="translate(4 6)"/><path d="M-34,8C-38,-34 24,-42 33,-6C37,17 16,30 -2,22" stroke="#ff9a70" stroke-width="20" stroke-linecap="round" fill="none"/><path d="M-41,-6l17,3M-29,-25l11,13M-5,-34l3,16M20,-27l-8,14M41,-4l-17,2M29,22l-10,-12" stroke="#d9491f" stroke-width="3.5"/><path d="M-3,22l-17,-9M-3,22l-17,9" stroke="#e8562a" stroke-width="7" stroke-linecap="round"/>`;
const crab = `<ellipse cx="4" cy="8" rx="42" ry="30" fill="#3a0e02" opacity=".45"/><g stroke="#c43c12" stroke-width="7" stroke-linecap="round" fill="none"><path d="M-32,6L-56,2L-64,16M-30,16L-50,24L-54,38M32,6L56,2L64,16M30,16L50,24L54,38"/><path d="M-28,-12L-46,-30M28,-12L46,-30" stroke-width="9"/></g><path d="M-46,-26C-68,-30 -66,-56 -46,-58L-50,-44L-36,-52C-28,-40 -34,-28 -46,-26ZM46,-26C68,-30 66,-56 46,-58L50,-44L36,-52C28,-40 34,-28 46,-26Z" fill="#e4511d"/><path d="M-40,0C-38,-26 38,-26 40,0C38,26 -38,26 -40,0Z" fill="#e4511d"/><path d="M-26,-9C-14,-17 12,-17 24,-10" stroke="#ffb08c" stroke-width="5" stroke-linecap="round" fill="none"/>${dots([[-12, -22], [12, -22]], 3.5, "#1c0a04")}`;
const fryBits = (color: string, n: number, r: number, seed: number) => each(spread(n, r, seed), (x, y, turn) => at(x, y, turn, `<path d="M-6,0H6" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`));

/* ---------- vessels ---------- */
/** A steel bowl. The contents are drawn in a circle of radius 78. */
const katori = (fill: string, inside: string) => `${shadow()}<circle r="100" fill="url(#gSteel)"/><circle r="99" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/><circle r="91" fill="url(#gWell)"/>
<g clip-path="url(#cBowl)"><circle r="78" fill="${fill}"/><circle r="78" fill="url(#gLight)"/>${inside}
<path d="M-78,0A78,78 0 0 1 0,-78A92,92 0 0 0 -78,0Z M-80,10A80,80 0 0 1 10,-80L-10,-90L-90,-10Z" fill="#1c0d05" opacity=".28"/><path d="M22,68A74,74 0 0 0 68,24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".5"/></g>`;
/** A black iron kadai with brass handles, for gravies. */
const kadai = (fill: string, inside: string) => `${shadow()}<g fill="none" stroke-linecap="round"><path d="M-92,-24C-124,-22 -124,22 -92,24M92,-24C124,-22 124,22 92,24" stroke="#5f3f08" stroke-width="13"/><path d="M-92,-24C-124,-22 -124,22 -92,24M92,-24C124,-22 124,22 92,24" stroke="#d9a43a" stroke-width="8"/></g>
<circle r="100" fill="url(#gIron)"/><circle r="98" fill="none" stroke="#a7aba8" stroke-width="2" opacity=".7"/><circle r="88" fill="#151917"/>
<g clip-path="url(#cBowl)"><circle r="78" fill="${fill}"/><circle r="78" fill="url(#gLight)"/><path d="M-60,10C-50,-50 40,-64 60,-14C40,-30 -20,-20 -60,10Z" fill="#fff" opacity=".16"/>${inside}</g><path d="M26,72A76,76 0 0 0 70,28" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".45"/>`;
/** A pressed leaf plate, for snacks and salads. */
const leafPlate = (inside: string) => `${shadow()}<circle r="100" fill="#7d9a45"/><circle r="100" fill="url(#gLight)"/><g stroke="#56702a" stroke-width="3" opacity=".7">${Array.from({ length: 24 }, (_, i) => `<path transform="rotate(${i * 15})" d="M0,-84V-99"/>`).join("")}</g><circle r="82" fill="#93b057"/><path d="M-80,-8C-30,-2 30,2 80,-4M-40,-5L-60,-46M0,-1L-14,-70M36,-1L36,-66M-30,-3L-46,56M10,0L4,72M44,-2L58,50" stroke="#728d3c" stroke-width="2.5" fill="none"/>${inside}`;

/* ---------- families of dishes ---------- */
const FIVE: Array<[number, number, number]> = [[-34, -28, 14], [34, -30, -22], [-22, 30, 38], [36, 36, 8], [-60, 4, -12]];
const gravy = (fill: string, piece: string, extra = "", size = 1.12) => kadai(fill, each(FIVE, (x, y, turn) => at(x, y, turn, piece, size)) + extra + herbs);

const GRAIN = `<path d="M-6.5,0H6.5" stroke-width="4.6" stroke-linecap="round"/>`;
/** Rice piled in a steel handi: two layers of grains, then whatever goes on top. */
const rice = (base: string, colors: string[], top: string) => katori(base, `
<g>${each(spread(120, 80, 1.7), (x, y, turn, i) => `<g stroke="${colors[i % colors.length]}">${at(x, y, turn, GRAIN)}</g>`)}</g>
<path d="M-62,20C-40,60 40,66 66,14C60,70 -46,80 -62,20Z" fill="#3a1a02" opacity=".2"/>${top}`);
const BIRYANI = ["#fff8e4", "#fdeebd", "#f6c23c", "#fffaf0", "#ee9a24"];
const biryani = (top: string) => rice("#d89a35", BIRYANI, `${top}${each([[-54, -30, 20], [48, -44, -30], [58, 24, 60], [-30, 58, 0], [6, -62, 10]], (x, y, turn) => at(x, y, turn, `<path d="M-9,-3C-2,-9 7,-5 10,2" stroke="#7a3308" stroke-width="4" stroke-linecap="round" fill="none"/>`))}${herb(-6, 24, 20, 1.4)}${herb(16, -20, -40, 1.3)}`);

const noodles = katori("#b86a1a", `<g fill="none" stroke-linecap="round">${Array.from({ length: 15 }, (_, i) => {
  const y = -72 + i * 10.5, b = (i % 3) * 14 - 14;
  return `<path d="M-84,${y + b}C-40,${y - 24} -14,${y + 30} 22,${y - 6}S70,${y + 20} 88,${y - b}" stroke="#7a3f0a" stroke-width="9.5"/><path d="M-84,${y + b}C-40,${y - 24} -14,${y + 30} 22,${y - 6}S70,${y + 20} 88,${y - b}" stroke="${["#f2b84e", "#e9a437", "#f8cc72"][i % 3]}" stroke-width="7"/>`;
}).join("")}</g>${fryBits("#4f9a34", 9, 64, 2.2)}${fryBits("#e2571f", 8, 60, 3.4)}${fryBits("#d9e8b0", 7, 62, 5.1)}`);

function roll(kind: "mysore" | "masala"): string {
  const marks = [-124, -100, -79, -52, -30, -4, 18, 45, 69, 92].map((x, i) => `<path d="M${x},-42Q${x + 15},0 ${x},42" stroke-width="${[3, 6, 2.5, 5, 3, 7, 3, 5, 2.5, 6][i]}"/>`).join("");
  const filling = kind === "mysore" ? "#c4391a" : "#edb92c";
  return `<path d="M-146,8C-140,-20 130,-30 158,8C160,40 140,58 112,58L-92,56C-130,54 -146,34 -146,8Z" fill="#1d2b30" opacity=".55" filter="url(#soft)"/>
<g clip-path="url(#cDosa)"><rect x="-155" y="-45" width="312" height="90" fill="url(#gDosa)"/><g fill="none" stroke="#8f430c" opacity=".3">${marks}</g>
${kind === "mysore" ? `<g fill="#b5310f" opacity=".5"><ellipse cx="-88" cy="-6" rx="30" ry="12"/><ellipse cx="-14" cy="-16" rx="38" ry="10"/><ellipse cx="60" cy="-4" rx="30" ry="13"/></g>` : `<g fill="#8a3d09" opacity=".3"><ellipse cx="-88" cy="-6" rx="26" ry="11"/><ellipse cx="-18" cy="-16" rx="34" ry="9"/><ellipse cx="58" cy="-4" rx="26" ry="12"/></g>`}
<path d="M-152,10C-90,24 -10,12 60,18S140,14 156,12V50H-152Z" fill="#7a350a" opacity=".28"/><path d="M-152,9C-90,23 -10,11 60,17S140,13 156,11" fill="none" stroke="#6d2e07" stroke-width="2.5" opacity=".75"/>
<path d="M-152,6C-90,20 -10,8 60,14S140,10 156,8" fill="none" stroke="#ffdd94" stroke-width="2" opacity=".8"/><path d="M-128,-27C-60,-31 40,-33 116,-33" stroke="#ffeab8" stroke-width="6" stroke-linecap="round" opacity=".6" fill="none"/></g>
<ellipse cx="137" cy="-1" rx="16" ry="37" fill="#7a360b"/><ellipse cx="138" cy="0" rx="12" ry="30" fill="${filling}"/><ellipse cx="135" cy="-10" rx="7" ry="10" fill="#ffdc6a"/><ellipse cx="141" cy="12" rx="6" ry="9" fill="#d3921a"/>
${dots([[140, -18], [134, 4], [142, 22]], 2.6, "#3f8a2f")}`;
}
const kathiRoll = `<path d="M-146,10C-130,-20 130,-22 150,10C150,46 130,58 100,58L-100,56C-130,54 -146,36 -146,10Z" fill="#1d2b30" opacity=".5" filter="url(#soft)"/>
<g clip-path="url(#cDosa)"><rect x="-155" y="-45" width="312" height="90" fill="url(#gWrap)"/><g fill="#a8662a" opacity=".55"><ellipse cx="20" cy="-18" rx="14" ry="7"/><ellipse cx="62" cy="-6" rx="17" ry="8"/><ellipse cx="96" cy="-24" rx="11" ry="6"/><ellipse cx="40" cy="14" rx="12" ry="6"/><ellipse cx="102" cy="12" rx="12" ry="6"/></g>
<path d="M-155,-45H0L-18,-22L4,0L-16,22L2,45H-155Z" fill="url(#gFoil)"/><path d="M-130,-30L-104,24M-92,-36L-70,18M-56,-34L-36,30M-120,30L-84,-8" stroke="#7d8a90" stroke-width="2" opacity=".6"/><path d="M-118,-30L-96,16M-46,-32L-28,20" stroke="#fff" stroke-width="3" opacity=".8"/></g>
<ellipse cx="136" cy="-1" rx="17" ry="38" fill="#a9753a"/><ellipse cx="137" rx="13" ry="32" fill="#7c2c0c"/>${at(135, -14, 0, meat("#c4602a"), 0.5)}${at(140, 8, 40, meat("#b04a1c"), 0.5)}${dots([[134, 0], [143, -4]], 3.6, "#d98bb0")}${dots([[136, 22], [142, 18]], 3.4, "#4f9a34")}`;
const fish = `<path d="M-140,16C-60,-24 90,-20 140,20C100,62 -60,62 -140,16Z" fill="#1d2b30" opacity=".5" filter="url(#soft)"/><path d="M92,0L148,-38C142,-12 142,12 148,38Z" fill="#a34a12"/><path d="M106,-2L140,-24M106,2L140,24" stroke="#e08b3c" stroke-width="3"/>
<path d="M-146,2C-100,-52 40,-54 106,0C40,54 -100,54 -146,2Z" fill="url(#gFish)"/><path d="M-40,-41C-20,-66 30,-60 44,-34Z" fill="#a34a12"/><path d="M-60,-34L-46,34M-22,-39L-8,38M18,-36L30,33M56,-26L64,24" stroke="#5e2106" stroke-width="7" stroke-linecap="round"/><path d="M-57,-33L-43,33M-19,-38L-5,37M21,-35L33,32" stroke="#f9c98a" stroke-width="2" stroke-linecap="round" opacity=".7"/>
<path d="M-104,-30C-92,-10 -92,12 -104,32" stroke="#6d2a08" stroke-width="4" fill="none"/><circle cx="-120" cy="-7" r="7" fill="#fff3dc"/><circle cx="-120" cy="-7" r="3.6" fill="#1c0d05"/>${dots(spread(26, 60, 2.3).map(([x, y]): Point => [x * 1.3 - 14, y * 0.6]), 2.4, "#5e1c04")}${herb(-6, 2, -20, 1.6)}${herb(8, 6, 30, 1.4)}${at(98, 46, -14, lemon, 1.2)}`;

const bread = (r: number, color = "#e6b566") => `${shadow(r)}<circle r="${r}" fill="${color}"/><circle r="${r}" fill="url(#gLight)"/>${each(spread(13, r * 0.82, 2.9), (x, y, turn, i) => at(x, y, turn, `<ellipse rx="${5 + (i % 4) * 3}" ry="${3.5 + (i % 3) * 2}" fill="#8a4a12" opacity=".6"/>`))}`;
const bun = (inside: string) => `${shadow(66)}<path d="M-64,14C-64,40 -40,48 0,48S64,40 64,14Z" fill="#c67a2a"/><path d="M-70,10C-50,30 50,30 70,10C60,-4 -60,-4 -70,10Z" fill="#8c3d10"/>${inside}<path d="M-66,2C-68,-46 -34,-60 0,-60S68,-46 66,2C40,12 -40,12 -66,2Z" fill="#e39a3f"/><path d="M-66,2C-68,-46 -34,-60 0,-60S68,-46 66,2C40,12 -40,12 -66,2Z" fill="url(#gLight)"/><path d="M-42,-34C-30,-48 -8,-52 12,-50" stroke="#ffe0a6" stroke-width="7" stroke-linecap="round" fill="none" opacity=".8"/>`;
const puri = `<circle cx="6" cy="9" r="31" fill="#1d2b30" opacity=".4"/><circle r="32" fill="#e2a03c"/><circle r="32" fill="url(#gLight)"/><path d="M-13,-2L-6,-13L6,-12L15,-3L11,10L-2,14L-12,8Z" fill="#7c420c"/><path d="M-9,0L-4,-8L5,-8L11,-1L8,7L-1,10L-8,6Z" fill="#dcae45"/><circle cx="-1" cy="1" r="3.5" fill="#4c2a0c"/><circle cx="5" cy="-2" r="2.5" fill="#98104a"/><circle cx="2" cy="6" r="2.5" fill="#3f8a2f"/>`;
const idli = `<ellipse cx="6" cy="10" rx="46" ry="43" fill="#1d2b30" opacity=".35"/><circle r="45" fill="#f3efe4"/><circle r="45" fill="url(#gLight)" opacity=".6"/><circle r="31" fill="#fffdf7"/>${dots(spread(16, 26, 1.3).map(([x, y]): Point => [x, y]), 1.6, "#d8d0bb")}`;
const vada = `<circle cx="6" cy="10" r="45" fill="#1d2b30" opacity=".4"/><circle r="44" fill="#c8792a"/><circle r="44" fill="url(#gLight)"/><circle r="12" fill="#5a2c0a"/><path d="M-11,4A12,12 0 0 0 11,5" stroke="#eab063" stroke-width="3" fill="none"/>${dots([[-26, -8], [20, -24], [28, 12], [-10, 28], [-14, -28], [12, 30]], 3, "#6e3409")}${dots([[-30, 10], [26, -6], [2, -30]], 3, "#4f8a2f")}`;
const sambar = katori("#c9651d", `<rect x="-40" y="-12" width="52" height="18" rx="8" fill="#6f8f34" transform="rotate(-24)"/><circle cx="26" cy="26" r="16" fill="#d8431c"/><circle cx="22" cy="21" r="6" fill="#f08a5c"/>${herb(-34, 34, 20, 1.6)}${dots([[30, -30], [-8, 46], [44, -6], [-50, 4]], 4, "#5d2206")}`);
const chutney = katori("#efe9d8", `<path d="M-44,8C-24,-30 30,-32 42,2C34,34 -22,40 -44,8Z" fill="#fff" opacity=".7"/>${herb(-20, 6, -28, 2)}${dots([[24, -18], [34, 14], [2, 34], [-34, -22], [14, -36]], 5, "#3a2413")}<path d="M6,14C16,6 30,10 32,20" stroke="#a81f12" stroke-width="7" fill="none" stroke-linecap="round"/>`);
/** Three pieces around a small bowl of sambar. */
const withSambar = (piece: string) => `${at(-46, -40, 0, piece)}${at(48, -42, 0, piece)}${at(0, 46, 0, piece)}${at(66, 58, 0, sambar, 0.32)}${at(-66, 56, 0, chutney, 0.3)}`;
const salad = (top: string) => leafPlate(`${each(spread(12, 60, 1.9), (x, y, turn, i) => at(x, y, turn, leafy(["#4d9440", "#6fb04a", "#3b7c37"][i % 3]!), 0.95))}${top}`);
const triangle = (color: string) => `<path d="M-15,12L0,-15L15,12Z" fill="${color}"/><path d="M-9,8L0,-9" stroke="#fff" stroke-width="2.5" opacity=".5"/>`;

const thaliPlate = `${shadow()}<circle r="100" fill="url(#gSteel)"/><circle r="90" fill="url(#gWell)"/><circle r="86" fill="#d5dcdf"/>${at(-44, -44, 0, katori("#d9a01f", herb(-12, 0, 10, 2)), 0.3)}${at(6, -62, 0, katori("#7c2f10", dots([[-20, 0], [20, -10], [4, 24]], 12, "#c98a4a")), 0.28)}${at(50, -36, 0, katori("#f6f1e2", dots([[-14, 6], [16, -8]], 6, "#8fb63a")), 0.28)}
<circle cx="-40" cy="24" r="35" fill="#e0ad5e"/><circle cx="-40" cy="24" r="35" fill="url(#gLight)"/>${dots([[-52, 14], [-30, 34], [-34, 8], [-50, 38]], 4, "#8a4a12")}<path d="M10,52C4,14 72,2 74,34C74,62 18,72 10,52Z" fill="#fffaf0"/><g stroke="#e0d8c2">${each([[26, 40, 20], [44, 30, 80], [58, 40, 130], [38, 50, 160], [54, 24, 40], [28, 54, 90]], (x, y, turn) => at(x, y, turn, GRAIN, 0.7))}</g>`;
const jamun = (color: string) => `${ball(color, 35)}<path d="M-20,-14C-14,-24 -6,-27 4,-26" stroke="#ffd9a8" stroke-width="6" stroke-linecap="round" fill="none" opacity=".75"/>`;
const pistachio = (points: Array<[number, number, number]>) => each(points, (x, y, turn) => at(x, y, turn, `<path d="M-7,0H7" stroke="#86ad35" stroke-width="5.5" stroke-linecap="round"/>`));
const brownie = (x: number, y: number, turn: number) => at(x, y, turn, `<rect x="-38" y="-30" width="84" height="76" rx="6" fill="#1d1009" opacity=".45"/><rect x="-42" y="-38" width="84" height="76" rx="6" fill="#3a1a0c"/><rect x="-42" y="-38" width="84" height="64" rx="6" fill="#6b3418"/><path d="M-32,-20L-12,-28L6,-18L30,-26M-26,4L0,-6L22,8M-30,18L-8,14" stroke="#a7683c" stroke-width="3.5" fill="none" stroke-linejoin="round"/>${dots([[-18, -8], [16, -8], [4, 16], [30, 10]], 5, "#2a1006")}`);
const chikki = (x: number, y: number, turn: number) => at(x, y, turn, `<rect x="-26" y="-20" width="60" height="50" rx="5" fill="#1d1009" opacity=".4"/><rect x="-30" y="-26" width="60" height="52" rx="5" fill="#a9560f"/><rect x="-30" y="-26" width="60" height="46" rx="5" fill="#d98521"/>${each([[-15, -12, 20], [10, -14, 80], [-8, 7, 130], [16, 8, 10]], (a, b, t) => at(a, b, t, peanut, 0.82))}`);

const DISHES: Record<string, { art: string; long?: true; south?: true }> = {
  "Mysore Masala Dosa": { art: roll("mysore"), long: true, south: true },
  "Masala Dosa": { art: roll("masala"), long: true, south: true },
  "Idli Sambar": { art: withSambar(idli) },
  "Medu Vada": { art: withSambar(vada) },
  "Rava Upma": { art: rice("#d9b56a", ["#f7e3b0", "#f0d38c", "#fbeecb"], `${fryBits("#e07a28", 8, 58, 2.1)}${fryBits("#5fa03a", 8, 60, 3.3)}${at(-26, -20, 20, cashew, 1.2)}${at(30, 16, 100, cashew, 1.2)}${dots([[10, -34], [-40, 24], [44, -20], [4, 44]], 3.5, "#3a2413")}${herb(-6, 4, -20, 2)}`) },
  "Lemon Rice": { art: rice("#d9a80f", ["#ffe04a", "#fbd22a", "#fff08a"], `${each([[-32, -26, 20], [28, -34, 80], [36, 24, 10], [-18, 38, 120]], (x, y, turn) => at(x, y, turn, peanut, 1.1))}${at(-6, 2, -30, chilli, 1.1)}${at(-48, 22, 160, lemon, 1.1)}${herb(12, -8, 20, 1.8)}`) },
  "Chettinad Chicken": { art: gravy("#5a2109", drumstick("#8a3b14"), dots([[0, -58], [54, 2], [-8, 4], [4, 58], [-50, -50]], 4, "#1c0a03"), 1) },
  "Veg Manchurian": { art: gravy("#6e240a", ball("#8f3d14", 20), fryBits("#7fb54a", 9, 62, 2.4), 1.15) },
  "Kung Pao Chicken": { art: gravy("#8c2a0a", meat("#c96a2a"), `${each([[0, -56, 0], [2, 2, 50], [58, 4, 110], [6, 58, 20]], (x, y, turn) => at(x, y, turn, peanut))}${at(-8, 6, -40, chilli, 1.1)}${at(52, -4, 60, chilli)}`) },
  "Chilli Paneer": { art: gravy("#9c2b0c", cube, `${peppers}${at(0, 0, 200, chilli)}`) },
  "Schezwan Fried Rice": { art: rice("#b8420f", ["#f08a3a", "#e8702a", "#f9b063", "#d9531c"], `${fryBits("#4f9a34", 10, 62, 2.2)}${fryBits("#e8b52a", 7, 58, 3.7)}${at(-20, -14, 20, chilli, 1.1)}${at(26, 22, -50, chilli, 1.1)}`) },
  "Egg Fried Rice": { art: rice("#d9b670", ["#fffaf0", "#f8ecd0", "#fff"], `${each(spread(9, 60, 2.6), (x, y, turn) => at(x, y, turn, `<path d="M-12,2C-10,-10 6,-12 12,-2C10,10 -6,10 -12,2Z" fill="#fbd04a"/>`))}${fryBits("#4f9a34", 11, 64, 3.9)}${fryBits("#e2701f", 6, 52, 5.3)}`) },
  "Veg Hakka Noodles": { art: noodles },
  "Paneer Biryani": { art: biryani(each([[-32, -20, 14], [34, -14, -22], [-6, 40, 30], [44, 42, 8]], (x, y, turn) => at(x, y, turn, cube, 1.05))) },
  "Egg Biryani": { art: biryani(each([[-32, -18, 14], [36, -10, -32], [-4, 42, 10]], (x, y, turn) => at(x, y, turn, egg, 1.15))) },
  "Veg Dum Biryani": { art: biryani(`${fryBits("#e2701f", 7, 52, 2.7)}${fryBits("#4f9a34", 9, 58, 4.1)}${at(-26, -10, 20, cashew, 1.5)}${at(28, 26, 110, cashew, 1.5)}`) },
  "Mutton Biryani": { art: biryani(each([[-34, -18, 14], [34, -20, 60], [0, 36, -20]], (x, y, turn) => at(x, y, turn, meat("#6d2b10"), 1.3))) },
  "Hyderabadi Chicken Biryani": { art: biryani(`${at(-22, -14, 24, drumstick("#c25a1e"), 1.05)}${at(14, 34, 160, drumstick("#b34d18"), 1.05)}${at(50, -30, 0, onion)}`) },
  "Pav Bhaji": { art: `${at(-26, -20, 0, katori("#c4461a", `${each(spread(14, 60, 2), (x, y, turn) => at(x, y, turn, `<ellipse rx="10" ry="6" fill="#e77a3a" opacity=".7"/>`))}<rect x="-16" y="-20" width="34" height="28" rx="5" fill="#ffe487" transform="rotate(14)"/>${herb(20, 24, 10, 1.6)}`), 0.72)}${at(52, 30, 12, bun(""), 0.6)}${at(-30, 70, -8, bun(""), 0.52)}${at(62, -56, 20, lemon, 1.1)}` },
  "Vada Pav": { art: at(0, 4, -6, bun(`<path d="M-54,8C-50,-24 50,-24 54,8C40,26 -40,26 -54,8Z" fill="#d79128"/><path d="M-60,16C-40,28 40,28 60,16" stroke="#4f9a34" stroke-width="7" fill="none"/>`), 1.2) + at(64, 62, -20, chilli, 1.3) },
  "Dabeli": { art: at(0, 4, 6, bun(`<path d="M-58,10C-40,30 40,30 58,10" stroke="#a5381a" stroke-width="16" fill="none"/>${dots([[-40, 20], [-14, 26], [16, 25], [42, 18]], 5, "#c21a4a")}${dots([[-26, 24], [2, 28], [30, 22]], 4, "#dba45a")}`), 1.2) + dots([[-70, 60], [-50, 74], [60, 66], [76, 48]], 4, "#dba45a") },
  "Pani Puri": { art: `${Array.from({ length: 6 }, (_, i) => at(Math.round(Math.cos(-1.5708 + i * 1.0472) * 76), Math.round(Math.sin(-1.5708 + i * 1.0472) * 76), 0, puri)).join("")}${at(0, 0, 0, katori("#6f9a2c", `${herb(-20, 0, -30, 2)}${herb(6, 14, 20, 1.7)}${dots([[24, -24], [-30, 30], [34, 6], [0, -44]], 5, "#e6c33a")}`), 0.42)}` },
  "Bhel Puri": { art: leafPlate(`${each(spread(70, 66, 2.1), (x, y, turn, i) => at(x, y, turn, `<ellipse rx="8" ry="5" fill="${["#fff3d2", "#f3d9a0", "#fbe8bd"][i % 3]}" stroke="#c99a52" stroke-width="1"/>`))}${fryBits("#e8b52a", 14, 58, 3.1)}${dots(spread(10, 52, 4.2).map(([x, y]): Point => [x, y]), 4.5, "#d5331b")}${dots(spread(9, 56, 5.7).map(([x, y]): Point => [x, y]), 4, "#d98bb0")}${herbs}`) },
  "Chicken Kathi Roll": { art: kathiRoll, long: true },
  "Sprouts Chaat": { art: leafPlate(`${each(spread(58, 64, 1.6), (x, y, turn, i) => at(x, y, turn, `<ellipse rx="7.5" ry="6" fill="${["#7fa03a", "#9dbb52", "#6d8d2e"][i % 3]}"/><path d="M6,2C12,6 14,0 18,3" stroke="#fdf8e2" stroke-width="3" fill="none" stroke-linecap="round"/>`))}${each([[-34, -28, 0], [30, 30, 0], [34, -34, 0]], (x, y) => at(x, y, 0, tomato, 0.8))}${at(-30, 34, 0, onion, 0.9)}${at(4, 0, -20, lemon)}`) },
  "Paneer Tikka Salad": { art: salad(`${each([[-34, -24, 14], [32, -30, -22], [-14, 32, 38], [42, 24, 8]], (x, y, turn) => at(x, y, turn, cube.replaceAll("#fbeecb", "#f0a040").replaceAll("#dcae62", "#b85c14"), 1.05))}${at(4, -4, 0, tomato)}${at(-54, 14, 0, onion, 0.9)}`) },
  "Quinoa Salad": { art: salad(`${each(spread(60, 46, 2.3), (x, y, _t, i) => `<circle cx="${x}" cy="${y}" r="4.4" fill="${["#f3dfae", "#e4c27c", "#b5623a"][i % 3]}"/>`)}${at(-42, -34, 0, cucumber)}${at(46, 24, 0, cucumber)}${at(40, -40, 0, tomato)}${at(-38, 42, 0, tomato)}`) },
  "Grilled Chicken Bowl": { art: katori("#f3e6c4", `<g>${each(spread(70, 78, 1.7), (x, y, turn, i) => `<g stroke="${["#fffaf0", "#e4c99a"][i % 2]}">${at(x, y, turn, GRAIN)}</g>`)}</g>${at(-46, 34, 20, leafy("#4d9440"), 1.3)}${at(46, 40, 100, leafy("#6fb04a"), 1.2)}${each([[-40, -26, -14], [-6, -20, -14], [28, -14, -14]], (x, y, turn) => at(x, y, turn, `<rect x="-14" y="-36" width="30" height="78" rx="13" fill="#3a1a05" opacity=".35"/><rect x="-17" y="-40" width="30" height="78" rx="13" fill="#d98a3d"/><path d="M-15,-20L11,-28M-15,-2L11,-10M-15,16L11,8" stroke="#5a2408" stroke-width="6"/>`))}${at(52, -34, 0, tomato, 0.9)}${at(4, 54, 0, cucumber, 0.9)}`) },
  "Millet Khichdi": { art: katori("#d9a83c", `${each(spread(90, 78, 2.2), (x, y, _t, i) => `<circle cx="${x}" cy="${y}" r="5" fill="${["#efca6a", "#f8e09a", "#d99a2a"][i % 3]}"/>`)}${fryBits("#e2701f", 6, 56, 2.9)}${fryBits("#4f9a34", 7, 58, 4.4)}<path d="M-20,-8C-12,-24 20,-22 24,-4C18,12 -14,12 -20,-8Z" fill="#ffe58a"/>${herb(-2, 26, 20, 1.6)}`) },
  "Rasmalai": { art: katori("#fbe9b4", `${each([[-28, -20, 0], [32, -6, 0], [-6, 38, 0]], (x, y) => at(x, y, 0, `<ellipse cx="4" cy="6" rx="31" ry="28" fill="#c9a24a" opacity=".45"/><ellipse rx="30" ry="27" fill="#fff6d8"/><ellipse rx="30" ry="27" fill="url(#gLight)" opacity=".5"/>`))}${pistachio([[-30, -24, 20], [-22, -14, 80], [32, -10, 40], [38, 0, 120], [-6, 34, 10], [2, 44, 70]])}<g stroke="#e2571f" stroke-width="3" stroke-linecap="round"><path d="M4,-46l9,5M-52,18l8,-6M46,36l-9,5M-2,6l9,-3"/></g>`) },
  "Fruit Custard": { art: katori("#fbdc7a", `${each([[-36, -26, 0], [38, 30, 0]], (x, y) => at(x, y, 0, `<circle r="19" fill="#d5331b"/><circle r="15" fill="#fdf3dc"/>${dots([[-3, 0], [3, 0]], 2, "#6b3205")}`))}${each([[30, -32, 0], [-34, 34, 0]], (x, y) => at(x, y, 0, `<circle r="17" fill="#fff3b8" stroke="#e8cf6a" stroke-width="2.5"/>${dots([[0, -4], [4, 3], [-4, 3]], 1.8, "#8a6a2a")}`))}${dots([[0, -8], [12, 8], [-12, 10], [56, -4], [-60, 4], [4, 52]], 9, "#5b2a6e")}${dots([[-2, -11], [10, 5], [-14, 7]], 3, "#b48ac8")}${dots([[0, -52], [-52, -34], [60, -36], [18, 32]], 5, "#c21a4a")}`) },
  "Gulab Jamun": { art: katori("#d98a1f", `${at(-28, -16, 0, jamun("#7c3411"))}${at(32, 4, 0, jamun("#7c3411"))}${at(-10, 44, 0, jamun("#86390f"), 0.9)}${pistachio([[-26, -18, 20], [-34, -8, 80], [34, 0, 40], [26, 10, 100], [-8, 44, 10]])}`) },
  "Peanut Chikki": { art: `${chikki(-38, -34, -10)}${chikki(38, -30, 12)}${chikki(-32, 38, 8)}${chikki(40, 40, -14)}` },
  "Chocolate Brownie": { art: `${brownie(-22, -26, -12)}${brownie(26, 30, 9)}<path d="M-52,-44C-30,-30 -20,-50 4,-34S30,-20 14,-6" stroke="#2a1006" stroke-width="7" fill="none" stroke-linecap="round"/>` },
  "Jeera Rice": { art: rice("#e3d9c2", ["#fffdf6", "#fff", "#f4ecd8"], `${each(spread(22, 66, 2.8), (x, y, turn) => at(x, y, turn, `<path d="M-5,0H5" stroke="#7a4a1a" stroke-width="3" stroke-linecap="round"/>`))}${herbs}${at(30, -30, 20, `<path d="M-18,0C-6,-10 8,-10 18,0C8,6 -6,6 -18,0Z" fill="#6d8d4e"/>`)}`) },
  "Chole Bhature": { art: `${at(30, 26, 0, `${shadow(74)}<circle r="74" fill="#e9ae52"/><circle r="74" fill="url(#gLight)"/><path d="M-44,-30C-28,-54 10,-60 34,-48" stroke="#ffeab8" stroke-width="9" stroke-linecap="round" fill="none" opacity=".75"/>${each([[-20, 10, 0], [26, -10, 30], [10, 38, 60], [-44, 8, 20]], (x, y, turn) => at(x, y, turn, `<ellipse rx="12" ry="7" fill="#b3691c" opacity=".55"/>`))}`)}${at(-46, -44, 0, katori("#6d2a0c", `${dots(spread(16, 60, 2.2).map(([x, y]): Point => [x, y]), 13, "#d39a4a")}${dots(spread(16, 60, 2.2).map(([x, y]): Point => [x - 3, y - 4]), 4, "#f3cd8a")}${herb(-6, 0, 20, 2.2)}`), 0.56)}${at(-52, 58, 0, onion, 1.2)}` },
  "Aloo Paratha": { art: `${bread(92)}${at(0, 0, 0, `<path d="M-20,-14C-8,-24 18,-22 24,-6C20,12 -14,14 -20,-14Z" fill="#ffe58a"/><path d="M-10,-12C-4,-16 6,-16 12,-10" stroke="#fffbe0" stroke-width="4" stroke-linecap="round" fill="none"/>`)}${herb(-40, 34, 10, 1.3)}${herb(38, -36, 60, 1.3)}` },
  "Dal Makhani": { art: kadai("#4a1a0a", `${dots(spread(40, 72, 1.8).map(([x, y]): Point => [x, y]), 7, "#2a0d04")}${dots(spread(40, 72, 1.8).map(([x, y]): Point => [x - 2, y - 3]), 2.2, "#a8624a")}${cream}${herbs}`) },
  "Rogan Josh": { art: gravy("#a3190c", meat("#7a2a12"), at(2, 0, 20, chilli, 1.1), 1.25) },
  "Butter Chicken": { art: gravy("#e8671f", meat("#c9622a"), cream, 1.15) },
  "Paneer Butter Masala": { art: gravy("#e2571a", cube, cream) },
  "Kadai Paneer": { art: gravy("#b8380f", cube, peppers) },
  "Veg Thali": { art: thaliPlate },
  "Fish Fry": { art: fish, long: true },
  "Crab Masala": { art: kadai("#a8330c", `${at(0, 6, 0, crab, 1.05)}${herb(-50, -50, 20, 1.4)}${herb(44, 54, -20, 1.4)}`) },
  "Prawn Curry": { art: kadai("#d9661a", `${at(-26, -20, 0, prawn, 0.8)}${at(34, 10, 150, prawn, 0.75)}${at(-20, 46, 70, prawn, 0.6)}${herb(20, -50, 0, 1.5)}${herb(-4, 6, 30, 1.4)}`) },
};
const UNKNOWN = { art: katori("#c9651d", herbs) };

/** Menu names carry sizes, such as "Masala Dosa (Special)". */
export const dishArt = (name: string): { art: string; long?: true; south?: true } => DISHES[name.replace(/\s*\(.*$/, "")] ?? UNKNOWN;
export const SAMBAR = sambar;
export const CHUTNEY = chutney;
export const DISH_NAMES = Object.keys(DISHES);
