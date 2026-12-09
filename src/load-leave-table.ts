import { hasLeaveTable, installLeaveTable, leaveTableId, leaveTableUrl, type LeaveContext } from "../shared/leave-table";

const pending = new Map<string, Promise<void>>();

export async function loadLeaveTable(template?: LeaveContext) {
  const id = leaveTableId(template);
  if (!id || hasLeaveTable(id)) return;
  let request = pending.get(id);
  if (!request) {
    request = fetch(leaveTableUrl(id)).then(async (response) => {
      if (!response.ok) throw new Error("Could not load the leave values.");
      installLeaveTable(id, new Uint8Array(await response.arrayBuffer()));
    }).finally(() => pending.delete(id));
    pending.set(id, request);
  }
  await request;
}
