# Partition contract (draft)

**Status:** draft, sprint 04. Still changeable; it freezes in sprint 10. After that, a change to
anything here is a new generatorVersion.

This fixes how the sphere divides into cells, which cell owns a point, how space divides into
bricks, and what cells and bricks are called. The code is `src/core/partition/`, exported from
`@planet/core` and `@planet/core/partition`; the tests are `tests/partition/`.

## Frame

Planet-fixed, right-handed, origin at the planet's centre. +z goes through the north pole and +x
through latitude 0, longitude 0. A **direction** is a unit vector `{x, y, z}`; a **position** is in
metres. Functions that take a direction and return a face or a cell ignore its length, so a position
works too. Zero and non-finite vectors are refused, and so are vectors longer than about 1e100 or
shorter than 1e-100.

## Projection

The quadrilateralized spherical cube (QSC): equal areas of a face square are equal areas of the
sphere. Face coordinates `u` and `v` run from -1 to 1, so a face square has area 4 for 4π/6
steradians, a factor of 6/π. The derivation is at the top of `qsc.ts`.

| Face | Outward | u | v |
|---|---|---|---|
| 0 | +x | +y | +z |
| 1 | +y | -x | +z |
| 2 | -x | -y | +z |
| 3 | -y | +x | +z |
| 4 | +z (north) | +y | -x |
| 5 | -z (south) | +y | +x |

Every frame is right-handed seen from outside. The numbering and axes match PROJ's `qsc`.

For outward component `n`, larger in-face component `s` and smaller `t` (both taken positive), with
`w = √(2s² + t²)` and `L = √(n² + s² + t²)`:

- forward: `u = √(w(w+s) / (L(L+n)))`, `v = u · (12/π) · atan(t(s²+t²) / ((w+s)(sw+t²)))`;
- inverse: `β = (π/12)(v/u)`, `tanθ = sinβ / (cosβ - 1/√2)`, `W = √(2 + tan²θ)`,
  `1 - n = u²(1 + tan²θ) / (W(W+1))`, `s = u √((1+n) / (W(W+1)))`, `t = s·tanθ`.

On a face edge the inverse returns two components of exactly equal size, computed from the position
along the edge alone. The faces that share an edge or corner therefore return the same bits for it.

| Property | Bound tested | Measured |
|---|---|---|
| Error against 40-digit values | 1.8e-15 | 2.2e-16 |
| Difference from PROJ 9.8.1, face coordinates | 1e-13 | 1.0e-15 |
| Forward after inverse, face coordinates | 4e-15 | 8.9e-16 |
| Round trip on the ground | 2e-8 m | 3.8e-09 m |
| Level 5 cell areas | equal to 1e-7 | 1.1e-8 |

**The derivative is not continuous.** It jumps across both diagonals of each face and across face
edges. Never take a slope, normal or flow direction from face-coordinate derivatives; see
*Geometry*.

## Surface cells

A cell is `(face, level, x, y)` — the `PatchId` type. Level L has 2^L × 2^L cells per face, `x`
counting along `u` and `y` along `v` from -1. Levels run from 0 (a whole face) to 28 (about 4 cm).
Every cell at a level has the solid angle 4π / (6 · 4^L).

The children of `(x, y)` are `(2x, 2y)`, `(2x+1, 2y)`, `(2x, 2y+1)`, `(2x+1, 2y+1)`, in that order.
Corners are listed counter-clockwise from low x, low y.

## Ownership

Every direction belongs to exactly one cell at each level. `cellAt(direction, level)` is the only
function that decides which, from the 3D direction alone. It takes no face, so an answer cannot
depend on the face a query came from.

1. Take the face whose outward axis has the largest component. On an exact tie, the lowest number.
2. Project onto it, and round `u` and `v` to the nearest of 2^44 + 1 equally spaced *ownership
   lines* from -1 to 1.
3. If either is now the first or last line, the point is on a cube edge or corner. The
   lowest-numbered face that meets there owns it; take the ownership lines again on that face, held
   within its range.
4. The cell index is the line number divided by the lines per cell, rounded down. A cell so owns its
   low-x and low-y sides. The last column and row also own the face's high side.

