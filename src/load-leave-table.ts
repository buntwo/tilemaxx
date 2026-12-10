import { hasLeaveTable, installLeaveTable, leaveTableId, leaveTableUrl, type LeaveContext } from "../shared/leave-table";
import { compressedLeaveTableSuffix, reorderLeaveTableValues } from "../shared/leave-table-format";

const pending = new Map<string, Promise<string>>();
const versions = new Map<string, string>();

export async function loadLeaveTable(template?: LeaveContext) {
  const id = leaveTableId(template);
  if (!id) return "heuristic";
  if (hasLeaveTable(id)) return versions.get(id) ?? id;
  let request = pending.get(id);
  if (!request) {
    const path = leaveTableUrl(id) + (import.meta.env.PROD ? compressedLeaveTableSuffix : "");
    request = fetch(path).then(async (response) => {
      if (!response.ok) throw new Error("Could not load the leave values.");
      const payload = import.meta.env.PROD
        ? new Response(response.body!.pipeThrough(new DecompressionStream("gzip")))
        : response;
      const data = new Uint8Array(await payload.arrayBuffer());
      const bytes = import.meta.env.PROD ? reorderLeaveTableValues(data, "restore") : data;
      installLeaveTable(id, bytes);
      let hash = 2166136261;
      for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
      const version = `${id}:${bytes.length}:${hash}`;
      versions.set(id, version);
      return version;
    }).finally(() => pending.delete(id));
    pending.set(id, request);
  }
  return request;
}
