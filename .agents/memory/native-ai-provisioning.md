---
name: Native AI provisioning
description: Boundaries and prior decisions for troubleshooting destination managed AI setup.
---

An imported native AI declaration does not establish that the destination project's managed connection was authorized or provisioned. Ordinary connector discovery cannot settle native binding state, and an empty connector search does not prove that Replit lacks native AI support.

**Why:** Prior migration investigation found an inherited declaration but no destination managed configuration. The user confirmed this project is on a paid plan and supplied a screenshot showing workspace-wide managed AI access and the OpenAI provider enabled. These permission controls are not proof of a provisioned project connection; repeatedly requesting the same switches or generic approval forms did not provision one.

**How to apply:** Start with the prior investigation in docs/ai-migration-audit.md and docs/ai-connection-status.md, then refresh configuration-presence and runtime evidence. Do not experimentally delete imported integration declarations, reset unrelated connections, fabricate managed settings, or disable migration mode. Treat the underlying reason for an unavailable native setup action as unknown until supported native control-plane inspection establishes it.
