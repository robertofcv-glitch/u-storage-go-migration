import { Router } from "express";
import { z } from "zod";
import { getCallerUserId, requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { db } from "./db";
import { moverProfiles, users } from "@shared/schema";
import { asc, eq } from "drizzle-orm";
import { readMoverFinance, MoverFinanceError } from "./services/moverFinance";
import { moverFinanceCsv } from "@shared/moverFinance";

export function registerMoverFinanceRouter() {
  const router = Router();
  const path = "/admin/operations/partners/:id/finance";
  const activeAccount = async (req: any, res: any, next: any) => {
    try {
      const [account] = await db.select({ active: users.isActive }).from(users).where(eq(users.id, getCallerUserId(req)!));
      if (account?.active !== true) return res.status(403).json({ message: "Active finance account required" });
      next();
    } catch (error) { next(error); }
  };
  const secure = [requireAdmin, requirePlatformPermission("module:payments"), activeAccount];
  router.get("/admin/mover-finance/companies", ...secure, async (_req, res, next) => {
    try {
      res.set("Cache-Control", "no-store").json({ companies: await db.select({
        id: moverProfiles.id, companyName: moverProfiles.companyName, internal: moverProfiles.isInternal,
      }).from(moverProfiles).orderBy(asc(moverProfiles.companyName), asc(moverProfiles.id)) });
    } catch (error) { next(error); }
  });
  router.use(path, ...secure, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const read = async (req: any, res: any, next: any, kind: "view" | "export" | "source") => {
    try {
      const view = await readMoverFinance(req.params.id, req.query);
      if (kind === "export") return res.type("text/csv").attachment("mover-finance.csv").send(moverFinanceCsv(view));
      if (kind === "source") {
        const row = view.rows.find(row => row.id === req.params.rowId);
        return row ? res.json({ row }) : res.status(404).json({ message: "Company source record not found" });
      }
      res.json(view);
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid finance filters" });
      if (error instanceof MoverFinanceError) return res.status(error.status).json({ message: error.message });
      next(error);
    }
  };
  router.get(path, (req, res, next) => read(req, res, next, "view"));
  router.get(path + "/export", (req, res, next) => read(req, res, next, "export"));
  router.get(path + "/sources/:rowId", (req, res, next) => read(req, res, next, "source"));
  router.all(path, (_req, res) => res.status(405).json({ message: "Mover finance is read-only" }));
  return router;
}
