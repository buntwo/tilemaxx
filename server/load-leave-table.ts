import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasLeaveTable, installLeaveTable, leaveTableId, leaveTableUrl, type LeaveContext } from "../shared/leave-table";

export function loadLeaveTable(root: string, template?: LeaveContext) {
  const id = leaveTableId(template);
  if (id && !hasLeaveTable(id)) installLeaveTable(id, readFileSync(join(root, "public", leaveTableUrl(id))));
}
