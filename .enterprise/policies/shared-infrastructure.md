# Policy: Shared Infrastructure (Global)

**Status:** canonical · enforced across all Hideaki workspace projects
**Scope:** local development AND Kubernetes (k3s/k8s) clusters
**Vigência:** 2026-05-20

## Rule

All projects in `/opt/hideakisolutions/*` **MUST** consume the shared infrastructure stack rather than provisioning project-local instances of stateful services (databases, caches, queues, object storage, policy engines, identity providers, observability backends).

If a required shared service does not exist (in `shared-*` containers locally or in the `platform-shared-dev` k3s namespace), the agent **MUST stop and ask the user** how to proceed. **Do not** spin up a project-local replacement without explicit authorization.

## Motivation

- **Port/resource conflicts** — multi-project workspace (runtime-one, intent-os, cambio-lan, events, ai-agents-os, …) cannot afford each project booting its own postgres/redis/opa.
- **Memory & disk pressure** — a single host (or a dev k3s) shouldn't run N copies of pgvector, opensearch, redpanda.
- **Production fidelity** — production already uses shared data services (Vault/External Secrets); local must mirror.
- **Operational simplicity** — one place to back up, restore, observe, upgrade.

## Canonical mapping — Local (Docker)

Source containers (running on dev host as of 2026-05-20):

| Service | Container | Local endpoint | Notes |
|---|---|---|---|
| PostgreSQL (pgvector) | `shared-postgres` | `127.0.0.1:15432` | pg16, multi-database (each project has its own DB inside) |
| Redis | `shared-redis` | `127.0.0.1:16380` | redis 7-alpine |
| OPA | `shared-opa` | `127.0.0.1:18181` | v1.1.0 |
| MinIO (S3) | `shared-minio` | `127.0.0.1:19000` (API) / `19002` (console) | latest |
| OpenSearch | `shared-opensearch` | `127.0.0.1:19200` | v2.18.0 |
| Loki | — | — | **Removido** — use Loki no k3s (`loki.monitoring.svc.cluster.local:3100`) |
| Qdrant | `shared-qdrant` | `127.0.0.1:6333-6334` | v1.12.4 |
| FalkorDB | `shared-falkordb` | `127.0.0.1:6379` | latest |
| Ollama | `shared-ollama` | `127.0.0.1:11434` | latest |
| Keycloak | `shared-keycloak` | `127.0.0.1:18081` | v24.0.5 |
| OpenFGA | `shared-openfga` | `127.0.0.1:18082` (HTTP) / `18083` (gRPC) | v1.5.3 |
| Redpanda (Kafka) | `shared-redpanda` | `127.0.0.1:39092` | v24.2.7 |
| MySQL | `shared-mysql` | `127.0.0.1:13306` | v8.0 |
| MariaDB | `shared-mariadb` | `127.0.0.1:13308` | v11 |
| MongoDB | `shared-mongodb` | `127.0.0.1:17017` | v7.0 |
| PostgreSQL + PostGIS | `shared-postgres-postgis` | `127.0.0.1:15433` | pg16 / postgis 3.4 |
| Azurite (Azure Storage emulator) | `shared-azurite` | `127.0.0.1:10000` (blob) / `10001` (queue) / `10002` (table) | 3.31.0 |
| OpenTelemetry Collector | `shared-otel-collector` | `127.0.0.1:14317` (gRPC) / `14318` (HTTP) | v0.110.0 |

## Canonical mapping — k3s / k8s

