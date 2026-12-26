import type { ErrorRequestHandler, NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../domain/errors.js";
import type { AuthService } from "../services/auth.js";

export const SESSION_COOKIE = "twiggy_session";

export function bearerToken(req: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
  return match?.[1] ?? null;
}

export function sessionToken(req: Request): string | null {
  const cookie = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return bearerToken(req) ?? (cookie ? decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)) : null);
}

/** Sets res.locals.userId from the session cookie or any valid bearer token. */
export const requireUser = (auth: AuthService) => async (req: Request, res: Response, next: NextFunction) => {
  const token = sessionToken(req);
  const userId = token ? await auth.authenticate(token, ["session", "mcp"]) : null;
  if (!userId) throw new AppError("UNAUTHORIZED", "Log in first.");
  res.locals.userId = userId;
  next();
};

/** Cookies are SameSite=Lax. Demanding JSON on writes also forces a CORS preflight, which blocks cross-site forms. */
export function requireJson(req: Request, _res: Response, next: NextFunction) {
  if (["POST", "PUT", "PATCH"].includes(req.method) && !req.is("application/json")) {
    throw new AppError("INVALID_INPUT", "Send JSON with Content-Type: application/json.");
  }
  next();
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new AppError("INVALID_INPUT", `${issue.path.join(".") || "body"}: ${issue.message}`);
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof AppError) {
    res.status(err.httpStatus).json({ error: { code: err.code, message: err.message, ...err.details } });
    return;
  }
  if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large") {
    res.status(400).json({ error: { code: "INVALID_INPUT", message: "The request body is not valid JSON or is too large." } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong on our side." } });
};
