import { useState } from "react";
import { type Cart, type Order, api, rupees } from "./api";
import { FoodMark, Spice } from "./parts";

const STAGES: Array<[string, string]> = [
  ["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Being cooked"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"],
];
export const stageLabel = (status: string) => STAGES.find(([key]) => key === status)?.[1] ?? "Cancelled";

export function OrderTracker({ order, onChange }: { order: Order; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const at = STAGES.findIndex(([key]) => key === order.status);
  const cancel = () => api("POST", `/orders/${order.order_id}/cancel`, {}).then(onChange, (e) => setError(e.message));
  return (
    <section className="tracker" aria-label="Latest order">
      <h2>{order.status === "CANCELLED" ? "Order cancelled" : order.status === "DELIVERED" ? "Delivered" : "Your order"}</h2>
      <p className="muted">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} from {order.restaurant.name}, {rupees(order.total)}</p>
      {at >= 0 && (
        <ol>
          {STAGES.map(([key, label], i) => (
            <li key={key} className={i < at || order.status === "DELIVERED" ? "past" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>{label}</li>
          ))}
        </ol>
      )}
      {order.can_cancel && <button className="quiet" onClick={cancel}>Cancel order</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export function CartPanel({ cart, order, open, onClose, onChange, onCheckout }: {
  cart: Cart | null; order: Order | null; open: boolean; onClose: () => void; onChange: () => void; onCheckout: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const setQuantity = (dishId: string, quantity: number) => {
    setError(null);
    api("PUT", `/cart/items/${dishId}`, { quantity }).then(onChange, (e) => setError(e.message));
  };
  return (
    <aside className={open ? "cart open" : "cart"} aria-label="Cart">
      <button className="quiet cart-close" onClick={onClose}>Close</button>
      <section>
        <h2>Cart</h2>
        {!cart?.item_count ? (
          <p className="muted">Nothing here yet. Tell Genie what you feel like and it shows up here.</p>
        ) : (
          <>
            <p className="muted">{cart.restaurant!.name}, about {cart.eta_minutes} min</p>
            <ul className="lines">
              {cart.items.map((item) => (
                <li key={item.dish_id + item.added_by}>
                  <FoodMark type={item.veg_type} />
                  <div>
                    <strong>{item.name}</strong>
                    <small>{rupees(item.unit_price)}, <Spice level={item.spice_level} />{item.added_by && `, added by ${item.added_by}`}</small>
                  </div>
                  <div className="stepper">
                    <button aria-label={`One less ${item.name}`} onClick={() => setQuantity(item.dish_id, totalOf(cart, item.dish_id) - 1)}>−</button>
                    <span>{item.quantity}</span>
                    <button aria-label={`One more ${item.name}`} onClick={() => setQuantity(item.dish_id, totalOf(cart, item.dish_id) + 1)}>+</button>
                  </div>
                  <span className="amount">{rupees(item.line_total)}</span>
                </li>
              ))}
            </ul>
            <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
            {cart.over_budget && <p className="warn">Above your {rupees(cart.budget!)} budget. Genie will ask twice.</p>}
            <button className="primary" onClick={onCheckout}>Review order</button>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      {order && <OrderTracker order={order} onChange={onChange} />}
    </aside>
  );
}

/** The API sets a dish's total quantity, which can be spread over several friends in a group order. */
const totalOf = (cart: Cart, dishId: string) => cart.items.filter((i) => i.dish_id === dishId).reduce((n, i) => n + i.quantity, 0);
