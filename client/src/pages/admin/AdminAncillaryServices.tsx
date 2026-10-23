import { useTranslation } from "react-i18next";
import { AdminAncillaryServices as CatalogEditor } from "@/components/admin/AncillaryServices";

// The admin router owns the persistent dashboard shell and Settings-module guard.
export default function AdminAncillaryServices() {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language.startsWith("es");
  return <div className="flex flex-col gap-4 lg:gap-6">
    <h1 className="text-2xl font-bold tracking-tight text-foreground">
      {isSpanish ? "Servicios adicionales" : "Add-on services"}
    </h1>
    <CatalogEditor isSpanish={isSpanish} />
  </div>;
}