Source: namespace **`platform-shared-dev`** in the dev k3s cluster. Validated 2026-05-21 (post-cutover wave); credential and identity conventions normalized after the `.70` cutover on 2026-07-11; reconciled against the live cluster on 2026-09-15, registering five services that were running unmapped (per `platform-gitops` ADR-0004); re-checked read-only on 2026-10-05 at 17:34 UTC (metadata only, no `Secret` read; replica counts are a point-in-time snapshot); reconciled again read-only on 2026-10-07 at 18:13 UTC, registering `postgres-shared-lan` and `registry-mirror`, which the drift gate found running unmapped; registered `gitea-shared` on 2026-11-06 (`platform-gitops` #1147).

| Service | Service DNS (cluster-internal) | Notes |
|---|---|---|
| PostgreSQL (pgvector) | `postgres-shared.platform-shared-dev.svc.cluster.local:5432` | StatefulSet `postgres-shared-0`; user `platform`; one database per project (`agentic_chain`, `backstage`, `nb-eventos`, `aiagents_dev`, `aiagents_demo`, …) |
| PostgreSQL + PostGIS | `postgres-postgis-shared.platform-shared-dev.svc.cluster.local:5432` | Separate cluster for geo workloads |
| Redis | `redis-shared.platform-shared-dev.svc.cluster.local:6379` | StatefulSet `redis-shared-0` |
| Kafka | `kafka-shared.platform-shared-dev.svc.cluster.local:9092` | StatefulSet `kafka-shared-0` + zookeeper sibling; topic prefix per project. Must advertise FQDN per ADR-0003. |
| RabbitMQ | `rabbitmq-shared.platform-shared-dev.svc.cluster.local:5672` (AMQP) / `:15672` (mgmt) | StatefulSet `rabbitmq-shared-0` |
| NATS (JetStream) | `nats-shared.platform-shared-dev.svc.cluster.local:4222` (client) / `:8222` (mgmt) | StatefulSet `nats-shared-0`; stream prefix per project. **Scaled to 0 replicas** (read 2026-10-05T17:34Z; the StatefulSet and Service exist, nothing answers) — confirm before consuming. |
| MySQL | `mysql-shared.platform-shared-dev.svc.cluster.local:3306` | StatefulSet `mysql-shared-0` |
| MariaDB | `mariadb-shared.platform-shared-dev.svc.cluster.local:3306` | StatefulSet `mariadb-shared-0`; legacy app compatibility (EspoCRM, etc) |
| MinIO (S3) | `minio-shared.platform-shared-dev.svc.cluster.local:9000` (API) / `:9001` (console) | StatefulSet `minio-shared-0`; bucket prefix per project |
| Keycloak | `keycloak-shared.platform-shared-dev.svc.cluster.local:8080` | Deployment `keycloak-shared`; v24.x; HTTP relative path `/kc`. Browser-facing hostname is the **neutral** shared IdP `https://keycloak.hideakiservicos.net/kc` — per-project Keycloak hostnames are forbidden (§3e). Each project uses a **dedicated realm** (e.g. `aiagents` for `ai-agents-os`, `resolv-one` for the Resolv One family). Backend services MUST fetch JWKS internally at `…:8080/kc/realms/<realm>/protocol/openid-connect/certs` (no egress, no OIDC discovery from the public issuer); the token `iss` is the neutral public hostname. |
| OPA | `opa-shared.platform-shared-dev.svc.cluster.local:8181` | Deployment `opa-shared`; multi-tenant policy bundles loaded per-project. Per ADR-0002. |
| Loki | `loki.monitoring.svc.cluster.local:3100` | SingleBinary mode; namespace `monitoring`; deployed via ArgoCD app `loki-dev` (grafana/loki chart 6.55.0 / Loki 3.6.7); auth disabled; retention 7d; 10Gi PVC. |
| OpenFGA | `openfga-shared.platform-shared-dev.svc.cluster.local:8080` (HTTP) / `:8081` (gRPC) | Deployment `openfga-shared`; v1.5.3; postgres backend via `openfga-shared-secret`; auth disabled for dev |
| OpenSearch | `opensearch-shared.platform-shared-dev.svc.cluster.local:9200` | StatefulSet `opensearch-shared-0`; v2.18.0; single-node; security disabled for dev; 10Gi PVC |
| OpenTelemetry Collector | `otel-collector-shared.platform-shared-dev.svc.cluster.local:4317` (OTLP gRPC) / `:4318` (OTLP HTTP) / `:8889` (Prometheus exporter) | Deployment `otel-collector-shared`; per-project resource attributes; metrics flow to shared Prometheus via the `otel-collector-shared` ServiceMonitor in `monitoring`. Per ADR-0010. |
| MongoDB | `mongodb-shared.platform-shared-dev.svc.cluster.local:27017` | StatefulSet `mongodb-shared-0`; `mongo:7.0`; 20Gi PVC (PVC request read 2026-10-05T17:34Z); one database per project. Consumer `poynt-dev` (6 database URIs in `poynt-db-conn`) recorded by the 2026-09-15 commit — **not verified** (needs reading a Secret). Registered 2026-09-15 per `platform-gitops` ADR-0004. |
| Temporal | `temporal-shared.platform-shared-dev.svc.cluster.local:7233` | Deployment `temporal-shared`; `temporalio/auto-setup:1.24`; persistence in `postgres-shared` (user `temporal`, `SKIP_SCHEMA_SETUP=true`). Consumers: **13 Deployments** in `intent-os-dev` (spec references read 2026-10-05T17:34Z). Registered 2026-09-15 per `platform-gitops` ADR-0004. |
| Mailpit (SMTP sink) | `mailpit-shared.platform-shared-dev.svc.cluster.local:1025` (SMTP, STARTTLS obrigatório) / `:8025` (UI/API HTTPS) | Deployment `mailpit-shared` (k3s-40); dev mail capture — never a real relay. SMTP exige STARTTLS com a CA privada `virus-repository-mailpit-ca` e AUTH: **uma conta por aplicação**, registrada em `platform-gitops/clusters/virus-repository/shared-services/tools/mailpit/tenants.json` e provisionada por `validation/mailpit_tenants.py` (pass `aplicacoes/<solução>/dev/interno/mailpit/usuario-aplicacao` → Vault `tools/mailpit` e `apps/<solução>/mailpit`). Tenants em 2026-12-17: talent-forge, jarvis, cambio-real, openproject; `platform_validation` é só fixture de aceite. Mensagens etiquetadas pelo usuário autenticado. A UI/API exige a conta humana `admin@hideakisolutions.local` e não tem RBAC por tenant: tratar o conteúdo capturado como não confidencial. Confiar na CA somando-a por `SSL_CERT_DIR` (sem substituir o bundle do sistema). Registered 2026-09-15; tenant model 2026-12-17 (INFRA-0163). |
| LocalStack (AWS emulation) | `localstack-shared.platform-shared-dev.svc.cluster.local:4566` | Deployment `localstack-shared`; `localstack/localstack:3`, **community edition**; `SERVICES=sqs,secretsmanager`, `PERSISTENCE=0` — queues and secrets are recreated on restart, so consumers MUST provide an idempotent seed Job and keep a non-LocalStack fallback. Cognito is **not** available (Pro feature). Extend `SERVICES` when a consumer needs another API. First consumer: `resolv-one` (its ADR-0002). Registered 2026-09-15. |
| Gotenberg (document rendering) | `gotenberg-shared.platform-shared-dev.svc.cluster.local:3000` | Deployment `gotenberg-shared`; `gotenberg/gotenberg:8`; stateless. **No verified consumer** — provisioned 2026-09-11 and **scaled to 0 replicas** (read 2026-10-05T17:34Z; the applied manifest asks for 1); owner must confirm the intended consumer or it should be removed (ADR-0004 R3). Registered 2026-09-15. |
| GrowthBook (feature flags) | `growthbook-shared.platform-shared-dev.svc.cluster.local:3000` (app) / `:3100` (API) | Deployment `growthbook-shared`; `growthbook/growthbook:5.0.1`; authorized by `platform-gitops` ADR-0004 and provisioned but **scaled to 0 replicas** (read 2026-10-05T17:34Z; first read as 1/1 on 2026-10-05, later found 0/0: scaled down on 2026-10-05 at about 14:29 UTC per the Deployment's Available condition, confirmed 0/0 on 2026-10-06T01:39Z; replica state is volatile). State in `mongodb-shared` (database `growthbook`, dedicated user). Both hostnames MUST share one root domain (cookie auth is same-site); the Ingress hosts are `growthbook.dev.hideakisolutions.local` / `api-growthbook.dev.hideakisolutions.local` (read 2026-10-05T17:34Z). **Intended LAN only, no cloudflared route** (ADR-0004; the `.local` Ingress hosts are verified, the absence of a Cloudflare tunnel route is **not verified** from the cluster) — the OSS plan has no SSO and every console account carries the `Admin` role. `ENCRYPTION_KEY` and `JWT_SECRET` MUST be in `pass`; the Deployment consumes them from a Secret named `growthbook-shared-credentials` (only the Secret name was seen; key names not verified, Secret contents not read). |
| Meilisearch | `meilisearch-shared.platform-shared-dev.svc.cluster.local:7700` | StatefulSet `meilisearch-shared-0`; `getmeili/meilisearch:v1.36.0`; 5Gi PVC (request read 2026-10-05T17:34Z). Found running unregistered on 2026-10-05 (age 5d); **owner and consumers not verified** — no ADR records it. |
| PostgreSQL LAN exposure | `postgres-shared-lan.platform-shared-dev.svc.cluster.local:5432` | Service only (no workload of its own), type `NodePort` `5432:30432/TCP`, selector `app=postgres-shared`, so it fronts the `postgres-shared-0` pod as a LAN-reachable alias of the PostgreSQL (pgvector) row above; labels `exposure=lan`; tracked by the ArgoCD app `platform-shared-dev-lan-exposure-dev`. In-cluster consumers MUST keep using `postgres-shared`; this Service is for off-cluster LAN clients only. Read 2026-10-07T18:13Z; no ADR records it (not verified). |
| Registry mirror (Docker Hub pull-through cache) | `registry-mirror.platform-shared-dev.svc.cluster.local:5000` | StatefulSet `registry-mirror`; `registry:2.8.3`; `REGISTRY_PROXY_REMOTEURL=https://registry-1.docker.io` (pull-through proxy of Docker Hub), `REGISTRY_STORAGE_DELETE_ENABLED=true`; 30Gi `local-path` PVC; pinned to node `virus-server`; Service type `ClusterIP`. Created 2026-10-06 (age 24h at read 2026-10-07T18:13Z); tracked by the ArgoCD app `platform-shared-dev-infra-dev`. **Owner and consumers not verified** — no ADR records it. |
| Gitea (Git forge) | `gitea-shared.platform-shared-dev.svc.cluster.local:3000` (HTTP) / `:2222` (SSH) | Deployment `gitea-shared` (1 replica, `Recreate`); `gitea/gitea:28.3.0-rootless` pinned by digest; database `gitea` in `postgres-shared` over TLS `verify-full` (negative proof not performed; inferred from the working connection); PVC 50Gi `local-path-data`, no external backup. Public `https://gitea.hideakiservicos.net`, LAN `https://gitea.192.168.5.40.sslip.io`, SSH LAN-only via NodePort 30022. Registration closed, sign-in required. Admins: `hideaki-admin` (owner-authorized exception to the dev-admin rule on 2026-11-06, TOTP enabled) and `gitea-sysadmin` (no 2FA, owner decision). Private org `4Smart` is an unsynchronized snapshot of the GitHub org `Cloudmatize` (57 repositories, 2026-11-06). Registered 2026-11-06 per `platform-gitops` #1147. |
| Zookeeper | `zookeeper-shared.platform-shared-dev.svc.cluster.local:2181` | Internal to Kafka; do not consume directly |

### Services NOT yet in shared

| Service | Status | Why |
|---|---|---|
| Qdrant | not deployed | Use `pgvector` extension in `postgres-shared` for embeddings until vector volume justifies dedicated store. |

### Relevant ADRs (in `enterprise-hseos/.enterprise/.specs/decisions/`)

- **ADR-0002** — OPA centralization in `platform-shared-dev` with per-project bundle loaders.
- **ADR-0003** — `kafka-shared` must advertise FQDN for cross-namespace producers.
- **ADR-0010** — `otel-collector-shared` is the canonical OTLP ingress for shared observability; capabilities must export via OTLP HTTP/gRPC instead of direct Prometheus scrape when telemetry contracts require trace/log correlation.

Also binding, in the **`platform-gitops`** repository (not this one):

- **`platform-gitops` ADR-0004** — registers MongoDB, Temporal, Mailpit, LocalStack and Gotenberg, which were running in
  `platform-shared-dev` while absent from the table above; authorizes `growthbook-shared`; and removes the stale
  per-project Keycloak hostname row. It also records that the last five services joined the namespace without an ADR or a
  policy update — an enforcement gap declared there, deliberately left to a follow-up ADR rather than closed in the same
  change that grants five retroactive exceptions.

Credentials/secrets are sourced via **External Secrets Operator** from Vault when available; otherwise via per-namespace `Secret` populated by a controlled bootstrap (see `secret.yaml` comments in `platform-gitops/<project>/services/base/`). Per-project `ExternalSecret` resources project the shared credentials into the project namespace.

## Shared dev admin credential

For user-facing dev platform access, the canonical admin identity is:

- username/email: `admin@hideakisolutions.local`
- password source: `pass misc/admin-hideakisolutions-local`

This applies to dev platform UIs and per-project Keycloak realms backed by `keycloak-shared` (for example Grafana, Catalyst, AI Agents OS, Marketplace-compatible realms, and new platform apps). New dev apps should seed or JIT-provision this user as the platform/admin persona and must not invent app-specific admin passwords.

This does **not** apply to technical infrastructure credentials whose usernames or credential model are fixed by the tool or chart, such as database users, broker users, service account tokens, GitHub App keys, ArgoCD's local `admin` account, or the Keycloak master/admin bootstrap credential. Those remain separate secrets in `pass` and must be named by purpose.

## Procedural rules

### Local — bringing up a project

1. **Verify shared services are healthy** before starting project code:
   ```bash
   docker ps --format '{{.Names}}\t{{.Status}}' | grep -E '^shared-'
   ```
2. **Configure project `.env` (or equivalent)** with the endpoints from the table above. Use `127.0.0.1` (not container name) for processes running on the host.
3. **First-time database setup**: create the project-specific database/schema inside `shared-postgres`:
   ```bash
   docker exec shared-postgres psql -U <admin-user> -d postgres -c "CREATE DATABASE <project_db>;"
   ```
4. **Do not** run `docker compose up` on a project's local compose file if it duplicates a shared service. Project compose files are reference-only or should be limited to project-specific containers (e.g., the app's own backend/frontend).
5. **Port collisions are a smell** — if a project boots and its port collides with shared, stop and review this policy.

### k3s — deploying a project

1. **Reference shared services via cluster DNS** (table above), never via NodePort or `localhost`.
2. **Connect via External Secrets** for credentials. Never hard-code or duplicate secrets per project.
3. **Schema/database creation** for postgres goes through CloudNativePG's `Database` CRD or a project bootstrap Job, **not** by booting a project-local postgres.
4. **Per-project topic/bucket/realm scoping**:
   - Kafka: prefix topic names with `<project>.`
   - MinIO: dedicated Tenant or bucket prefix.
   - Keycloak: dedicated realm.
   - Redis: dedicated logical DB (`SELECT <n>`) or key prefix.

### When a shared service does NOT exist

Two scenarios:

**A) Service exists in the table above but is not running locally / not deployed in k3s.**
→ **Ask the user.** Do not boot a replacement. Likely the shared service needs to be (re)started or deployed; that's the user's call.

