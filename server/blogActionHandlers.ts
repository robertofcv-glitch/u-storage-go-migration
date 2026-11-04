import type { Request, Response } from "express";
import { persistBlogRemoval } from "./db";
import { logEvent } from "./privateLogging";

export function blogActionHandler(command: "unpublish" | "delete") {
  return async (req: Request, res: Response) => {
    try {
      const post = await persistBlogRemoval(req, req.params.id, command);
      res.set("Cache-Control", "no-store").json(command === "delete" ? { success: true } : { post });
    } catch (error: any) {
      logEvent("blog.action_failed", { error }, "warn");
      const status = [400, 401, 403, 404].includes(error.status) ? error.status
        : (error.cause || error).code === "25006" ? 423 : 503;
      const code = status === 404 ? "BLOG_POST_NOT_FOUND" : status === 401 ? "BLOG_AUTH_REQUIRED"
        : status === 403 ? "BLOG_ACCESS_DENIED" : status === 423 ? "BLOG_READ_ONLY" : "BLOG_ACTION_FAILED";
      // Never send SQL, provider messages, credentials or article contents.
      res.status(status).json({ code, message: status === 404 ? "Artículo no encontrado. Actualiza la lista."
        : status === 401 ? "Inicia sesión de nuevo para continuar."
        : status === 403 ? "No tienes permiso para gestionar el blog."
        : "No se pudo guardar el cambio. Inténtalo de nuevo." });
    }
  };
}
