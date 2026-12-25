// Refinements in shared memory.
//
// A sub-basin is 5.6 MB and every patch and brick in it reads it, on whichever worker is free. In
// shared memory it exists once, and sending it to a worker costs microseconds. Nobody writes to it
// after it was made here.

type Numbers = Float64Array | Float32Array | Int32Array | Uint32Array | Uint16Array | Uint8Array;

/** A copy of plain data in which every typed array lies in shared memory. */
export function shareArrays<T>(value: T): T {
  if (ArrayBuffer.isView(value)) {
    const from = value as unknown as Numbers;
    const Type = from.constructor as new (buffer: SharedArrayBuffer) => Numbers;
    const copy = new Type(new SharedArrayBuffer(from.byteLength));
    copy.set(from);
    return copy as unknown as T;
  }
  if (Array.isArray(value)) return value.map(shareArrays) as unknown as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shareArrays(entry)])) as T;
  }
  return value;
}

/** How many bytes the typed arrays in some plain data hold. */
export function arrayBytes(value: unknown): number {
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (typeof value !== 'object' || value === null) return 0;
  let bytes = 0;
  for (const entry of Object.values(value)) bytes += arrayBytes(entry);
  return bytes;
}
