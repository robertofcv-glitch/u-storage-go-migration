---
name: Native AI provisioning
description: Boundaries and prior decisions for troubleshooting destination managed AI setup.
---

An imported native AI declaration does not establish that the destination project's managed connection was authorized or provisioned. Ordinary connector discovery cannot settle native binding state, and an empty connector search does not prove that Replit lacks native AI support.

**Why:** Prior migration investigation found an inherited declaration but no destination managed configuration. The user confirmed this project is on a paid plan and supplied a screenshot showing workspace-wide managed AI access and the OpenAI provider enabled. A subsequent OpenAI search under “All integrations,” with all categories/types, exposed no setup entry. These UI results do not establish native binding state; repeatedly requesting the same switches, catalog checks, or generic approval forms did not provision a connection.

**How to apply:** Start with the prior investigation in docs/ai-migration-audit.md and docs/ai-connection-status.md, then refresh configuration-presence and runtime evidence. Do not experimentally delete imported integration declarations, reset unrelated connections, fabricate managed settings, or disable migration mode. Treat the underlying reason for an unavailable native setup action as unknown until supported native control-plane inspection establishes it.

Verify the selected UI tab before interpreting an empty integration search: **Your integrations** is not the **All integrations** catalog.

**Why:** A user-supplied screenshot reached through the project's “View all integrations” button still had “Your integrations” selected. Its empty OpenAI search did not establish absence from the full catalog.

**How to apply:** Check the visible tab selection, and describe results only within that scope. Neither ordinary connector view establishes native AI binding state.
