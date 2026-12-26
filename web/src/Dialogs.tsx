import { useEffect, useState } from "react";
import { type Cart, type MenuDish, type Meta, type Profile, api, rupees } from "./api";
import type { Session } from "./App";
import type { Message } from "./genie";
import { CopyRow, Dialog, FoodMark, ProfileFields, draftBody, draftFrom, spiceLabel } from "./parts";
import { DishPicture } from "./Plate";
import { Trace } from "./Talk";

export function ProfileDialog({ meta, session, onSaved, onLogOut, onClose }: { meta: Meta; session: Session; onSaved: (p: Profile) => void; onLogOut: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState(() => draftFrom(meta, session.profile));
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      onSaved((await api<{ profile: Profile }>("PUT", "/me/profile", draftBody(draft))).profile);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Dialog title="Your rules" onClose={onClose}>
      <p>They hold for every order, also when Claude, Cursor or another assistant orders for you.</p>
      <form onSubmit={save}>
        <ProfileFields meta={meta} value={draft} onChange={setDraft} withAddress />
        {error && <p className="problem" role="alert">{error}</p>}
        <div className="ends"><button className="prime">Save</button><button type="button" className="plain" onClick={onLogOut}>Log out{session.user.email ? ` ${session.user.name}` : ""}</button></div>
      </form>
    </Dialog>
  );
}

export function ConnectDialog({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const create = () => api<{ token: string }>("POST", "/me/mcp-token", {}).then((r) => { setToken(r.token); setNote(null); }, (e) => setNote(e.message));
  const revoke = () => api("DELETE", "/me/mcp-token").then(() => { setToken(null); setNote("All assistants are disconnected."); }, (e) => setNote(e.message));
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url: meta.mcp_url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const desktop = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", meta.mcp_url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Connect an assistant" onClose={onClose}>
      <p>Order from Claude, Cursor or any assistant that speaks MCP. It gets the same tools as Genie and the same rules: your diet, your allergies, and no order without your yes.</p>
      <CopyRow label="Server address" value={meta.mcp_url} />
      {token && (
        <>
          <CopyRow label="Your token. It is shown only once." value={token} />
          <CopyRow label="Cursor: .cursor/mcp.json" value={cursor} block />
          <CopyRow label="Claude Desktop: claude_desktop_config.json" value={desktop} block />
        </>
      )}
      {note && <p role="status">{note}</p>}
      <div className="ends">{!token && <button type="button" className="prime" onClick={create}>Create token</button>}<button type="button" className="plain" onClick={revoke}>Disconnect all assistants</button></div>
    </Dialog>
  );
}

export function GroupDialog({ cart, onClose }: { cart: Cart | null; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = Boolean(cart?.restaurant);
  useEffect(() => {
    if (ready) api<{ code: string }>("POST", "/groups", {}).then((r) => setCode(r.code), (e) => setError(e.message));
  }, [ready]);
  const stop = () => api("DELETE", "/groups").then(onClose, (e) => setError(e.message));
  return (
    <Dialog title="Share this plate" onClose={onClose}>
      {!ready && <p>Put one dish on your plate first, so everyone orders from the same restaurant. Then share a link, and friends add theirs.</p>}
      {code && (
        <>
          <p>Friends with this link can add dishes from {cart?.restaurant?.name}. They can't see your address and can't place the order. The link works for 3 hours.</p>
          <CopyRow label="Send this link" value={`${location.origin}/g/${code}`} />
          <button type="button" className="plain" onClick={stop}>Stop sharing</button>
        </>
      )}
      {error && <p className="problem" role="alert">{error}</p>}
    </Dialog>
  );
}

/** The rest of the restaurant's menu. Only dishes that pass the user's rules are listed. */
export function MenuDialog({ cart, onChange, onClose }: { cart: Cart; onChange: () => Promise<unknown>; onClose: () => void }) {
  const [menu, setMenu] = useState<MenuDish[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const restaurant = cart.restaurant!;
  useEffect(() => {
    api<{ dishes: MenuDish[] }>("GET", `/restaurants/${restaurant.id}/menu`).then((r) => setMenu(r.dishes), (e) => setError(e.message));
  }, [restaurant.id]);
  const add = async (dish: MenuDish) => {
    setAdding(dish.id);
    setError(null);
    await api("POST", "/cart/items", { dish_id: dish.id }).catch((e: Error) => setError(e.message));
    await onChange();
    setAdding(null);
  };
  const safe = menu?.filter((d) => d.orderable) ?? [];
  const hidden = (menu?.length ?? 0) - safe.length;
  return (
    <Dialog title={`More from ${restaurant.name}`} onClose={onClose}>
      {error && <p className="problem" role="alert">{error}</p>}
      {!menu && !error && <p>Reading the menu…</p>}
      {hidden > 0 && <p>{hidden} {hidden === 1 ? "dish is" : "dishes are"} left out because of your diet or allergies.</p>}
      <DishList dishes={safe} action={(d) => {
        const count = cart.items.filter((i) => i.dish_id === d.id).reduce((n, i) => n + i.quantity, 0);
        return <button type="button" className="add" disabled={adding !== null} onClick={() => add(d)} aria-label={`Add ${d.name}`}>{count ? `Add (${count})` : "Add"}</button>;
      }} />
    </Dialog>
  );
}

export const DishList = <T extends Omit<MenuDish, "orderable">>({ dishes, action }: { dishes: T[]; action: (dish: T) => React.ReactNode }) => (
  <ul className="menu-list">
    {dishes.map((d) => (
      <li key={d.id}>
        <DishPicture name={d.name} />
        <span><b>{d.name}</b><span className="d">{rupees(d.price)}, {spiceLabel(d.spice_level)}{d.allergens.length > 0 && `, contains ${d.allergens.join(", ").replaceAll("_", " ")}`}</span><FoodMark type={d.veg_type} /></span>
        {action(d)}
      </li>
    ))}
  </ul>
);

export function LogDialog({ messages, onClose }: { messages: Message[]; onClose: () => void }) {
  return (
    <Dialog title="Conversation" onClose={onClose}>
      <ol className="log">
        {messages.map((m) => <li key={m.id} className={m.role}><b>{m.role === "user" ? "You" : m.role === "update" ? "Order update" : "Genie"}</b><p>{m.text.trim()}</p><Trace steps={m.steps} /></li>)}
      </ol>
    </Dialog>
  );
}
