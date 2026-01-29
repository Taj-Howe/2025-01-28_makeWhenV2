# Architecture (MakeWhen)

This document summarizes the intended architecture. `spec.md` is the source of truth for behavior.

## Principles
- Server-authoritative state with explicit Ops and Queries.
- Behavior is defined in `spec.md`; implementation must not drift.
- UI renders view models and does not compute domain logic.

## Layers and boundaries
- **/src/shared**: types, time helpers, ids, and other cross-cutting utilities.
- **/src/server**: domain logic, auth, ops, queries, and sync invalidation.
- **/src/ui**: Radix UI-based application shell and views.
- **/migrations**: SQL migrations and schema evolution.

## Server model
- **Ops (writes)**
  - Named mutations, validated in a transaction.
  - Enforce invariants from `spec.md`.
  - Emit invalidation events after commit.

- **Queries (reads)**
  - Return view models tailored to List/Calendar/Gantt/Kanban/Dashboard.
  - Compute derived fields: rollups, slack, blocked, schedule envelopes, etc.
  - Enforce scope and permission checks.

## Sync and collaboration
- **Invalidation events** are emitted per project and/or user.
- Clients refetch affected views.
- Transport: **SSE** now; WebSockets later with identical semantics.

## Auth and roles
- OAuth-based authentication.
- Project roles: owner, editor, viewer.
- Permissions enforced in Ops and Queries.

## UI and theming
- UI uses Radix UI primitives and `@radix-ui/themes`.
- **Token-first CSS**: tokens stored in JSON and applied via CSS variables.
- Optional custom CSS snippets are supported (non-destructive overrides).

## Non-goals (current phase)
- Offline-first editing.
- AI auto-rescheduling.
- Cursor-level real-time collaboration.
- Multi-assignee tasks.
