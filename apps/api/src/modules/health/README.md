# Health module

Minimal public endpoint without database or integration dependencies.

```sh
just dev
curl http://localhost:3000/health
```

The response reports process status, service identity, environment, uptime, and
current time. Kubernetes liveness and readiness probes belong to `/livez` and
`/readyz` on the admin listener (`ADMIN_PORT`), not this public route.
