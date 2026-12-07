# ADR 0003 — PostgreSQL transactional outbox before Redis/BullMQ

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

Business changes must trigger side effects: in-app notifications, outgoing webhooks, later
automation rules, emails and integration syncs. Side effects must not be lost if the process crashes
after commit, and must not happen if the transaction rolls back. The free-tier deployment target
has **no Redis**. Volume in the MVP is low.

## Decision

- Use a **transactional outbox** table `outbox_events` written in the **same DB transaction** as
  the business change (`OutboxService.publish(tx, ctx, type, data)`).
- An **in-process dispatcher** polls (`status = 'PENDING' AND available_at <= now()`), claims rows with
  `FOR UPDATE SKIP LOCKED` under audited system context, processes each event in the event's tenant
  context, retries with exponential backoff (`attempts`, `available_at`, `last_error`) and marks
  `FAILED` after N attempts.
- Consumers are **idempotent by event id** (e.g. `webhook_deliveries UNIQUE(endpoint_id, event_id)`).
- Modules depend on a **`JobQueue` interface**, not on the outbox implementation.
- **Redis + BullMQ** is the documented scale-out path: an outbox relay publishes to BullMQ queues
  consumed by a separate worker service; scheduled/delayed jobs move to BullMQ.

## Consequences

- ✅ No extra infrastructure; atomic with business data; at-least-once delivery.
- ✅ `SKIP LOCKED` allows several API instances/workers without double processing.
- ⚠️ Polling latency (seconds) and DB load; fine at MVP volume, monitored via queue depth.
- ⚠️ Scheduled jobs are limited to the dispatcher's timer until BullMQ is introduced.
- ⚠️ Outbox table must be pruned (processed events older than N days).

## Alternatives considered

| Alternative | Why not now |
|---|---|
| Redis + BullMQ from day one | Not available on the free tier; extra moving part; still needs an outbox for atomicity. |
| Fire-and-forget after commit | Loses events on crash; no retries. |
| Postgres `LISTEN/NOTIFY` only | Not durable; can be added later to reduce polling latency. |
| Managed queues (SQS/PubSub) | Vendor coupling and cost; same atomicity problem. |
