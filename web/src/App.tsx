import { useCallback, useEffect, useState } from "react";
import { ApiError, type Cart, type Meta, type Order, type Profile, type User, api } from "./api";
import { CartPanel } from "./CartPanel";
import { Chat } from "./Chat";
import { CopyRow, Dialog, ProfileFields, draftBody, draftFrom } from "./parts";
import { Welcome } from "./Welcome";

export interface Session { user: User; profile: Profile }
export interface LiveUpdate { order_id: string; status: string; restaurant: string }

export const Logo = () => (
  <span className="logo"><img src="/favicon.svg" alt="" width="28" height="28" />Twiggy Genie</span>
);

export function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Meta>("GET", "/meta").then(setMeta, (e) => setError(e.message));
    api<Session>("GET", "/me").then(setSession, (e) => (e instanceof ApiError && e.status === 401 ? setSession(null) : setError(e.message)));
  }, []);

  if (error) return <main className="center"><p role="alert">{error}</p><button onClick={() => location.reload()}>Try again</button></main>;
  if (!meta || session === undefined) return <main className="center muted">Loading…</main>;
  if (!session) return <Welcome meta={meta} onSession={setSession} />;
  return <Home meta={meta} session={session} onSession={setSession} />;
}

function Home({ meta, session, onSession }: { meta: Meta; session: Session; onSession: (s: Session | null) => void }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [update, setUpdate] = useState<LiveUpdate | null>(null);
  const [dialog, setDialog] = useState<"profile" | "connect" | "group" | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [request, setRequest] = useState<{ text: string; at: number } | null>(null);

  const refresh = useCallback(() => {
    api<Cart>("GET", "/cart").then(setCart, () => {});
    api<{ orders: Order[] }>("GET", "/orders").then((r) => setOrder(r.orders[0] ?? null), () => {});
  }, []);

  useEffect(() => {
    refresh();
    const stream = new EventSource("/api/events");
    stream.onmessage = (message) => {
      const event = JSON.parse(message.data);
      if (event.type === "order") setUpdate(event);
      refresh(); // Also runs on "ready", so a reconnect picks up whatever was missed.
    };
    return () => stream.close();
  }, [refresh]);

  const logOut = async () => {
    await api("POST", "/auth/logout", {}).catch(() => {});
    onSession(null);
  };
  const ask = (text: string) => {
    setCartOpen(false);
    setRequest({ text, at: Date.now() });
  };

  return (
    <div className="shell">
      <header className="topbar">
        <Logo />
        <nav>
          <button className="quiet" onClick={() => setDialog("group")}>Group order</button>
          <button className="quiet" onClick={() => setDialog("connect")}>Connect an assistant</button>
          <button className="quiet" onClick={() => setDialog("profile")}>Profile</button>
          <button className="quiet" onClick={logOut}>Log out</button>
        </nav>
      </header>
      <Chat session={session} update={update} request={request} />
      <button className="cart-bar" onClick={() => setCartOpen(true)}>
        <span>{cart?.item_count ? `${cart.item_count} in cart, ₹${cart.total}` : "Cart is empty"}</span>
        <span>{order && !["DELIVERED", "CANCELLED"].includes(order.status) ? "Track order" : "View"}</span>
      </button>
      <CartPanel cart={cart} order={order} open={cartOpen} onClose={() => setCartOpen(false)} onChange={refresh} onCheckout={() => ask("checkout")} />
      {dialog === "profile" && <ProfileDialog meta={meta} session={session} onSaved={(profile) => { onSession({ ...session, profile }); setDialog(null); refresh(); }} onClose={() => setDialog(null)} />}
      {dialog === "connect" && <ConnectDialog meta={meta} onClose={() => setDialog(null)} />}
      {dialog === "group" && <GroupDialog cart={cart} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ProfileDialog({ meta, session, onSaved, onClose }: { meta: Meta; session: Session; onSaved: (p: Profile) => void; onClose: () => void }) {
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
    <Dialog title="Your profile" onClose={onClose}>
      <form onSubmit={save}>
        <ProfileFields meta={meta} value={draft} onChange={setDraft} />
        <p className="muted">These rules apply everywhere, including orders from Claude, Cursor or any other assistant.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Save profile</button>
      </form>
    </Dialog>
  );
}

function ConnectDialog({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const create = () => api<{ token: string }>("POST", "/me/mcp-token", {}).then((r) => { setToken(r.token); setNote(null); }, (e) => setNote(e.message));
  const revoke = () => api("DELETE", "/me/mcp-token").then(() => { setToken(null); setNote("All assistants are disconnected."); }, (e) => setNote(e.message));
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url: meta.mcp_url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const desktop = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", meta.mcp_url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Connect an assistant" onClose={onClose}>
      <p>Order from Claude, Cursor or any assistant that speaks MCP. It gets the same tools as Genie and the same limits: your diet, your allergies, and no order without your yes.</p>
      <CopyRow label="Server address" value={meta.mcp_url} />
      {token ? (
        <>
          <CopyRow label="Your token. It is shown only once." value={token} />
          <CopyRow label="Cursor: .cursor/mcp.json" value={cursor} block />
          <CopyRow label="Claude Desktop: claude_desktop_config.json" value={desktop} block />
        </>
      ) : (
        <button className="primary" onClick={create}>Create token</button>
      )}
      {note && <p role="status">{note}</p>}
      <button className="quiet" onClick={revoke}>Disconnect all assistants</button>
    </Dialog>
  );
}

function GroupDialog({ cart, onClose }: { cart: Cart | null; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = Boolean(cart?.restaurant);
  useEffect(() => {
    if (ready) api<{ code: string }>("POST", "/groups", {}).then((r) => setCode(r.code), (e) => setError(e.message));
  }, [ready]);
  const stop = () => api("DELETE", "/groups").then(onClose, (e) => setError(e.message));
  return (
    <Dialog title="Group order" onClose={onClose}>
      {!ready && <p>Pick a restaurant first by adding one dish to your cart. Then share a link, and friends add theirs from the same menu.</p>}
      {code && (
        <>
          <p>Friends with this link can add dishes from {cart?.restaurant?.name} to your cart. They can't see your address and can't place the order. The link works for 3 hours.</p>
          <CopyRow label="Share this link" value={`${location.origin}/g/${code}`} />
          <button className="quiet" onClick={stop}>Stop sharing</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}
