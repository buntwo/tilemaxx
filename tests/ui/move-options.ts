import { screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

export async function openMoveOptions(user: ReturnType<typeof userEvent.setup>, panel = "Possible moves") {
  const results = within(screen.getByRole("region", { name: panel }));
  const summary = await results.findByText("Options", { selector: "summary" });
  const menu = summary.closest("details")!;
  if (!menu.open) await user.click(summary);
  return within(menu);
}

export async function chooseMoveOption(
  user: ReturnType<typeof userEvent.setup>,
  name: string | RegExp,
  panel?: string,
) {
  const options = await openMoveOptions(user, panel);
  await user.click(await options.findByRole("button", { name }));
}
