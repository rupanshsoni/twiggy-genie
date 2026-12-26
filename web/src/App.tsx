import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type Card, type Cart, type Meta, ORDER_STAGES, type Order, type Profile, type Suggestions, type User, api } from "./api";
import { Composer, VoiceSettings } from "./Composer";
import { ConnectDialog, GroupDialog, LogDialog, MenuDialog, ProfileDialog } from "./Dialogs";
import { useGenie } from "./genie";
import { Icon, limitText, rulesText } from "./parts";
import { type Serving, Table, Thali } from "./Plate";
import { Side } from "./Side";
import { Talk } from "./Talk";
import { Welcome } from "./Welcome";

export interface Session { user: User; profile: Profile }
type Open = "profile" | "connect" | "group" | "log" | "menu" | null;

const STAGE_NAMES = ["Placed", "Accepted", "Being cooked", "On the way", "Delivered"];
const isActive = (order: Order | null) => Boolean(order && !["DELIVERED", "CANCELLED"].includes(order.status));
const newsAbout = (status: string, restaurant: string) => ({
  ACCEPTED: `${restaurant} accepted your order.`, PREPARING: `${restaurant} is cooking your food.`, OUT_FOR_DELIVERY: "Your food is on the way.",
  DELIVERED: "Delivered. Your food is at the door.", CANCELLED: `The order from ${restaurant} is cancelled.`,
})[status];

/** Lines of the same dish, added by different friends, are one serving on the plate. */
function servingsOf(items: Array<{ dish_id: string; name: string; quantity: number }>): Serving[] {
  const found = new Map<string, Serving>();
  for (const i of items) {
    const same = found.get(i.dish_id);
    if (same) same.quantity += i.quantity;
    else found.set(i.dish_id, { id: i.dish_id, name: i.name, quantity: i.quantity });
  }
  return [...found.values()];
}

export function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Meta>("GET", "/meta").then(setMeta, (e) => setError(e.message));
    api<Session>("GET", "/me").then(setSession, (e) => (e instanceof ApiError && e.status === 401 ? setSession(null) : setError(e.message)));
  }, []);

  if (error) return <main className="center"><p role="alert">{error}</p><button className="prime" onClick={() => location.reload()}>Try again</button></main>;
  if (!meta || session === undefined) return <main className="center"><p>Setting the table…</p></main>;
  if (!session) return <Welcome meta={meta} onSession={setSession} />;
  return <Home meta={meta} session={session} onSession={setSession} />;
}

function Home({ meta, session, onSession }: { meta: Meta; session: Session; onSession: (s: Session | null) => void }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [tracking, setTracking] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { profile } = session;

  const refresh = useCallback(async () => {
    const [nextCart, orders] = await Promise.all([api<Cart>("GET", "/cart").catch(() => null), api<{ orders: Order[] }>("GET", "/orders").catch(() => null)]);
    if (nextCart) setCart(nextCart);
    if (orders) setOrder(orders.orders[0] ?? null);
    return { cart: nextCart, order: orders?.orders[0] ?? null };
  }, []);

  // Genie's cards change the table straight away, without waiting for the next refresh.
  const onCard = useCallback((card: Card) => {
    if (card.type === "order") {
      setOrder(card.order);
      setTracking(true);
    } else setTracking(false);
    if (card.type === "preview") setCart(card.preview.cart);
  }, []);
  const genie = useGenie(onCard);
  const { note } = genie;
  /** The reply that was on screen when the user last changed the plate by hand. Its question no longer fits the plate. */
  const [outdated, setOutdated] = useState<number | null>(null);
  const touched = () => setOutdated(genie.messages.at(-1)?.id ?? null);

  useEffect(() => {
    void refresh().then((now) => setTracking(isActive(now.order) && !now.cart?.item_count));
    const stream = new EventSource("/api/events");
    stream.onmessage = (message) => {
      const event = JSON.parse(message.data);
      const news = event.type === "order" && newsAbout(event.status, event.restaurant);
      if (news) note(news);
      if (event.status === "CANCELLED") setTracking(false);
      void refresh(); // Also runs on "ready", so a reconnect picks up whatever was missed.
    };
    return () => stream.close();
  }, [refresh, note]);
  useEffect(() => {
    api<Suggestions>("GET", "/suggestions").then(setSuggestions, () => {});
  }, [profile]);

  /** Runs a change the user made by hand. The server checks every rule again. */
  const change = (request: Promise<unknown>) => {
    setFailed(null);
    touched();
    void request.catch((e: Error) => setFailed(e.message)).then(refresh);
  };
  const logOut = async () => {
    await api("POST", "/auth/logout", {}).catch(() => {});
    onSession(null);
  };

  const shownOrder = tracking ? order : null;
  const stage = Math.max(0, ORDER_STAGES.indexOf(shownOrder?.status ?? ""));
  const servings = servingsOf(shownOrder?.items ?? cart?.items ?? []);
  const close = () => setOpen(null);

  return (
    <>
      <Table
        phase={shownOrder ? "tracking" : "plate"} stage={stage}
        header={(
          <nav className="acts">
            {!tracking && isActive(order) && <button onClick={() => setTracking(true)}><Icon name="track" /><span>Track order</span></button>}
            <button onClick={() => setOpen("group")}><Icon name="group" /><span>Group order</span></button>
            <button onClick={() => setOpen("connect")}><Icon name="plug" /><span>Connect an assistant</span></button>
            <button onClick={() => setOpen("profile")}><Icon name="person" /><span>Profile</span></button>
          </nav>
        )}
        route={shownOrder && (
          <ol className="route" aria-label="Order progress">
            {STAGE_NAMES.map((name, i) => <li key={name} style={{ "--i": i } as React.CSSProperties} className={`${i <= stage ? "done" : ""} ${i === stage ? "now" : ""}`} aria-current={i === stage ? "step" : undefined}><span>{name}</span></li>)}
          </ol>
        )}
        plate={(
          <Thali
            servings={servings} rules={rulesText(profile.diet, profile.allergens)} limit={limitText(profile.budget)}
            onWell={shownOrder ? undefined : () => setOpen("menu")} onMain={shownOrder ? undefined : () => input.current?.focus()}
          />
        )}
        footer={<><VoiceSettings genie={genie} /><Composer genie={genie} input={input} /></>}
      >
        <div className="talk">
          <Talk genie={genie} cart={cart} order={shownOrder} onLog={() => setOpen("log")} />
          <Side
            genie={genie} cart={cart} order={shownOrder} suggestions={suggestions} failed={failed} outdated={outdated}
            onQuantity={(id, quantity) => change(api("PUT", `/cart/items/${id}`, { quantity }))}
            onClear={() => change(api("DELETE", "/cart"))}
            onCancel={(id) => change(api("POST", `/orders/${id}/cancel`, {}))}
            onNew={() => { setTracking(false); input.current?.focus(); }}
          />
        </div>
      </Table>
      {open === "profile" && <ProfileDialog meta={meta} session={session} onLogOut={logOut} onSaved={(saved) => { onSession({ ...session, profile: saved }); close(); void refresh(); }} onClose={close} />}
      {open === "connect" && <ConnectDialog meta={meta} onClose={close} />}
      {open === "group" && <GroupDialog cart={cart} onClose={close} />}
      {open === "log" && <LogDialog messages={genie.messages} onClose={close} />}
      {open === "menu" && cart?.restaurant && <MenuDialog cart={cart} onChange={() => { touched(); return refresh(); }} onClose={close} />}
    </>
  );
}