**B) Project needs a service NOT in the table.**
→ **Ask the user.** Options to discuss:
  1. Add it to shared infrastructure (preferred — extend this policy).
  2. Run a project-local instance temporarily, scoped via env vars, with a TODO to migrate to shared.
  3. Use a managed cloud service.

Never silently introduce a new local data service without authorization.

## Exceptions

CI/CD test runs use ephemeral services (e.g., `docker compose -f docker-compose.test.yml` with throwaway containers). This is an authorized exception because tests must be hermetic.

Demos requiring full isolation are also authorized exceptions, but must be documented in `.enterprise/exceptions/` with rationale and TTL.

## Enforcement

- **Agent-side**: agents reading `.agents/instructions/PROJECT.md` should also read this file (`.enterprise/policies/shared-infrastructure.md`) when about to write infrastructure code, edit `.env`, or modify `docker-compose.yml`/k8s manifests.
- **CI**: pipelines may add a lint that fails if a project's `docker-compose.yml` introduces `postgres`/`redis`/`opa` services without listing this policy in an exception.
- **Drift check (proposed, not implemented)**: a read-only script should compare the Service DNS and ports in the k3s table with `kubectl -n platform-shared-dev get svc,deploy,sts` and fail on any Service missing from the table, any table row without a live Service, and any workload scaled to 0 that the table presents as available. Replica counts are a snapshot and change within hours (GrowthBook was first read as 1/1 on 2026-10-05 and was 0/0 hours later), so the check must report them as warnings with a timestamp, not as hard failures. The table has already drifted twice (five services unregistered until 2026-09-15; GrowthBook, Meilisearch and the NATS and Gotenberg replica counts by 2026-10-05).
- **Pre-flight check**: the `pre-flight-checks.md` policy should include "Have you verified shared infra availability before booting project services?".

## Per-project documentation

Each project's `docs/dev/SHARED-INFRA.md` (or equivalent) should:
1. Reference this canonical policy.
2. List the specific subset of shared services the project consumes.
3. Document the project-specific database name / topic prefix / bucket prefix.
4. Show the exact env vars / k8s ConfigMap values pointing to shared.

The `ai-agents-os` project's `docs/dev/SHARED-INFRA.md` is the reference implementation of this pattern.

## Updating this policy

Changes require:
1. PR against `enterprise-hseos`.
2. Notification to all projects that consume shared services (impact assessment).
3. Update of per-project `docs/dev/SHARED-INFRA.md` files.

Mapping additions (new shared service) require additionally:
1. Coordination with the team operating the shared stack.
2. Update of the k3s `platform-shared-dev` namespace charts.
