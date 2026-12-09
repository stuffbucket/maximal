import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import {
  createModelfilesMock,
  modelfilesMixedSeed,
  modelfilesTwinsSeed,
} from "../../../../scripts/ui-harness-modelfiles";
import { Modelfiles } from "../../../../shell/src/ui/features/models/Modelfiles";
import type { MockApiParameters } from "../mock/fetch-mock";

/**
 * Settings → Models → Modelfiles against the mock sidecar: the folder as a
 * table like Connectors (name, FROM, status), and each file in the same
 * detail dialog with its on/off switch. `inApp` picks the folder action:
 * Show in Finder in the app, Copy in a browser.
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
  await within(canvasElement).findByRole("button", { name: new RegExp(`^${name}`) });
  const row = canvasElement.querySelector(`tr[data-modelfile="${name}"]`);
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}`);
  return row;
};
/** Opens `name`'s detail dialog (rendered in the top layer, inside the canvas). */
const openDetail = async (canvasElement: HTMLElement, name: string): Promise<HTMLElement> => {
  await userEvent.click(within(await rowOf(canvasElement, name)).getByRole("button", { name: new RegExp(`^${name}`) }));
  return await within(canvasElement).findByRole("dialog", { name });
};
const mixed = createModelfilesMock(modelfilesMixedSeed);
const twins = createModelfilesMock(modelfilesTwinsSeed).list().files;

/** Active, invalid, conflict, unavailable, and one disabled, each with its status. */
export const Files = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  for (const entry of mixed.list().files) {
    await expect(await rowOf(canvasElement, entry.name)).toHaveAttribute("data-state", entry.state);
  }
});

/** In a browser, which can't open a folder: the path with Copy. */
export const InBrowser: Story = {
  ...state({ scenario: "signed-in" }),
  args: { inApp: false },
};

/** A file opened: its names (ALIAS included), FROM, policy, path and text. */
export const Detail = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  const dialog = within(await openDetail(canvasElement, "fast-review"));
  await expect(dialog.getByText("fast-review, review, gpt-5.6-luna-review")).toBeVisible();
  await expect(dialog.getByText("Dropped quietly")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "On" })).toBeChecked();
});

/** An active file whose model can't take some of its settings: a mark in the
 *  list, and the settings listed in the detail. */
export const ActiveWithWarnings = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  const row = await rowOf(canvasElement, "deep-think");
  await expect(within(row).getByRole("img", { name: "Some settings are switched off for this model" })).toBeVisible();
  const dialog = within(await openDetail(canvasElement, "deep-think"));
  await expect(dialog.getByRole("heading", { name: "Settings switched off for this model" })).toBeVisible();
  await expect(dialog.getByText(/top_k is switched off/)).toBeVisible();
});

/** A file that isn't served: the detail says why. */
export const DetailUnavailable = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  const dialog = within(await openDetail(canvasElement, "retired-sonnet"));
  await expect(dialog.getByText(/isn't in the model catalog/)).toBeVisible();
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

/** Switching off is under way: the dialog says it's saving. */
export const TogglePending = state(
  { scenario: "signed-in", overrides: { "/settings/api/modelfiles/fast-review": "hang" } },
  async ({ canvasElement }) => {
    const dialog = within(await openDetail(canvasElement, "fast-review"));
    await userEvent.click(dialog.getByRole("checkbox", { name: "On" }));
    await expect(await dialog.findByText("Saving…")).toBeVisible();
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
            message: "\"old-experiment\" can't be enabled: /Users/you/.local/share/maximal/models/old-experiment.Modelfile is already there. Rename or remove one of them.",
            type: "invalid_request_error",
          },
        },
      },
    },
  },
  async ({ canvasElement }) => {
    const dialog = within(await openDetail(canvasElement, "old-experiment"));
    await userEvent.click(dialog.getByRole("checkbox", { name: "Off" }));
    await expect(await dialog.findByText("Couldn't enable old-experiment")).toBeVisible();
    // The message, and again in the technical details.
    await expect(dialog.getAllByText(/is already there/)[0]).toBeVisible();
    await expect(await rowOf(canvasElement, "old-experiment")).toHaveAttribute("data-state", "disabled");
  },
);

/** Switching a file off moves it; the list and the open dialog follow from
 *  `modelfiles.changed`. */
export const ToggleLive = state({ scenario: "signed-in" }, async ({ canvasElement }) => {
  const dialog = within(await openDetail(canvasElement, "fast-review"));
  await userEvent.click(dialog.getByRole("checkbox", { name: "On" }));
  await waitFor(async () => expect(await rowOf(canvasElement, "fast-review")).toHaveAttribute("data-state", "disabled"));
  await expect(await dialog.findByRole("checkbox", { name: "Off" })).not.toBeChecked();
});

/** Two files share a name, one in models/ and one in models/disabled/: each
 *  row opens its own file, and the disabled one can't be enabled while the
 *  other is there. */
export const Twins = state({ scenario: "modelfiles-twins" }, async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await canvas.findAllByRole("button", { name: /^quick-chat/ });
  for (const entry of twins) {
    const row = canvasElement.querySelector(`tr[data-file="${entry.file}"]`);
    if (!(row instanceof HTMLElement)) throw new Error(`No row for ${entry.file}`);
    await expect(row).toHaveAttribute("data-state", entry.state);
    const open = within(row).getByRole("button", { name: /^quick-chat/ });
    await userEvent.click(open);
    const dialog = within(await canvas.findByRole("dialog", { name: "quick-chat" }));
    await expect(dialog.getByText(entry.file)).toBeVisible();
    if (entry.disabled) {
      await userEvent.click(dialog.getByRole("checkbox", { name: "Off" }));
      await expect(await dialog.findByText("Couldn't enable quick-chat")).toBeVisible();
      await expect(dialog.getAllByText(/is already there/)[0]).toBeVisible();
    }
    // Closing hands focus back to this file's row, not its twin's.
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(open).toHaveFocus());
  }
});
