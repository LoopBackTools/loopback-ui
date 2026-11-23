import type { KnownAsk } from "../src/asks.ts";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER } from "./host.tsx";
import { at, KINDS } from "./kinds.ts";

const REASON = "The agent didn't come back";

afterEach(cleanup);

/** An ask of a kind, closed by the hooks job (`expiry`) or by its agent, with the same words. */
const closedBy = (ask: KnownAsk, origin: "expiry" | "agent"): KnownAsk => ({
	...ask,
	status: "closed",
	waiting: false,
	closedAt: at,
	thread: [{ author: "agent", closed: REASON, origin, at }],
});

const show = (ask: KnownAsk) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

describe.each(KINDS)("a %s closed by expiry", (_name, make) => {
	it("reads as the server's close: no agent in the header, the reason in the close's own words", async () => {
		show(closedBy(make(false), "expiry"));
		const reason = await screen.findByRole("region", { name: "Why it closed" });
		expect(within(reason).getByText(REASON)).toBeVisible();
		expect(screen.getByText(/^Closed (at|on|yesterday|today)?/)).toBeVisible();
		expect(screen.queryByText(/Closed by/)).toBeNull();
		expect(screen.queryByRole("region", { name: /'s reason$/ })).toBeNull();
	});

	it("still reads as the agent's when the agent closed it", async () => {
		show(closedBy(make(false), "agent"));
		expect(await screen.findByRole("region", { name: /'s reason$/ })).toBeVisible();
		expect(screen.getByText(/^Closed by /)).toBeVisible();
		expect(screen.queryByRole("region", { name: "Why it closed" })).toBeNull();
	});
});
