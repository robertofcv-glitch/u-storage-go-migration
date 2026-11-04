import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "./db";
import { storage } from "./storage";

test("existing create, edit and publish storage still work on a writable test target", async () => {
  try {
    const post = await storage.createBlogPost({ slug: "authoring-regression", titleEs: "Antes", titleEn: "Before",
      contentEs: "Texto", contentEn: "Text", author: "Fixture" });
    assert.equal(post.status, "draft");
    const edited = await storage.updateBlogPost(post.id, { titleEs: "Después", contentEn: "Edited text", featured: true });
    assert.equal(edited.titleEs, "Después");
    assert.equal(edited.contentEn, "Edited text");
    const published = await storage.publishBlogPost(post.id);
    assert.equal(published.status, "published");
    assert.ok(published.publishedAt);
    assert.equal((await storage.getPublishedBlogPosts())[0].contentEn, "Edited text");
  } finally { await pool.end(); }
});
