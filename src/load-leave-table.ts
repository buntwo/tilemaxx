import { hasLeaveTable, installLeaveTable, leaveTableId, leaveTableUrl, type LeaveContext } from "../shared/leave-table";

const pending = new Map<string, Promise<string>>();
const versions = new Map<string, string>();

export async function loadLeaveTable(template?: LeaveContext) {
  const id = leaveTableId(template);
  if (!id) return "heuristic";
  if (hasLeaveTable(id)) return versions.get(id) ?? id;
  let request = pending.get(id);
  if (!request) {
    request = fetch(leaveTableUrl(id)).then(async (response) => {
      if (!response.ok) throw new Error("Could not load the leave values.");
      const bytes = new Uint8Array(await response.arrayBuffer());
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
