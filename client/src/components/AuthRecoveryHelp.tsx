/** Guidance only: Clerk owns verification, recovery codes, passwords and MFA. */
export function AuthRecoveryHelp({ isSpanish }: { isSpanish: boolean }) {
  return <details data-testid="auth-recovery-help" className="mx-6 mb-4 rounded-lg border border-[#d9d0df] p-3 text-sm text-[#4e2069]">
    <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
      {isSpanish ? "¿Olvidaste tu contraseña?" : "Forgot your password?"}
    </summary>
    <div className="mt-3 space-y-2 text-xs leading-relaxed text-[#6d6075]">
      <p>{isSpanish
        ? "Si tu cuenta usa contraseña, ingresa tu correo y continúa. En el paso de contraseña, selecciona «¿Olvidaste tu contraseña?» y sigue la verificación para elegir una nueva."
        : "If your account uses a password, enter your email and continue. On the password step, select “Forgot password?” and follow verification to choose a new one."}</p>
      <p>{isSpanish
        ? "Si tu cuenta ofrece acceso con código por correo, puedes usarlo para entrar sin contraseña. Ese código no cambia tu contraseña ni sustituye la verificación adicional que se solicite."
        : "If your account offers email-code sign-in, you can use it to enter without a password. That code does not change your password or replace any required additional verification."}</p>
      <p>{isSpanish
        ? "Si usas Google, recupera tu contraseña en Google. Este mismo acceso seguro está disponible para clientes, Movers y administradores; tus permisos no cambian."
        : "If you use Google, recover your password with Google. This same secure access is available to customers, Movers and administrators; your permissions do not change."}</p>
    </div>
  </details>;
}
