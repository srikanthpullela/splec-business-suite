# ADR 0005 — Shared Zod schemas for API validation and web forms

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The same rules (required fields, GSTIN format, money bounds, password policy, enums) must apply in
the browser (good UX) and on the server (security). Duplicated rules drift. NestJS's default
`class-validator` DTOs can't be reused by React forms or a future React Native app.

## Decision

- All request schemas live in **`@splec/shared/src/schemas/*.ts`** using **Zod 4** (e.g.
  `registerSchema`, `loginSchema`, `listQuerySchema`, `moneySchema`, `gstinSchema`).
- API: a `ZodValidationPipe` parses params/query/body; failures map to `400 VALIDATION_FAILED`
  with `details` (path + message).
- Web: React Hook Form with `zodResolver(schema)`; inferred types (`z.infer`) are the form/DTO types.
- Enums in `enums.ts` mirror Prisma enums exactly; permissions, events, plans and integration catalog
  are also shared constants.
- `@splec/shared` depends only on `zod` and contains no Node/browser-specific code (so Expo can
  reuse it).
- OpenAPI: generated from Zod schemas (zod → JSON Schema) for Swagger at `/api/docs`.

## Consequences

- ✅ One source of truth; types flow end-to-end; less drift.
- ✅ Mobile app reuse.
- ⚠️ Server-only rules (uniqueness, cross-tenant reference checks, state transitions) still live in
  services; schemas cover shape and format only.
- ⚠️ The shared package must be built before the apps (`npm run build:shared`).
- ⚠️ Schema changes are API changes — reviewed for backward compatibility.

## Alternatives considered

| Alternative | Why not |
|---|---|
| class-validator DTOs + separate frontend validation | Duplication and drift. |
| OpenAPI-first codegen | Heavier toolchain; Zod gives runtime validation and types directly. |
| tRPC | Couples clients to TypeScript RPC; we want a public, versioned REST API for integrations. |
