# Viewer

A Vite + Three.js page. In this sprint it draws a placeholder sphere, orbits a camera around it
and reads the fixed development seed from the core. It generates nothing.

```
bun run dev            # from the repository root: the service and the viewer together
bun run dev:viewer     # http://localhost:5173/
bun run build          # static build in dist/viewer/
```

With the service running (`bun run dev:service`), `/api` on the dev server is proxied to it, and
the overlay shows the service's health. Without it, the overlay says the service is not running.

The viewer may draw only what the service generated, until the client-generation trial in sprint
24 (BUILD_PLAN.md, "When the client may generate").
