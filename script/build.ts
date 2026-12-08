import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, copyFile, mkdir } from "fs/promises";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "@neondatabase/serverless",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
  // Keep the exact reviewed one-purpose repair with the server build as well
  // as at the repository root. Missing source must fail the build, not login.
  await copyFile("staff-signin-repair.sql", "dist/staff-signin-repair.sql");
  await copyFile("quote-saving-repair.sql", "dist/quote-saving-repair.sql");
  await copyFile("pre-quote-notifications.sql", "dist/pre-quote-notifications.sql");
  await mkdir("dist/manual-loss", { recursive: true });
  for (const file of ["0020_quote_finance.sql", "0079_manual_quote_loss.sql"])
    await copyFile(`migrations/${file}`, `dist/manual-loss/${file}`);
  await mkdir("dist/service-preparation", { recursive: true });
  await mkdir("dist/migrations/reviewed", { recursive: true });
  await copyFile("migrations/0101_service_surveys.sql", "dist/migrations/0101_service_surveys.sql");
  await copyFile("migrations/0096_scheduled_closure_correction.sql", "dist/migrations/0096_scheduled_closure_correction.sql");
  await copyFile("migrations/0098_claude_connector.sql", "dist/migrations/0098_claude_connector.sql");
  await copyFile("migrations/reviewed/quote_acquisition_guard.sql", "dist/migrations/reviewed/quote_acquisition_guard.sql");
  for (const file of ["0063_commercial_outcomes.sql", "0092_service_subsection_completion.sql",
    "0062_service_execution.sql", "0099_service_preparation_handoff.sql", "0101_service_physical_progression.sql"])
    await copyFile(`migrations/${file}`, `dist/service-preparation/${file}`);
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
