# Spherical partitioning research

## Recommendation: QSC + six quadtrees
Use the quadrilateralized spherical cube (QSC), with a verified forward and inverse implementation. Equal-area face-plane cells map to equal spherical areas at a given quadtree level. Shapes and edge lengths still vary; surface area changes when terrain relief is included. PROJ distinguishes its QSC from the approximately equal-area COBE QSC variant: https://proj.org/en/stable/operations/projections/qsc.html

Lambers and Kolb compare cube-map projections for planetary rendering, choose QSC, and use face quadtrees: https://marlam.de/ecm/lambers12ecm.pdf. They judge its transform cost negligible at render time because they transform only quad corners. This project transforms many more points, so measure the cost on the service.

At level L there are 6 * 4^L cells, each with ideal spherical area 4πR²/(6*4^L). The area is a logical cell property; choose render patches and voxel bricks separately. Index by (face, L, x, y), with explicit ordering and canonical rules at face edges and corners. Use doubles and a documented tie-break when projecting boundary positions. Define neighbor transforms including rotations and reflections; do not assume the same x/y orientation on adjacent faces. Only three faces meet at a cube corner, so halo code must handle a missing diagonal neighbor.

**Ownership must not depend on the query's face.** With an approximate project-owned math kernel, the same boundary point computed from two adjoining faces can differ in the last bits. Ownership is therefore decided by one canonical computation from the 3D position, with a documented tie-break, and never by which face a query arrived from; otherwise the two sides of a shared edge disagree and a seam appears. The kernel's stated accuracy bounds how close a point may sit to a tie-break threshold and still be classified consistently, so accuracy is a partition budget, not only a numerical detail.

## Numerical check of the projection
PROJ's spherical QSC was tested on all six faces at R = 6,371 km:

| Property | Result |
|---|---|
| Level 5 cell areas | Equal to within 0.02%, about the error of the test mesh |
| Forward/inverse round trip | Error under 1 micrometre |
| Shared front/right edge | Matches to about 0.01 mm |
| Level 5 cell edge lengths | 234 to 355 km |
| Grid-line direction across a face diagonal | Turns by about 25° |

Two consequences:

- **Diagonal creases.** The mapping is continuous, but its derivative jumps along both diagonals of each face. Slopes, normals, noise or flow computed from face coordinates will crease there. Compute them from 3D positions or local tangent frames, and sample noise in 3D.
- **Face scaling.** PROJ faces run from -R to R, so a face-plane area is 6/π (about 1.91) times the spherical area. Normalize face coordinates and test the scale; using a true-area half-width silently covers only part of each face.

## Underground bricks
Use a planet-fixed Cartesian lattice, not bricks extruded from surface cells. A Cartesian lattice has uniform voxels, simple neighbors, no cube-face seams, and no shrinking with depth. The costs are that voxel axes do not align with local gravity and that heightfield patches do not line up with bricks. Reduce the first with smooth isosurface extraction, and handle the second with a clipped, stitched transition.

At 16 m per brick, each axis needs about 20 bits including sign. Three axes exceed what a double can hold as one exact integer, so use strings or BigInt.

**The prototype has one brick level.** 16 m bricks of 32³ voxels at 0.5 m, with no coarser bricks; the ID keeps a reserved level field fixed at 0. A hierarchy would change the ID width and the packing, which are frozen contracts, so it belongs to a later generatorVersion rather than to the prototype. Test the packing at the extreme coordinates — highest terrain and deepest cave — not only at the origin.

## Alternatives and tradeoffs
- Radially normalized cube sphere: straightforward and fast but not equal-area; unsuitable if equal area is a hard requirement.
- HEALPix: equal-area hierarchical pixels and useful spatial indexing, but rendering mesh topology and neighbor handling need separate evaluation. See the original HEALPix paper: https://arxiv.org/abs/astro-ph/0409513
- Icosahedral/hexagonal grids: attractive distortion characteristics, but irregular topology and mesh transitions complicate regular square patch pipelines; verify any equal-area claim for the specific construction.

## Validation and unknowns
Test forward/inverse round trips including face boundaries; numerical integration of cell areas; all twelve shared edges and eight corners; smoothness across face diagonals; agreement of cell IDs for a shared-edge point computed from each adjoining face; spatial query completeness; LOD transitions; and conservative culling bounds including height range. Benchmark QSC transform cost against terrain generation, using the deterministic math functions. Cache coordinate grids per patch when worthwhile. Inspect original implementations and licenses before porting; reference links are research sources, not a grant of code rights — see [SOURCES.md](../SOURCES.md).
