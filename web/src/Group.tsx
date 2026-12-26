import { useCallback, useEffect, useState } from "react";
import { type Cart, type Diet, type MenuDish, api, rupees } from "./api";
import { DishList } from "./Dialogs";
import { AllergyPicks, rulesText } from "./parts";
import { Table, Thali } from "./Plate";

interface GroupView { host: string; city: string; diet: Diet; cart: Pick<Cart, "restaurant" | "items" | "total">; dishes: Array<Omit<MenuDish, "orderable">> }
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

/** What a friend sees after opening a shared link. No account needed. */
export function GroupPage({ code }: { code: string }) {
  const [view, setView] = useState<GroupView | null>(null);
  const [name, setName] = useState(() => localStorage.getItem("twiggy-name") ?? "");
  const [avoid, setAvoid] = useState<string[]>([]);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [dead, setDead] = useState<string | null>(null);

  const load = useCallback(() => api<GroupView>("GET", `/groups/${code}`).then(setView, (e) => { if (e.status) setDead(e.message); }), [code]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const add = async (dish: GroupView["dishes"][number]) => {
    if (!name.trim()) {
      setNote({ text: "Enter your name first, so your friends know whose dish it is.", bad: true });
      return document.getElementById("friend")?.focus();
    }
    localStorage.setItem("twiggy-name", name.trim());
    try {
      setView(await api<GroupView>("POST", `/groups/${code}/items`, { name, dish_id: dish.id, allergens: avoid }));
      setNote({ text: `${dish.name} is on the plate.`, bad: false });
    } catch (err) {
      setNote({ text: (err as Error).message.replaceAll("this user", "you"), bad: true });
    }
  };

  if (dead) return <main className="center"><p role="alert">{dead}</p><a className="prime" href="/">Start your own order</a></main>;
  if (!view) return <main className="center"><p>Setting the table…</p></main>;
  const { cart } = view;
  const host = view.host === "Guest" ? "Your friend" : view.host;
  const servings = [...new Set(cart.items.map((i) => i.dish_id))].map((id) => {
    const same = cart.items.filter((i) => i.dish_id === id);
    return { id, name: same[0]!.name, quantity: same.reduce((n, i) => n + i.quantity, 0) };
  });
  return (
    <Table
      phase="group" header={<nav className="acts"><a className="link" href="/">Start your own order</a></nav>}
      plate={<Thali servings={servings} rules={rulesText(view.diet, avoid)} limit={cart.items.length ? `${rupees(cart.total)} so far` : "empty so far"} />}
      footer={<p className="fine">{host} places the order when everyone is in.</p>}
    >
      <div className="welcome">
        <h2>Add your dish to {host === "Your friend" ? "your friend" : host}'s plate</h2>
        <p className="lead">{cart.restaurant ? `From ${cart.restaurant.name} in ${view.city}.` : `${host} has not picked a restaurant yet. This page updates by itself.`}</p>
        {cart.items.length > 0 && <ul className="who-has">{cart.items.map((i) => <li key={i.dish_id + i.added_by}><b>{i.added_by ?? host}</b> {i.quantity} × {i.name}</li>)}</ul>}
        <label className="line"><span className="lab">Your name</span><input id="friend" className="field" value={name} maxLength={24} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
        <fieldset><legend>Hide dishes with</legend><AllergyPicks all={ALLERGENS} value={avoid} onChange={setAvoid} /></fieldset>
        <p className={note?.bad ? "problem" : "note"} role="status">{note?.text}</p>
        <DishList dishes={view.dishes.filter((d) => !d.allergens.some((a) => avoid.includes(a)))} action={(d) => <button type="button" className="add" aria-label={`Add ${d.name}`} onClick={() => add(d)}>Add</button>} />
      </div>
    </Table>
  );
}
