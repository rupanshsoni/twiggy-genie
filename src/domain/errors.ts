export type ErrorCode =
  | "ALLERGEN_CONFLICT" | "DIET_CONFLICT" | "RESTAURANT_CLOSED" | "OUT_OF_DELIVERY_AREA"
  | "CART_EMPTY" | "CART_RESTAURANT_CONFLICT" | "CART_CHANGED" | "QUANTITY_LIMIT"
  | "BUDGET_EXCEEDED" | "SECOND_CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_USED"
  | "NOT_CANCELLABLE" | "NOT_FOUND" | "INVALID_INPUT" | "UNAUTHORIZED" | "CONFLICT";

const HTTP_STATUS: Partial<Record<ErrorCode, number>> = {
  NOT_FOUND: 404, INVALID_INPUT: 400, UNAUTHORIZED: 401, CONFLICT: 409,
  CART_RESTAURANT_CONFLICT: 409, CART_CHANGED: 409, NOT_CANCELLABLE: 409, CONFIRMATION_USED: 409,
  SECOND_CONFIRMATION_REQUIRED: 409,
};

/** An expected refusal. The code is for programs, the message is safe to show to a person. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get httpStatus() {
    return HTTP_STATUS[this.code] ?? 422;
  }
}