**Tolerance.** A point within 2^-44 of a cell boundary in face coordinates, about 0.3 µm on the
ground, counts as on it. The projection's error is some fifty times smaller, so a boundary point
gets one owner however it was computed. The rule cannot remove the place where a last bit decides,
only move it: from the boundaries, where grid points lie, to half a line spacing below them, where
none does.

**Consequences.**

- The owner at level L-1 is the parent of the owner at level L, always.
- A cell owns its centre, but not all of its corners.
- `qscForward` reports the nearest face. Within the tolerance of a cube edge that can differ from the
  owning face. Use `cellAt` for anything that names a cell.

## Neighbours

The eight directions are `e, ne, n, nw, w, sw, s, se`, counter-clockwise from +x. They are grid
directions in the cell's own face axes, not geographic ones.

A neighbour across a face edge comes with `turns`: a step along `d` in the old face's axes is a step
along `d` rotated counter-clockwise by `turns` quarter turns in the new face's. Crossings are only
ever rotations, never mirror images. Entries are `face / turns`:

| From face | e | n | w | s |
|---|---|---|---|---|
| 0 | 1 / 0 | 4 / 0 | 3 / 0 | 5 / 0 |
| 1 | 2 / 0 | 4 / 1 | 0 / 0 | 5 / 3 |
| 2 | 3 / 0 | 4 / 2 | 1 / 0 | 5 / 2 |
| 3 | 0 / 0 | 4 / 3 | 2 / 0 | 5 / 1 |
| 4 | 1 / 3 | 2 / 2 | 3 / 1 | 0 / 0 |
| 5 | 1 / 1 | 0 / 0 | 3 / 3 | 2 / 2 |

Three faces meet at a cube corner, so the diagonal past a face's corner cell does not exist. It is
returned as `{kind: 'missing'}`; every other neighbour is `{kind: 'cell', id, turns}`. There are 24
missing diagonals per level: three cells at each of eight corners.

## Bricks

A planet-fixed Cartesian lattice. Brick `(level, i, j, k)` fills `[i, i+1) × [j, j+1) × [k, k+1)`
brick sizes along x, y and z. The size is `brickVoxels · voxelMeters` from the planet's parameters,
16 m in both profiles. Ownership is a plain `floor`, exact because the size is a power of two; there
is no tolerance.

There is one level. The field is reserved, and any value but 0 is refused. A hierarchy would be a
new generatorVersion, not a wider ID.

`i`, `j` and `k` are in [-524288, 524287], which reaches 8,388 km from the centre, about 2,000 km
above the ground. A step off the lattice is an error.

## Packed IDs

Unsigned 64-bit integers, fields from the most significant bit down:

| Kind | Fields | Text |
|---|---|---|
| Patch | face 3, level 5, x 28, y 28 | `p` + 16 lowercase hexadecimal digits |
| Brick | level 4 (always 0), i 20, j 20, k 20 | `b` + 16 lowercase hexadecimal digits |

`i`, `j` and `k` are stored plus 524288. A brick ID therefore needs 60 bits. Integer order, text
order and field-by-field order are the same.

One ID has one encoding. The decoders refuse everything the encoders cannot produce: a face above 5,
a level above 28, an x or y outside its level, a brick level other than 0, a value outside 64 bits,
uppercase digits, a wrong length, the other kind's letter.

These are the packed forms of an ID. The canonical product encoding (`encoding/products.ts`) writes
the four fields separately and is unchanged.

## Geometry

Slopes, normals and flow directions come from 3D positions. `tangentStencil` gives four directions
around a point, `surfaceNormal` takes the four surface positions there, and `surfaceSlope` and
`flowDirection` follow from the normal. Slope is rise over run. A flow direction is a unit vector
tangent to the sphere, or null where the slope is below 1e-8, which is the rounding noise of a
position across a metre.

Grid neighbours may be used for a mesh normal, but they are not centred on their point at a diagonal
or an edge, which leaves an error of up to half a quad of curvature. Use the stencil for
authoritative slopes and routing.

## Open before the freeze

- The finest level (28) and the ownership spacing (2^44 per side) go together with the ID width.
- Brick size, voxel size, planet radius, finest patch level and formation-cell level are parameters.
  Sprint 07 confirmed them on the slice (`docs/numbers.md`); sprint 15 looks at the formation cell
  again. None of them changes a rule or a width here.
- The plan states no highest terrain or deepest cave. The tests use +90 km and -110 km; the widths
  allow far more.
