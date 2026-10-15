export type DashboardRole = "client" | "mover" | "admin";

/** Group navigation destinations only; never change the user's actual grants. */
export function getDashboardRoles(roles: readonly string[]): DashboardRole[] {
  return [...new Set(roles.map((role): DashboardRole =>
    role === "client" || role === "mover" ? role : "admin",
  ))];
}
