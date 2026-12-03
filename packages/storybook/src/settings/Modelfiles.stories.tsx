import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { createModelfilesMock, modelfilesMixedSeed } from "../../../../scripts/ui-harness-modelfiles";
import { Modelfiles } from "../../../../shell/src/ui/features/models/Modelfiles";
import type { MockApiParameters } from "../mock/fetch-mock";

/**
 * Settings → Models → Modelfiles against the mock sidecar: every file in the
 * folder with its status, and Enable or Disable on each. `inApp` picks the
 * folder action: Show in Finder in the app, Copy in a browser.
 */
const meta = {
  title: "Settings/Modelfiles",
  component: Modelfiles,
  decorators: [(Story) => <div className="sb-pane"><Story /></div>],
  args: { inApp: true },
} satisfies Meta<typeof Modelfiles>;
export default meta;
type Story = StoryObj<typeof meta>;

const state = (mockApi: MockApiParameters, play?: Story["play"]): Story => ({ parameters: { mockApi }, play });
const rowOf = async (canvasElement: HTMLElement, name: string): Promise<HTMLElement> => {
  const label = await within(canvasElement).findByText(name, { selector: ".modelfile-row__name" });
  const row = label.closest("li");
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}`);
  return row;
};
const mixed = createModelfilesMock(modelfilesMixedSeed);

/** Active, invalid (with its reason), conflict, unavailable, and one disabled. */
export const Files = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  for (const entry of mixed.list().files) {
    const row = await rowOf(canvasElement, entry.name);
    await expect(row).toHaveAttribute("data-state", entry.state);
  }
  await expect(within(await rowOf(canvasElement, "old-experiment")).getByRole("button", { name: "Enable old-experiment" })).toBeVisible();
});

/** In a browser, which can't open a folder: the path with Copy. */
export const InBrowser: Story = {
  ...state({ scenario: "signed-in" }),
  args: { inApp: false },
};

/** An active file whose model can't take some of its settings. */
export const ActiveWithWarnings = state({
  scenario: "signed-in",
  overrides: { "/settings/api/modelfiles": { status: 200, body: mixed.list("deep-think") } },
});

/** First run: the folder is empty; the empty state says where it is and opens it. */
export const Empty = state({ scenario: "modelfiles-empty" });
export const EmptyInBrowser: Story = {
  ...state({ scenario: "modelfiles-empty" }),
  args: { inApp: false },
};

export const Loading = state({ overrides: { "/settings/api/modelfiles": "hang" } });
export const LoadError = state({
  overrides: {
    "/settings/api/modelfiles": { status: 500, body: { error: { message: "EACCES: permission denied, scandir '/Users/you/.local/share/maximal/models'" } } },
  },
});

/** Disable is under way: the button says so and waits. */
export const TogglePending = state(
  { scenario: "signed-in", overrides: { "/settings/api/modelfiles/fast-review": "hang" } },
  async ({ canvasElement }) => {
    const row = await rowOf(canvasElement, "fast-review");
    await userEvent.click(within(row).getByRole("button", { name: "Disable fast-review" }));
    await expect(await within(row).findByRole("button", { name: "Disabling…" })).toBeDisabled();
  },
);

/** Maximal refused: its own message says why, and nothing moved. */
export const ToggleError = state(
  {
    scenario: "signed-in",
    overrides: {
      "/settings/api/modelfiles/old-experiment": {
        status: 409,
        body: {
          error: {
            message: "old-experiment.Modelfile is already in the models folder; rename or remove one of them first.",
            type: "invalid_request_error",
          },
        },
      },
    },
  },
  async ({ canvasElement }) => {
    const row = await rowOf(canvasElement, "old-experiment");
    await userEvent.click(within(row).getByRole("button", { name: "Enable old-experiment" }));
    await expect(await within(row).findByText("Couldn't enable old-experiment")).toBeVisible();
    await expect(within(row).getByText(/already in the models folder/)).toBeVisible();
    await expect(row).toHaveAttribute("data-state", "disabled");
  },
);

/** Disable moves the file and the list follows from `modelfiles.changed`. */
export const ToggleLive = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  await userEvent.click(within(await rowOf(canvasElement, "fast-review")).getByRole("button", { name: "Disable fast-review" }));
  await waitFor(async () => expect(await rowOf(canvasElement, "fast-review")).toHaveAttribute("data-state", "disabled"));
});
