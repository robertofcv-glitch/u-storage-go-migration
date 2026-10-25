import type { ReactNode } from "react";

export function DashboardLayout({ children }: { children: ReactNode }) {
  return <main data-testid="operational-fixture-layout">{children}</main>;
}
