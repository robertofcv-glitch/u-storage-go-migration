import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { reconcileAdminWorkspaceLayout } from "@shared/adminWorkspaces";

const provider = `
import React from "react";
export function useAuth(){return {isLoaded:true,isSignedIn:true,sessionId:"fixture-session"}}
export function useClerk(){return {signOut:async()=>{},openUserProfile:()=>{}}}
export function ClerkProvider({children}){return children}
export const SignIn=()=>React.createElement("div",null,"Synthetic sign in");
export const SignUp=SignIn, UserProfile=SignIn, AuthenticateWithRedirectCallback=SignIn;
export function useSignIn(){return {isLoaded:true}}
export function publishableKeyFromHost(){return "pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ"}
`;
test("real blog controls protect pending/cancelled operations, show retryable bilingual errors and never resurrect sample articles", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "blog-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/blogBrowser.tsx");
  const vite = await (await import("vite")).createServer({ cacheDir: path.join(directory, "vite"),
    define: { "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    optimizeDeps: { entries: [entry] }, server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "blog-synthetic-provider", enforce: "pre",
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0blog-clerk"; },
      load(id) {
        if (id === "\0blog-clerk") return provider;
        if (id.endsWith("/components/ClaraFloatingChat.tsx")) return "export function ClaraFloatingChat(){return null}";
        if (id.endsWith("/components/AnalyticsScripts.tsx")) return "export function AnalyticsScripts(){return null}";
      },
      transform(code, id) {
        if (id.endsWith("/components/SessionQueries.tsx")) return code.replace(
          "const [{ client, generation }, setCache] = useState(() => ({ client: createQueryClient(), generation: 0 }));",
          "const [{ client, generation }, setCache] = useState(() => ({ client: createQueryClient(), generation: 0 })); window.blogFixtureQueries = client;");
      },
    }],
  });
  app.use(vite.middlewares);
  app.use(async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`)));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage(); page.setDefaultTimeout(18000);
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const fixture = { id: "blog-fixture", slug: "tips-mudanza-exitosa", titleEs: "Artículo controlado", titleEn: "Controlled article",
    contentEs: "Contenido controlado", contentEn: "Controlled content", author: "Fixture", status: "published",
    estimatedReadMinutes: 5, createdAt: "2026-11-01T12:00:00Z", publishedAt: "2026-11-01T12:00:00Z" };
  let posts = [{ ...fixture }], failure = "", publicFailure = false, delay = false;
  let deletes = 0, unpublishes = 0, publishes = 0, edits = 0;
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const pathname = url.pathname;
    let data: unknown = {};
    if (pathname === "/api/impersonate/current") data = { user: { id: "local-marketing", email: "synthetic@example.test", fullName: "Synthetic Marketing",
      roles: [{ role: "admin" }], platformRoles: ["fixture_marketing"], effectivePermissions: ["module:marketing", "action:marketing:manage"], activePlatformRole: "fixture_marketing" }, isImpersonated: false };
    else if (pathname === "/api/admin/workspace-layout") data = { layout: reconcileAdminWorkspaceLayout([]) };
    else if (pathname === "/api/admin/blog/posts" && method === "GET") data = { posts };
    else if (pathname.startsWith("/api/admin/blog/posts/")) {
      if (method === "DELETE") deletes++;
      else if (pathname.endsWith("/unpublish")) unpublishes++;
      else if (pathname.endsWith("/publish")) publishes++;
      else if (method === "PUT") edits++;
      if (delay) await new Promise(resolve => setTimeout(resolve, 700));
      if (failure === "network") return route.abort();
      if (failure === "nonjson") return route.fulfill({ status: 502, contentType: "text/html", body: "<html>private gateway detail</html>" });
      if (failure) return route.fulfill({ status: Number(failure), json: { code: Number(failure) === 423 ? "BLOG_READ_ONLY" : "BLOG_ACTION_FAILED", message: "private SQL details" } });
      if (method === "DELETE") { posts = []; data = { success: true }; }
      else {
        if (pathname.endsWith("/unpublish")) posts[0].status = "draft";
        else if (pathname.endsWith("/publish")) posts[0].status = "published";
        else if (method === "PUT") Object.assign(posts[0], route.request().postDataJSON());
        data = { post: posts[0] };
      }
    } else if (pathname === "/api/blog/posts") {
      if (delay) await new Promise(resolve => setTimeout(resolve, 700));
      if (publicFailure) return route.fulfill({ status: 503, json: {} });
      data = { posts: posts.filter(post => post.status === "published") };
    } else if (pathname.startsWith("/api/blog/posts/")) {
      if (delay) await new Promise(resolve => setTimeout(resolve, 700));
      if (publicFailure) return route.fulfill({ status: 503, json: {} });
      const post = posts.find(post => post.slug === pathname.split("/").at(-1) && post.status === "published");
      if (!post) return route.fulfill({ status: 404, json: {} });
      data = { post };
    } else if (pathname === "/api/partner/companies" || pathname === "/api/client/companies") data = { companies: [], activeCompanyId: null };
    return route.fulfill({ json: data });
  });
  const admin = "/admin/dashboard/blog";
  const navigate = async (pathname: string) => page.evaluate(pathname => history.pushState(null, "", pathname + location.search), pathname);
  const row = () => page.getByTestId("blog-post-blog-fixture");
  const unpublish = () => page.getByTestId("button-unpublish-blog-fixture");
  const openDelete = () => page.getByTestId("button-delete-blog-fixture").click();
  const confirmDelete = () => page.getByTestId("button-confirm-delete");
  try {
    delay = true;
    await page.goto(origin + "/blog?lang=es");
    await page.getByLabel("Cargando artículos").waitFor();
    await page.getByTestId("card-article-blog-fixture").waitFor(); delay = false;
    await page.getByTestId("card-article-blog-fixture").click();
    await page.getByRole("heading", { name: fixture.titleEs, exact: true }).waitFor();
    // Preserve the same application/query client across public/admin navigation.
    await navigate(admin);
    await row().waitFor();
    await openDelete();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    assert.equal(deletes, 0);
    assert.equal(posts.length, 1);
    failure = "423";
    await unpublish().click();
    await page.getByText("No se pudo despublicar", { exact: true }).first().waitFor();
    await page.getByText("La base de datos no acepta cambios en este momento. No se guardó nada; inténtalo de nuevo en unos minutos.", { exact: true }).first().waitFor();
    await row().getByText("Publicado", { exact: true }).waitFor();
    await unpublish().waitFor({ state: "visible" });
    assert.equal(await unpublish().isEnabled(), true);
    // Seed inactive public caches to verify both the list and slug are retired.
    await page.evaluate(post => {
      const queries = (window as any).blogFixtureQueries;
      queries.setQueryData(["/api/blog/posts"], { posts: [post] });
      queries.setQueryData(["/api/blog/posts", post.slug], { post });
    }, fixture);
    const before = unpublishes; failure = ""; delay = true;
    await unpublish().evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    assert.equal(await unpublish().isDisabled(), true);
    assert.equal(await page.getByTestId("button-delete-blog-fixture").isDisabled(), true);
    await row().getByText("Borrador", { exact: true }).waitFor(); delay = false;
    assert.equal(unpublishes, before + 1);
    await page.waitForFunction(() => {
      const q = (window as any).blogFixtureQueries;
      const list = q.getQueryState(["/api/blog/posts"]);
      const article = q.getQueryState(["/api/blog/posts", "tips-mudanza-exitosa"]);
      return (!list || list.data?.posts.length === 0) &&
        (!article || article.error || article.data?.post === null);
    });
    await page.reload(); await row().getByText("Borrador", { exact: true }).waitFor();
    await navigate("/blog");
    await page.getByText("No hay artículos publicados.", { exact: true }).waitFor();
    assert.equal(await page.locator('[data-testid^="card-article-"]').count(), 0);
    await navigate("/blog/tips-mudanza-exitosa");
    await page.getByRole("heading", { name: "Artículo no encontrado", exact: true }).waitFor();
    await navigate(admin); await row().waitFor();
    // Existing publish and edit controls remain intact.
    await page.getByTestId("button-publish-blog-fixture").click();
    await row().getByText("Publicado", { exact: true }).waitFor(); assert.equal(publishes, 1);
    await page.getByTestId("button-edit-blog-fixture").click();
    await page.getByRole("dialog").waitFor();
    // The Spanish title has its own existing test hook.
    const spanishTitle = page.getByTestId("input-title-es");
    await spanishTitle.fill("Artículo editado");
    await page.getByRole("button", { name: "Guardar Cambios", exact: true }).click();
    await row().getByText("Artículo editado", { exact: true }).waitFor(); assert.equal(edits, 1);
    await openDelete(); failure = "nonjson";
    await confirmDelete().click();
    await page.getByText("Error al eliminar", { exact: true }).first().waitFor();
    await page.getByText("No se pudo guardar el cambio. Inténtalo de nuevo.", { exact: true }).first().waitFor();
    assert.equal(await confirmDelete().isEnabled(), true);
    assert.equal(posts.length, 1);
    assert.ok(!(await page.locator("body").innerText()).includes("private gateway detail"));
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    // English feedback must not show raw Spanish/server details.
    await page.goto(origin + admin + "?lang=en"); await row().waitFor();
    failure = "403"; await unpublish().click();
    await page.getByText("You do not have permission to manage the blog.", { exact: true }).first().waitFor();
    failure = "network"; await unpublish().click();
    await page.getByText("Check your connection and try again.", { exact: true }).first().waitFor();
    failure = ""; delay = true; await openDelete();
    const deleteBefore = deletes;
    await confirmDelete().evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    assert.equal(await confirmDelete().isDisabled(), true);
    await page.getByText("No posts to display", { exact: true }).waitFor(); delay = false;
    assert.equal(deletes, deleteBefore + 1);
    await page.reload(); await page.getByText("No posts to display", { exact: true }).waitFor();
    await navigate("/blog");
    await page.getByText("No published articles.", { exact: true }).waitFor();
    await navigate("/blog/tips-mudanza-exitosa");
    await page.getByRole("heading", { name: "Article not found", exact: true }).waitFor();
    publicFailure = true;
    await page.reload();
    await page.getByRole("heading", { name: "The article is temporarily unavailable.", exact: true }).waitFor();
    publicFailure = false; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("heading", { name: "Article not found", exact: true }).waitFor();
    publicFailure = true; await navigate("/blog");
    await page.getByText("The blog is temporarily unavailable.", { exact: true }).waitFor();
    assert.equal(await page.locator('[data-testid^="card-article-"]').count(), 0);
    publicFailure = false; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("No published articles.", { exact: true }).waitFor();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/blog-empty.jpg", fullPage: true });
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Blog query states", await page.evaluate(() => (window as any).blogFixtureQueries.getQueryCache().getAll()
      .filter((q: any) => String(q.queryKey).includes("/api/blog")).map((q: any) => ({ key: q.queryKey,
        state: q.state, options: { enabled: q.options.enabled, staleTime: q.options.staleTime } }))));
    console.error("Blog fixture browser errors", errors);
    console.error("Blog fixture body", await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
