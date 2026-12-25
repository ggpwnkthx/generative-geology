// Where water goes over a set of samples, how much of it, and what it erodes.
//
// These are the inner loops of both refinement jobs. All of them visit samples in an order that
// follows from the heights and the sample numbers alone.

export type Routing = {
  /** The sample each one's water goes to, or -1 for an outlet and for samples left out. */
  readonly receiver: Int32Array;
  /** The samples in the order the flood reached them: every receiver before its sources. */
  readonly order: Int32Array;
  /** Heights with every hollow filled, so that each sample stands above its receiver. */
  readonly filled: Float64Array;
};

/** The least fall from a sample to its receiver, in metres. */
const LEAST_FALL = 0.01;

/**
 * Finds a way down to the outlet for every sample (priority flood).
 *
 * Water rises from the outlet and always spills into the lowest ground beside what it has already
 * covered, so each sample drains to its lowest covered neighbour, and a hollow drains over its
 * lowest rim. Samples the outlet cannot reach drain to the lowest among themselves.
 *
 * @param own 1 for the samples that take part.
 */
export function routeWater(
  height: Float64Array,
  neighbors: Int32Array,
  own: Uint8Array,
  outlet: number,
): Routing {
  const count = height.length;
  const receiver = new Int32Array(count).fill(-1);
  const filled = Float64Array.from(height);
  const seen = new Uint8Array(count);
  let total = 0;
  for (let i = 0; i < count; i++) total += own[i]!;
  const order = new Int32Array(total);
  let ordered = 0;

  // A binary heap of samples: lowest filled height first, then lowest number.
  const heap = new Int32Array(total + 1);
  let size = 0;
  const before = (a: number, b: number): boolean => {
    const ha = filled[a]!;
    const hb = filled[b]!;
    return ha < hb || (ha === hb && a < b);
  };
  const push = (sample: number): void => {
    let at = size++;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!before(sample, heap[parent]!)) break;
      heap[at] = heap[parent]!;
      at = parent;
    }
    heap[at] = sample;
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap[--size]!;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= size) break;
      if (child + 1 < size && before(heap[child + 1]!, heap[child]!)) child++;
      if (!before(heap[child]!, last)) break;
      heap[at] = heap[child]!;
      at = child;
    }
    heap[at] = last;
    return top;
  };

  let start = outlet;
  while (ordered < total) {
    if (start < 0) {
      for (let i = 0; i < count; i++) {
        if (own[i] === 1 && seen[i] === 0 && (start < 0 || height[i]! < height[start]!)) start = i;
      }
    }
    seen[start] = 1;
    push(start);
    start = -1;
    while (size > 0) {
      const sample = pop();
      order[ordered++] = sample;
      const level = filled[sample]! + LEAST_FALL;
      for (let k = 8 * sample; k < 8 * sample + 8; k++) {
        const next = neighbors[k]!;
        if (next < 0 || own[next] === 0 || seen[next] === 1) continue;
        seen[next] = 1;
        receiver[next] = sample;
        if (filled[next]! < level) filled[next] = level;
        push(next);
      }
    }
  }
  return {receiver, order, filled};
}

/** Adds up water downstream: `supply` is what falls on or enters at each sample. */
export function accumulateFlow(routing: Routing, supply: Float64Array): Float64Array {
  const {receiver, order} = routing;
  const flow = Float64Array.from(supply);
  for (let i = order.length - 1; i >= 0; i--) {
    const sample = order[i]!;
    const next = receiver[sample]!;
    if (next >= 0) flow[next] = flow[next]! + flow[sample]!;
  }
  return flow;
}

/**
 * Lowers each sample towards its receiver, the more so the more water it carries: one implicit
 * step of the stream-power law, from the outlet upstream. The result falls from every sample to
 * its receiver, because the filled heights do.
 *
 * Samples marked in `fixed` keep their height; so does everything at or below `floor`, where
 * rivers no longer cut.
 */
export function erodeDownstream(
  routing: Routing,
  flow: Float64Array,
  strength: number,
  fixed: Uint8Array,
  floor: number,
): Float64Array {
  const {receiver, order, filled} = routing;
  const bed = Float64Array.from(filled);
  for (let i = 0; i < order.length; i++) {
    const sample = order[i]!;
    const next = receiver[sample]!;
    if (next < 0 || fixed[sample] === 1 || filled[sample]! <= floor) continue;
    const base = bed[next]! > floor ? bed[next]! : floor;
    const pull = strength * Math.sqrt(flow[sample]!);
    const lowered = (filled[sample]! + pull * base) / (1 + pull);
    bed[sample] = lowered > bed[next]! ? lowered : filled[sample]!;
  }
  return bed;
}

/**
 * Splits a drainage tree into parts of at most `most` samples, each of them a catchment or what is
 * left of one below its upstream parts.
 *
 * Going downstream, a sample whose unsplit catchment would grow past the limit has its largest
 * side branches cut off until the rest fits. Returns the outlet of each sample's part.
 */
export function splitCatchments(routing: Routing, count: number, most: number): Int32Array {
  const {receiver, order} = routing;
  const size = new Float64Array(count);
  const cut = new Uint8Array(count);
  const sources: number[][] = [];
  for (let i = 0; i < count; i++) sources.push([]);
  for (let i = 0; i < order.length; i++) {
    const sample = order[i]!;
    if (receiver[sample]! >= 0) sources[receiver[sample]!]!.push(sample);
    else cut[sample] = 1;
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const sample = order[i]!;
    const branches = sources[sample]!;
    let total = 1;
    for (const branch of branches) total += size[branch]!;
    while (total > most) {
      let largest = -1;
      for (const branch of branches) {
        if (cut[branch] === 1) continue;
        if (largest < 0 || size[branch]! > size[largest]! || (size[branch] === size[largest] && branch < largest)) {
          largest = branch;
        }
      }
      cut[largest] = 1;
      total -= size[largest]!;
    }
    size[sample] = total;
  }
  const outlet = new Int32Array(count).fill(-1);
  for (let i = 0; i < order.length; i++) {
    const sample = order[i]!;
    outlet[sample] = cut[sample] === 1 ? sample : outlet[receiver[sample]!]!;
  }
  return outlet;
}
