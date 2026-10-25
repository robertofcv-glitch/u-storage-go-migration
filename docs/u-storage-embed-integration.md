# Geographic service-area policy

Embedded and reservation intake use the same published city-coverage contract as
the standard quote wizard. See [city-service-areas.md](city-service-areas.md).
Prefilled branch IDs and upstream reservation verification do not exempt a branch
from active official catalog or geographic checks. While enforcement is enabled,
both endpoints must resolve into the same active published city unless the
separately controlled future intercity geographic switch is on. Provider/setup
failures are not out-of-area results. Existing immutable commitments are not
rewritten.

# u-Storage × Ruku Move — Embed Integration Guide

This guide explains how to embed the **Mudanza + Bodega** (Moving + Storage)
quote experience on **u-storage.com.mx**.

The widget is a full, self-contained page hosted by Ruku Move. It renders the
u-Storage-branded landing plus the complete quote wizard, captures the lead in
Ruku Move, and attributes it to `partner=u-storage`.

> **Single source of truth:** the page you embed (`/embed/u-storage`) is the exact
> experience Ruku Move maintains. There is no separate copy — any update we ship
> appears on your site automatically. The `/u-storage` URL is a demo page that
> recreates the u-storage.com.mx frame around this same embed, so you can preview
> exactly how the widget will look on your site.

---

## 1. Quick start (copy & paste)

Paste this where you want the quote experience to appear. Replace
`https://YOUR-RUKU-DOMAIN` with the production Ruku Move domain
(e.g. `https://rukumove.com`).

```html
<!-- Ruku Move × u-Storage quote widget -->
<iframe
  id="ruku-ustorage"
  src="https://YOUR-RUKU-DOMAIN/embed/u-storage?partner=u-storage"
  title="Cotiza tu mudanza y bodega"
  style="width:100%;border:0;display:block;min-height:900px;"
  scrolling="no"
  loading="lazy"
  allow="clipboard-write"
></iframe>

<script>
  (function () {
    var iframe = document.getElementById("ruku-ustorage");
    if (!iframe) return;

    // 1) Auto-resize: the widget reports its height as content changes.
    window.addEventListener("message", function (event) {
      var data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "ruku-embed:resize" && data.height) {
        iframe.style.height = data.height + "px";
      }

      // 2) Scroll-to-top: keep the wizard in view as the user advances steps.
      if (data.type === "ruku-embed:scrollToTop") {
        iframe.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      // 3) Forward campaign params once the widget signals it is ready.
      if (data.type === "ruku-embed:ready") {
        var params = {};
        new URLSearchParams(window.location.search).forEach(function (v, k) {
          params[k] = v;
        });
        params.partner = "u-storage";
        iframe.contentWindow.postMessage(
          { type: "ruku-embed:params", params: params },
          "*"
        );
      }
    });
  })();
</script>
```

That is all that is required for a working, auto-resizing, attributed embed.

---

## 2. Customer location eligibility

The widget reads the current service policy and active branch catalog from the
U-Storage Go backend. During restricted launch:

- the origin or destination must be selected as an official U-Storage branch;
- official results show the U-Storage brand, branch name, and verified address;
- a selected branch is locked to its canonical address until the customer
  clears it; and
- the wizard explains unavailable branches or temporary coverage errors before
  collecting contact details.

When general point-to-point service is enabled by an administrator, the same
origin and destination fields also accept two normal Google address results.
The host page does not need to change its embed code when this policy changes.

---

## 3. How attribution works

Every lead created through the widget is stored in Ruku Move and tagged with
`partner=u-storage`, plus any marketing parameters.

There are two ways campaign parameters reach the widget — you can use either or
both:

1. **Query string on the iframe `src`.** Append UTM params directly:

   ```
   /embed/u-storage?partner=u-storage&utm_source=newsletter&utm_medium=email&utm_campaign=verano
   ```

2. **postMessage from the host page (recommended).** The snippet above reads the
   UTM parameters from the **parent page URL** and forwards them into the widget
   when it emits `ruku-embed:ready`. This means a visitor landing on
   `https://u-storage.com.mx/mudanzas?utm_source=google&utm_campaign=cpc` will
   have those params attached to their lead automatically.

Supported keys: `partner`, `utm_source`, `utm_medium`, `utm_campaign`,
`utm_term`, `utm_content`.

---

## 4. postMessage protocol reference

All messages are namespaced with `ruku-embed:`.

**Widget → host page:**

| Message | Payload | Purpose |
| --- | --- | --- |
| `ruku-embed:ready` | — | Widget mounted; host may now forward params. |
| `ruku-embed:resize` | `{ height: number }` | Current content height in pixels. |
| `ruku-embed:scrollToTop` | — | Ask host to scroll the iframe into view. |

**Host page → widget:**

| Message | Payload | Purpose |
| --- | --- | --- |
| `ruku-embed:params` | `{ params: { ... } }` | Forward UTM / partner params. |
| `ruku-embed:requestHeight` | — | Ask the widget to re-report its height. |

---

## 5. Security & framing

- The `/embed/*` routes send `Content-Security-Policy: frame-ancestors 'self'
  https://u-storage.com.mx https://*.u-storage.com.mx`, so the widget can only be
  framed by u-Storage (and Ruku Move itself). The rest of the Ruku Move app
  (dashboards, admin) cannot be framed.
- The embed page is served with `noindex, nofollow` so it does not compete with
  u-Storage's own SEO.
- To allow additional hosts (e.g. a staging domain), set the
  `EMBED_FRAME_ANCESTORS` environment variable on the Ruku Move deployment to a
  space-separated list of origins, for example:

  ```
  EMBED_FRAME_ANCESTORS="https://u-storage.com.mx https://*.u-storage.com.mx https://staging.u-storage.com.mx"
  ```

---

## 6. Tips

- Keep `scrolling="no"` and let the auto-resize script manage height so there is
  no inner scrollbar.
- A `min-height` on the iframe avoids a layout jump before the first resize
  message arrives.
- Use `loading="lazy"` if the widget is below the fold.
- To preview outside your site, open `https://YOUR-RUKU-DOMAIN/embed/u-storage`
  directly in a browser — it works standalone as well.
