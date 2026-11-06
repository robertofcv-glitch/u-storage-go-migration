/** API codes only: never display a raw server/SQL response in the dashboard. */
export async function blogActionError(response: Response, spanish: boolean): Promise<Error> {
  const body = await response.json().catch(() => ({}));
  const code = body.code;
  const message = response.status === 401 || code === "BLOG_AUTH_REQUIRED"
    ? (spanish ? "Tu sesión terminó. Inicia sesión de nuevo." : "Your session ended. Sign in again.")
    : response.status === 403 || code === "BLOG_ACCESS_DENIED"
    ? (spanish ? "No tienes permiso para gestionar el blog." : "You do not have permission to manage the blog.")
    : response.status === 404 || code === "BLOG_POST_NOT_FOUND"
    ? (spanish ? "El artículo ya no existe. Actualiza la lista." : "This post no longer exists. Refresh the list.")
    : response.status === 423 || code === "BLOG_READ_ONLY"
    ? (spanish ? "La base de datos no acepta cambios en este momento. No se guardó nada; inténtalo de nuevo en unos minutos." : "The database is not accepting changes right now. Nothing was saved; try again in a few minutes.")
    : (spanish ? "No se pudo guardar el cambio. Inténtalo de nuevo." : "Could not save the change. Please try again.");
  return new Error(message);
}
