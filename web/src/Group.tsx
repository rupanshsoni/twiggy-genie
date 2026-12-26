import { useCallback, useEffect, useState } from "react";
import { type Cart, allergenLabel, api, rupees } from "./api";
import { Logo } from "./App";
import { FoodMark, Spice } from "./parts";

interface GroupView {
  host: string; city: string; cart: Pick<Cart, "restaurant" | "items" | "total">;
  dishes: Array<{ id: string; name: string; price: number; veg_type: "veg" | "egg" | "nonveg"; spice_level: number; allergens: string[]; rating: number }>;
}
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

/** What a friend sees after opening a shared link. No account needed. */
export function GroupPage({ code }: { code: string }) {
  const [view, setView] = useState<GroupView | null>(null);
  const [name, setName] = useState(() => localStorage.getItem("twiggy-name") ?? "");
  const [avoid, setAvoid] = useState<string[]>([]);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [dead, setDead] = useState<string | null>(null);

  const load = useCallback(() => api<GroupView>("GET", `/groups/${code}`).then(setView, (e) => setDead(e.message)), [code]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const add = async (dish: GroupView["dishes"][number]) => {
    if (!name.trim()) return setNote({ text: "Enter your name first, so your friends know whose dish it is.", bad: true });
    localStorage.setItem("twiggy-name", name.trim());
    try {
      setView(await api<GroupView>("POST", `/groups/${code}/items`, { name, dish_id: dish.id, allergens: avoid }));
      setNote({ text: `${dish.name} is in the cart.`, bad: false });
    } catch (err) {
      setNote({ text: (err as Error).message.replaceAll("this user", "you"), bad: true });
    }
  };

  if (dead) return <main className="center"><Logo /><p role="alert">{dead}</p><a href="/">Start your own order</a></main>;
  if (!view) return <main className="center muted">Loading…</main>;
  const dishes = view.dishes.filter((d) => !d.allergens.some((a) => avoid.includes(a)));
  return (
    <main className="group">
      <Logo />
      <h1>Add your dish to {view.host}'s order</h1>
      <p>{view.cart.restaurant ? `From ${view.cart.restaurant.name} in ${view.city}. ${view.host} places the order when everyone is in.` : `${view.host} has not picked a restaurant yet. This page updates by itself.`}</p>
      <label className="field">Your name<input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} /></label>
      <fieldset>
        <legend>Hide dishes with</legend>
        <div className="chips">
          {ALLERGENS.map((a) => (
            <label key={a} className="chip"><input type="checkbox" checked={avoid.includes(a)} onChange={(e) => setAvoid(e.target.checked ? [...avoid, a] : avoid.filter((x) => x !== a))} />{allergenLabel(a)}</label>
          ))}
        </div>
      </fieldset>
      {note && <p className={note.bad ? "error" : "note"} role="status">{note.text}</p>}
      <div className="group-columns">
        <ul className="menu">
          {dishes.map((d) => (
            <li key={d.id}>
              <FoodMark type={d.veg_type} />
              <div><strong>{d.name}</strong><small>{rupees(d.price)}, <Spice level={d.spice_level} />{d.allergens.length > 0 && `, contains ${d.allergens.map(allergenLabel).join(", ")}`}</small></div>
              <button onClick={() => add(d)}>Add</button>
            </li>
          ))}
        </ul>
        <section className="bill">
          <h3>In the cart</h3>
          <ul>{view.cart.items.map((i) => <li key={i.dish_id + i.added_by}><FoodMark type={i.veg_type} /><span>{i.quantity} × {i.name} ({i.added_by ?? view.host})</span><span>{rupees(i.line_total)}</span></li>)}</ul>
          <p className="total"><span>Total</span><span>{rupees(view.cart.total)}</span></p>
        </section>
      </div>
    </main>
  );
}
