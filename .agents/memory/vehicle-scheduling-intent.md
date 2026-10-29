---
name: Vehicle scheduling intent
description: Business boundaries for vehicle block patterns and fleet availability.
---

Partners explicitly opt each vehicle into normally-available or
normally-unavailable scheduling. Do not infer a full schedule from vehicle
creation, migration, company metadata or canonical truck capacity. One block is
only a recommendation for large vehicles, never a hardcoded size restriction.
Availability blocks are not promises that each service fits within one block.

**Why:** The user requires explicit partner control and actual assignment-duration
protections, without invented historical vehicle data or capacity-to-block rules.

**How to apply:** Preserve these boundaries when extending allocation or
transitioning existing fleet schedules; commercial payment/cancellation and
document-driven suspension remain separate decisions.

Resolve vehicle-person allocations over the service interval, while checking
the resulting people's availability over service plus travel/turnaround buffers.

**Why:** Allocation identifies the service roster, not occupation. Requiring an
exact-service temporary substitute's allocation to cover travel and turnaround
incorrectly rejects otherwise valid cover; dropping buffered availability would
instead allow conflicting work.

**How to apply:** Keep roster selection and occupied-time validation distinct
when extending suitability, dispatch previews or resource calendars.
