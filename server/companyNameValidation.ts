import type { RequestHandler } from "express";

export const validCompanyName = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** Omitted names are legitimate partial updates, even for historical bad data. */
export function validateCompanyName(field: "name" | "companyName", required = false): RequestHandler {
  return (req, res, next) => {
    if ((required || Object.prototype.hasOwnProperty.call(req.body || {}, field)) &&
        !validCompanyName(req.body?.[field])) {
      res.status(400).json({ message: "A nonblank company name is required" });
      return;
    }
    next();
  };
}

/** The database browser is also a reachable Mover write path. */
export const validateCompanyTableName: RequestHandler = (req, res, next) => {
  if (req.params.tableName !== "mover_profiles") return next();
  return validateCompanyName("companyName", req.method === "POST")(req, res, next);
};
