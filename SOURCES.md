# Sources

Which external work is a **reference** (read for ideas, nothing copied) and which is a **port candidate** (code may be adapted), with licence status. The research notes cite links as sources; a citation is not a grant of code rights. Nothing may be ported until its licence is recorded here and the licence permits it.

| Source | Used for | Status | Licence | Notes |
|---|---|---|---|---|
| PROJ QSC projection — https://proj.org/en/stable/operations/projections/qsc.html | Equal-area cube-sphere projection and its numerical behaviour | Reference; port candidate for the forward and inverse projection | PROJ is MIT; the projection maths is published | Verify the licence and attribution requirements before adapting code. The plan's own implementation must be verified against PROJ's figures, not copied from them. |
| Lambers and Kolb, cube-map comparison — https://marlam.de/ecm/lambers12ecm.pdf | Choosing QSC and face quadtrees for planetary rendering | Reference | Paper | |
| HEALPix — https://arxiv.org/abs/astro-ph/0409513 | Alternative considered and rejected | Reference | Paper | |
| Cortial, Peytavie, Galin and Guérin, Procedural Tectonic Planets — https://perso.liris.cnrs.fr/eric.galin/Articles/2019-planets.pdf | Coarse tectonic model, step timings, uplift rates | Reference; the plan's tectonics is new design work informed by it, not a port | Paper | Its figures are the authors' implementation; TypeScript speed is unknown until measured. |
| Cordonnier et al., Large Scale Terrain Generation from Tectonic Uplift and Fluvial Erosion — https://hal.archives-ouvertes.fr/hal-01262376 | Stream-power erosion over a stream graph | Reference | Paper | Splitting the graph into lazily refined domains is this project's addition. |
| Cordonnier et al., Sculpting Mountains — https://www.cs.purdue.edu/homes/bbenes/papers/Cordonnier18TVCG.pdf | Terrain driven by subsurface layers | **Not yet reviewed** | Paper | Listed as a lead only. Do not rely on it until someone has read it and recorded the findings. |
| Newell (BGS), implicit modelling report — https://nora.nerc.ac.uk/527473/1/ImplicitModelling.pdf | Faults as breaks in an interpolated field; a function per conformable package | Reference | Report | |
| Nehme et al. 2019, river incision and uplift from cave passages — https://nora.nerc.ac.uk/id/eprint/538692/1/Nehme%20et%20al_2019_3rd_Rev-ARF.pdf | The link between river cutting, uplift and old passage levels | Reference | Paper | Used in reverse: the plan derives cave levels from modelled river levels. |
| USGS, solution-cave growth below the water table — https://pubs.usgs.gov/gip/7000072/report.pdf | Cave origin rule | Reference | Public domain (US Government) | |
| IKC, passages drain when streams deepen their valleys — https://ikc.caves.org/node/26 | Cave drainage rule | Reference | Website | |
| NPS, lava tubes — https://www.nps.gov/havo/learn/nature/lava-tubes.htm | Lava tube drainage rule | Reference | Public domain (US Government) | |
| Goff and Jordan, seafloor hills — https://www.osti.gov/biblio/5471173 | Statistical description of abyssal hills | Reference | Report | |
| USGS EMINERS / mineral-resource methodology — https://www.usgs.gov/publications/quick-start-guide-version-30-eminers-economic-mineral-resource-simulator | Conceptual grounding for deposit families | Reference | Public domain (US Government) | Does not prescribe a procedural ore generator. |
| stdlib, whose maths is exact — https://dev.to/stdlib/whose-maths-is-it-knc | Background on which `Math` functions are exactly specified | Reference | Blog post | Confirm against the ECMAScript specification, not the post. See [docs/verify-before-implementing.md](docs/verify-before-implementing.md). |
| RFC 10017 — https://www.rfc-editor.org/rfc/rfc10017.html | Browser-based authentication best practice | Reference | RFC | Verify the number and date before citing it as a standard. |
| Dex documentation — https://dexidp.io/docs/connectors/ | Connector status, PKCE, custom scopes | Reference | Apache-2.0 (Dex) | Configuration only; no code is ported. |
| Discord OpenID Connect discovery — https://discord.com/.well-known/openid-configuration | Generic connector settings | Reference | — | No real Discord login has been tested; sprint 08 does that. |
| etcd documentation — https://etcd.io/docs/v3.6/faq/ | Majority behaviour for write leases | Reference | Apache-2.0 (etcd) | Deployed as a store, not ported. |
| Patroni documentation — https://patroni.readthedocs.io/en/latest/dcs_failsafe_mode.html | Making the database primary depend on the lease store | Reference | — | |
| PostgreSQL documentation — https://www.postgresql.org/docs/current/warm-standby.html | Synchronous replication for edit durability | Reference | PostgreSQL licence | |
| Bun documentation — https://bun.com/docs/runtime/http/server and https://bun.com/docs/runtime/bun-apis.md | HTTP/3 status, workers, database clients | Reference | — | Verify the HTTP/3 status at implementation time. |
| Caddy documentation — https://caddyserver.com/docs/caddyfile/directives/reverse_proxy and https://caddyserver.com/docs/caddyfile/options | Proxy timeouts, 0-RTT | Reference | Apache-2.0 (Caddy) | |

## Rules

- A port candidate needs its licence recorded here, and the licence must permit adaptation and redistribution in this project, before any code is adapted.
- Adapted code keeps its original licence notice and is listed here with the file it landed in.
- A reference is read for ideas only. Numbers taken from a reference are recorded with their source in the numbers table or a decision record, and are re-measured rather than trusted.
- An unreviewed source stays marked unreviewed until someone records what it says and whether the plan relies on it.
