import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";

// Convert reproducible local browser evidence into a compact committed matrix.
// Screenshots and verbose traces remain ignored generated output, not Git assets.
const root = "generated-artifacts/mobile";
const directories = (await readdir(root)).sort();
const records = [];
for (const dir of directories.filter(name => /^(final-|public-final-)/.test(name))) {
  for (const name of (await readdir(`${root}/${dir}`)).filter(name => name.endsWith(".json"))) {
    const data = JSON.parse(await readFile(`${root}/${dir}/${name}`, "utf8"));
    records.push(...data.rows.map(row => ({ ...row, evidence: `${root}/${dir}/${name}` })));
  }
}
// Full sweeps remain available, including the original findings. A later
// targeted repair run supersedes only matching role/language/route/width rows.
const latest = new Map(records.map(row => [[row.role, row.language, row.href, row.width].join("|"), row]));
records.splice(0, records.length, ...latest.values());
const source = await readFile("client/src/App.tsx", "utf8");
const routes = [...new Set([...source.matchAll(/<Route path="([^"]+)"/g)].map(match => match[1]))];
const markdown = [
  "# Mobile route audit matrix",
  "",
  "Generated with `node scripts/report-mobile-audit.mjs` from compiled-app Chromium browser checks. Full sweeps and later targeted repairs are combined by role/language/route/width; raw earlier findings are retained. This matrix distinguishes route/layout evidence from the deeper interaction checks described in mobile-optimization.md. No real iOS/Android hardware or provider authentication is implied.",
  "",
  "Widths: 320, 360, 390, 430, 768, 820, 1024, 1280, 1440 CSS px; 820 uses a short 390px landscape viewport. Per-route JSON records include language, role, width, document width and off-screen elements. Local data tables/boards may scroll; global overflow clipping is not accepted.",
  "",
  "| Route | Audience | Layout evidence / blocker |",
  "| --- | --- | --- |",
];
for (const route of routes) {
  const dynamic = route.includes(":") && !route.includes("*");
  const matcher = dynamic ? new RegExp(`^${route.replace(/:[^/]+/g, "[^/]+")}$`) : null;
  const rows = records.filter(row => row.href === route || matcher?.test(row.href));
  const audience = route.startsWith("/admin/dashboard") ? "Admin; restricted staff retain permission gates"
    : route.startsWith("/mover/dashboard") ? "Socio / Mover" : route.startsWith("/dashboard") ? "Client Personal / Empresa"
    : "Public / invitation / identity";
  const widths = [...new Set(rows.map(row => row.width))].sort((a, b) => a - b).join(", ");
  const languages = [...new Set(rows.map(row => row.language))].join("/");
  let evidence;
  if (rows.length) {
    const failed = rows.filter(row => row.result !== "pass");
    evidence = `${rows.length} rendered checks (${languages}; ${widths}); ${failed.length ? `${failed.length} findings — see JSON and review report` : "no document/control overflow detected"}.${dynamic ? " Synthetic parameter values only; not live identity/token verification." : ""} \`${rows[0].evidence}\``;
  } else if (route.includes(":") || route.includes("*")) {
    evidence = "Parameterized route: see role/state interaction suites in mobile-optimization.md; real provider/token/identity content requires approved session. Not counted as a rendered layout sweep.";
  } else if (/\/(users|movers|admins)$|\/(login|reset-password|admin)$/.test(route)) {
    evidence = "Compatibility redirect, not an independent screen; canonical destination covered. No separate rendered-state claim.";
  } else if (/\/(presentation|pitch|iframe|u-storage)/.test(route)) {
    evidence = "Presentation/host demo retained; not an enabled dashboard section. Source reviewed only, not counted as mobile workflow verification.";
  } else {
    evidence = "Not independently exercised in route sweep; source reviewed. See role/state suites and explicit verification limits; no all-states claim.";
  }
  markdown.push(`| \`${route}\` | ${audience} | ${evidence} |`);
}
markdown.push("| `/QR` (case-insensitive, optional trailing slash) | Printed public QR | Included as `/QR` in public sweep; pre-launch page and navigation boundary preserved. |");
markdown.push("", `Rendered route/role/viewport/language records: **${records.length}**. Distinct exact routes: **${new Set(records.map(row => row.href)).size}**. This count is layout coverage, not a count of tested workflows.`, "");
await mkdir("docs", { recursive: true });
await writeFile("docs/mobile-audit-matrix.md", markdown.join("\n"));
console.log(`Recorded ${records.length} checks for ${routes.length} route patterns.`);
