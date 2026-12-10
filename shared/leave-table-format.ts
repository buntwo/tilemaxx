export const compressedLeaveTableSuffix = ".shuffle.gz";

export function leaveTableLayout(bytes: Uint8Array) {
  if (bytes.byteLength < 16) throw new Error("Invalid leave table.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(0, true);
  const values = 8 + 4 * size;
  if (size < 2 || values > bytes.byteLength) throw new Error("Invalid leave table.");
  const count = view.getUint32(values - 4, true);
  if (!count || values + 4 * count !== bytes.byteLength) {
    throw new Error("Invalid leave table.");
  }
  return { view, size, values, count };
}

export function reorderLeaveTableValues(bytes: Uint8Array, order: "shuffle" | "restore") {
  const { values, count } = leaveTableLayout(bytes);
  const result = new Uint8Array(bytes.byteLength);
  result.set(bytes.subarray(0, values));
  // Keep the graph intact. Group equal byte positions in the float32 scores
  // so gzip can exploit repetition, then restore the original layout to read it.
  const shuffle = order === "shuffle";
  const readStride = shuffle ? 4 : 1;
  const writeStride = shuffle ? 1 : 4;
  for (let byte = 0; byte < 4; byte++) {
    let read = values + byte * (shuffle ? 1 : count);
    let write = values + byte * (shuffle ? count : 1);
    for (let index = 0; index < count; index++) {
      result[write] = bytes[read];
      read += readStride;
      write += writeStride;
    }
  }
  return result;
}
