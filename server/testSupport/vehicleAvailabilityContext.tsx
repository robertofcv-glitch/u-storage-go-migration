import React, { createContext, useContext, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

type Access = { company: { id: string; companyName: string; operatingTimezone: string }; membership: { id: string; role: string }; permissions: string[] };
type Value = { active: Access; companies: Access[]; can: (permission: string) => boolean; switchCompany: (id: string) => void };
const Context = createContext<Value | null>(null);
const accessFor = (id: string): Access => ({ company: { id, companyName: `Fixture ${id}`, operatingTimezone: "America/Mexico_City" }, membership: { id: `membership-${id}`, role: "owner" }, permissions: ["*"] });

export function VehicleAvailabilityFixture({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [activeId, setActiveId] = useState(() => sessionStorage.getItem("fixture-company") || "company-a");
  const active = accessFor(activeId);
  const companies = [accessFor("company-a"), accessFor("company-b")];
  const switchCompany = (id: string) => {
    void fetch("/__fixture/company", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then(() => { sessionStorage.setItem("fixture-company", id); setActiveId(id); });
  };
  return <Context.Provider value={{ active, companies, can: permission => active.permissions.includes("*") || active.permissions.includes(permission), switchCompany }}>
    <div className="flex flex-wrap gap-2 border-b bg-background p-2"><button className="max-w-full whitespace-normal" type="button" onClick={() => switchCompany("company-a")}>Fixture company A</button><button className="max-w-full whitespace-normal" type="button" onClick={() => switchCompany("company-b")}>Fixture company B</button><button type="button" onClick={() => void queryClient.invalidateQueries({ queryKey: ["partner-fleet"] })}>Refresh fixture fleet</button></div>
    {children}
  </Context.Provider>;
}

export function usePartnerCompany() {
  const value = useContext(Context);
  if (!value) throw new Error("Fixture provider missing");
  return value;
}

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-[#faf7f4]"><header className="border-b bg-white p-3 font-semibold">Synthetic persistent dashboard shell</header><main className="p-3 md:p-6">{children}</main></div>;
}
