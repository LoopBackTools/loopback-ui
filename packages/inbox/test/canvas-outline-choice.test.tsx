import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PartEditor } from "../src/diagram/canvas/editor.tsx";
import { boxFields } from "../src/diagram/canvas/edits.ts";
import { OFFERED } from "../src/diagram/canvas/outlines.ts";
import type { Box } from "../src/diagram/model.ts";
import { DiagramRail } from "../src/diagram/rail.tsx";
import type { RailProps } from "../src/diagram/rail.tsx";

afterEach(cleanup);

const DIAMOND: Box = {
	id: "b",
	name: "Ship?",
	lines: [],
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's word for a node's outline
	shape: "diamond",
};

describe("the box editor's Outline", () => {
	it("lists each offered outline by its name, its purpose its title, the box's own checked", () => {
		render(
			<PartEditor
				title="Edit box"
				fields={boxFields("flowchart-v2", DIAMOND, false)}
				phone={false}
				onSave={() => {}}
				onCancel={() => {}}
			/>,
		);

		const group = screen.getByRole("radiogroup", { name: "Outline" });
		const radios = within(group).getAllByRole("radio");

		expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual(
			OFFERED.map((each) => each.name),
		);
		expect(radios.map((radio) => radio.getAttribute("title"))).toEqual(
			OFFERED.map((each) => each.purpose),
		);
		expect(within(group).getByRole("radio", { checked: true })).toHaveAccessibleName("Diamond");
	});

	it("saves the outline picked", () => {
		const onSave = vi.fn();

		render(
			<PartEditor
				title="Edit box"
				fields={boxFields("flowchart-v2", DIAMOND, false)}
				phone={false}
				onSave={onSave}
				onCancel={() => {}}
			/>,
		);

		fireEvent.click(screen.getByRole("radio", { name: "Hexagon" }));
		expect(screen.getByRole("radio", { name: "Hexagon" })).toHaveAttribute("aria-checked", "true");
		fireEvent.click(screen.getByRole("button", { name: "Save" }));

		expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Ship?", outline: "hex" }));
	});
});

/** The rail of a canvas diagram, with the Add tool's outline wired where `outline` is given. */
const rail = (props: Partial<RailProps>) =>
	render(
		<DiagramRail
			family="canvas"
			readOnly={null}
			held={null}
			tool="select"
			onTool={() => {}}
			source={false}
			onSource={() => {}}
			onUndo={null}
			onRedo={null}
			zoom={1}
			onZoom={() => {}}
			phone={false}
			{...props}
		/>,
	);

describe("the Add tool's outline", () => {
	it("shows the outline a box is added in, Rectangle at first, and lets the person choose another", async () => {
		const onOutline = vi.fn();
		const onTool = vi.fn();
		rail({ outline: "rect", onOutline, onTool });

		const button = screen.getByRole("button", { name: "Box outline: Rectangle" });
		fireEvent.click(button);

		const menu = await screen.findByRole("menu");
		const items = within(menu).getAllByRole("menuitemradio");

		expect(items.map((item) => item.getAttribute("aria-label"))).toEqual(
			OFFERED.map((each) => each.name),
		);
		expect(items.map((item) => item.getAttribute("title"))).toEqual(
			OFFERED.map((each) => each.purpose),
		);
		expect(
			items.map((item) => item.querySelector("svg path")?.getAttribute("d") ?? ""),
		).not.toContain("");

		fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Cylinder" }));

		expect(onOutline).toHaveBeenCalledWith("cyl");
		expect(onTool).toHaveBeenCalledWith("box");
	});

	it("offers no outline where the host doesn't take one: another family, or a type with none", () => {
		rail({});

		expect(screen.queryByRole("button", { name: /^Box outline/ })).toBeNull();
	});
});
