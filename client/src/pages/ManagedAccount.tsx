import { UserProfile } from "@clerk/react";
import { Redirect } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "react-i18next";

export default function ManagedAccount() {
  const { clerkSignedIn, isLoading } = useAuth();
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");

  if (isLoading) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#fbf9f6] p-6">
        <div className="w-full max-w-md space-y-3">
          <div className="h-5 w-44 animate-pulse rounded bg-[#eee5f0]" />
          <div className="h-56 animate-pulse rounded-2xl bg-[#eee5f0]" />
        </div>
      </main>
    );
  }

  if (!clerkSignedIn) return <Redirect to="/sign-in" />;

  return (
    <main className="min-h-[100dvh] bg-[#fbf9f6] px-4 py-10 sm:px-6">
      <div className="mx-auto mb-6 max-w-5xl">
        <a href="/" className="text-sm font-semibold text-[#4e2069] hover:underline">← U-Storage Go</a>
        <h1 className="mt-5 text-2xl font-bold text-[#24152e]">
          {isSpanish ? "Cuenta y verificación de correo" : "Account & email verification"}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d6075]">
          {isSpanish
            ? "Administra tu cuenta de Clerk y completa cualquier verificación de correo pendiente. Regresa a la aplicación e inténtalo de nuevo."
            : "Manage your Clerk account and complete any required email verification. Return to the app and retry once verification is complete."}
        </p>
      </div>
      <div className="mx-auto max-w-5xl">
        <UserProfile routing="path" path="/account" />
      </div>
    </main>
  );
}
