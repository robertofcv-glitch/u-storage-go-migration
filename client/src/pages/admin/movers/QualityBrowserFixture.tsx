import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QualitySection } from "./QualitySection";
import { ActivitySection } from "./ActivitySection";
import "@/index.css";

declare global {
  interface Window { setMoverQualityFixture: (id: string, scope: string, section?: "quality" | "activity") => void }
}

function Fixture() {
  const [context, setContext] = useState({ id: "a", scope: "fixture-a", section: "quality" });
  window.setMoverQualityFixture = (id, scope, section = "quality") => setContext({ id, scope, section });
  return context.section === "activity"
    ? <ActivitySection key={`${context.id}:${context.scope}:activity`} id={context.id} scope={context.scope}/>
    : <QualitySection key={`${context.id}:${context.scope}`} id={context.id} scope={context.scope}/>;
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
export function QualityBrowserFixture() {
  return <QueryClientProvider client={client}><div className="workspace-page"><Fixture/></div></QueryClientProvider>;
}
