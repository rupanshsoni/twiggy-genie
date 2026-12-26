import { type Cart, type CartItem, type Order, type Preview, type Suggestions, rupees } from "./api";
import type { Genie } from "./genie";
import { FoodMark, Spice, spiceLabel } from "./parts";
import { DishPicture } from "./Plate";

/** A preview is only good for the exact plate it was made for. */
const samePlate = (preview: Preview, cart: Cart) => {
  const key = (items: CartItem[]) => items.map((i) => `${i.dish_id}:${i.added_by}:${i.quantity}`).sort().join();
  return key(preview.cart.items) === key(cart.items);
};
/** The API sets a dish's total quantity, which can be spread over several friends in a group order. */
const totalOf = (cart: Cart, dishId: string) => cart.items.filter((i) => i.dish_id === dishId).reduce((n, i) => n + i.quantity, 0);

interface Props {
  genie: Genie; cart: Cart | null; order: Order | null; suggestions: Suggestions | null; failed: string | null; outdated: number | null;
  onQuantity: (dishId: string, quantity: number) => void; onClear: () => void; onCancel: (orderId: string) => void; onNew: () => void;
}

/** What is on the plate, what it costs, and the one button that matters now. */
export function Side({ genie, cart, order, suggestions, failed, outdated, onQuantity, onClear, onCancel, onNew }: Props) {
  const { messages, busy, send } = genie;
  const problem = failed && <p className="problem" role="alert">{failed}</p>;

  if (order) {
    return (
      <section className="side" aria-label="Your order">
        <div><b>{order.order_id}</b><p className="meta">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} from {order.restaurant.name}</p></div>
        <div><b>{order.status === "DELIVERED" ? "Delivered to" : `About ${order.eta_minutes} min, to`}</b><p className="meta">{order.delivery_address}</p></div>
        <div className="bill"><b>{rupees(order.total)}</b></div>
        {problem}
        <div className="ends">
          {order.can_cancel && <button type="button" className="later" onClick={() => onCancel(order.order_id)}>Cancel order</button>}
          <button type="button" className={order.status === "DELIVERED" ? "yes" : "later"} onClick={onNew}>Start a new plate</button>
        </div>
      </section>
    );
  }

  const reply = messages.findLast((m) => m.role === "assistant");
  const options = reply?.cards.findLast((c) => c.type === "options");
  const preview = reply?.cards.findLast((c) => c.type === "preview");
  const filled = Boolean(cart?.item_count);
  const optionList = options?.type === "options" && (
    <>
      <h2 className="sub">{filled ? "Or have this instead" : "These fit your rules"}</h2>
      {options.options.map((o, i) => (
        <button key={o.dish_id} type="button" className="opt" disabled={busy} onClick={() => send(String(i + 1), { shown: `${o.name} from ${o.restaurant}` })}>
          <DishPicture name={o.name} />
          <span><b>{o.name}</b><span className="d">{rupees(o.price)}, {o.eta_minutes} min, {spiceLabel(o.spice_level)}</span><span className="d">{o.restaurant}, rated {o.rating}</span>{o.veg_type && <FoodMark type={o.veg_type} />}</span>
        </button>
      ))}
    </>
  );

  if (!cart || !filled) {
    return (
      <section className="side" aria-label="Ideas">
        {problem}
        {optionList || (suggestions && (
          <>
            <h2 className="sub">{suggestions.title}</h2>
            {suggestions.usual && (
              <button type="button" className="opt" disabled={busy} onClick={() => send("My usual please")}>
                <DishPicture name={suggestions.usual.dishes[0]!.name} /><span><b>Your usual</b><span className="d">{suggestions.usual.dishes.map((d) => d.name).join(", ")} from {suggestions.usual.restaurant.name}</span></span>
              </button>
            )}
            {suggestions.picks.map((p) => (
              <button key={p.dish_id} type="button" className="opt" disabled={busy} onClick={() => send(p.prompt)}>
                <DishPicture name={p.dish} /><span><b>{p.dish}</b><span className="d">{rupees(p.price)}, {p.eta_minutes} min</span><span className="d">{p.restaurant}</span></span>
              </button>
            ))}
          </>
        ))}
      </section>
    );
  }

  const settled = !busy && !reply?.live;
  const ready = settled && preview?.type === "preview" && samePlate(preview.preview, cart);
  // Above a stated limit, or a big order: Genie asks again in words and waits for another yes.
  const asksAgain = settled && !preview && messages.at(-1) === reply && reply?.id !== outdated && /say yes again|shall i go above it/i.test(reply?.text ?? "");
  const only = cart.items.length === 1 ? cart.items[0]! : null;
  const left = cart.budget === null ? null : cart.budget - cart.total;
  const stepper = (item: CartItem) => (
    <span className="stepper">
      <button type="button" disabled={busy} aria-label={`One less ${item.name}`} onClick={() => onQuantity(item.dish_id, totalOf(cart, item.dish_id) - 1)}>−</button>
      <b>{item.quantity}</b>
      <button type="button" disabled={busy} aria-label={`One more ${item.name}`} onClick={() => onQuantity(item.dish_id, totalOf(cart, item.dish_id) + 1)}>+</button>
    </span>
  );
  return (
    <section className="side" aria-label="Your plate">
      {only ? (
        <>
          <FoodMark type={only.veg_type} />
          <h2 className="dish">{only.name}</h2>
          <p className="meta">{cart.restaurant!.name}</p>
          <p className="meta">About {cart.eta_minutes} min{only.quantity > 1 && `, ${rupees(only.unit_price)} each`}{only.added_by && `, added by ${only.added_by}`}</p>
          <Spice level={only.spice_level} />
          <div className="serv"><span>Servings</span>{stepper(only)}</div>
        </>
      ) : (
        <>
          <h2 className="dish">{cart.restaurant!.name}</h2>
          <p className="meta">About {cart.eta_minutes} min</p>
          <ul className="lines">
            {cart.items.map((item) => (
              <li key={item.dish_id + item.added_by}>
                <div><FoodMark type={item.veg_type} short /><b>{item.name}</b></div>
                <span className="meta">{rupees(item.line_total)}{item.added_by && `, for ${item.added_by}`}</span>{stepper(item)}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="bill">
        <b>{rupees(cart.total)}</b>
        {left !== null && (left < 0 ? <span className="over">{rupees(-left)} over your {rupees(cart.budget!)} budget</span> : <span>{rupees(left)} left of {rupees(cart.budget!)}</span>)}
      </div>
      {problem}
      <div className="confirm">
        <span className="ct">{rupees(cart.total)}</span>
        {ready || asksAgain ? (
          <>
            <button type="button" className="yes" onClick={() => send("Yes")}>{ready || !/go above/i.test(reply!.text) ? "Yes, order it" : "Yes, go above it"}</button>
            <button type="button" className="later" onClick={() => send("No")}>Not now</button>
          </>
        ) : (
          <>
            <button type="button" className="yes" disabled={busy} onClick={() => send("checkout", { shown: "Review my order" })}>{busy ? "One moment…" : "Review order"}</button>
            <button type="button" className="later" disabled={busy} onClick={onClear}>Clear</button>
          </>
        )}
      </div>
      {ready && <p className="meta to">To {preview.preview.delivery_address}</p>}
      {optionList}
    </section>
  );
}
