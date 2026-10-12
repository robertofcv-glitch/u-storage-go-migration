---
name: Native AI provisioning
description: Boundaries and prior decisions for troubleshooting destination managed AI setup.
---

## Native setup route

Use the native CodeExecution callback `setupReplitAIIntegrations({ providerSlug: 'openai' })` for managed OpenAI setup and `setupReplitAIIntegrations({ providerSlug: 'anthropic' })` for native Claude, not ordinary connector discovery. Both provider slugs have succeeded in this project.

**Why:** The user supplied this exact callback after the connector/UI investigation stalled. Executing it returned `success: true` and reported setting both managed OpenAI configuration fields; a platform update confirmed the secrets were added. The earlier conclusion that no usable native setup operation was available was incorrect.

**How to apply:** Use this evidenced native route when OpenAI setup is requested. Redact sensitive values from logged output. Setup success does not establish a successful model request, availability in an already-running process, or production configuration. The older audit's missing-configuration findings describe the pre-setup state; do not repeat them as current evidence without checking.

## Claude billing-source choice

Keep the existing personal Claude source as the default until an administrator explicitly saves the native source. Provisioning native credentials alone must not change the billing source, and a failed Claude source must not silently retry with the other Claude key.

**Why:** Both credentials can coexist and charge different accounts. Native setup should preserve the previously working personal-key path until the administrator makes a deliberate choice.

**How to apply:** Retain both credentials, persist only the non-secret source choice, and invalidate live proof when it changes. During migration isolation, use the existing provider configuration registry rather than adding schema changes just to save this preference.

## Interpretation and safeguards

An imported native AI declaration does not establish that the destination project's managed connection was authorized or provisioned. Ordinary connector discovery cannot settle native binding state, and an empty connector search does not prove that Replit lacks native AI support.

**Why:** Prior migration investigation found an inherited declaration but no destination managed configuration. The user confirmed this project is on a paid plan and supplied a screenshot showing workspace-wide managed AI access and the OpenAI provider enabled. A subsequent OpenAI search under “All integrations,” with all categories/types, exposed no setup entry. These UI results do not establish native binding state; repeatedly requesting the same switches, catalog checks, or generic approval forms did not provision a connection.

**How to apply:** Start with the prior investigation in docs/ai-migration-audit.md and docs/ai-connection-status.md, then refresh configuration-presence and runtime evidence. Do not experimentally delete imported integration declarations, reset unrelated connections, fabricate managed settings, or disable migration mode. Treat the underlying reason for an unavailable native setup action as unknown until supported native control-plane inspection establishes it.

Verify the selected UI tab before interpreting an empty integration search: **Your integrations** is not the **All integrations** catalog.

**Why:** A user-supplied screenshot reached through the project's “View all integrations” button still had “Your integrations” selected. Its empty OpenAI search did not establish absence from the full catalog.

**How to apply:** Check the visible tab selection, and describe results only within that scope. Neither ordinary connector view establishes native AI binding state.
