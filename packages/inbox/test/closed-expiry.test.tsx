import type { KnownAsk } from "../src/asks.ts";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER } from "./host.tsx";
import { at, KINDS } from "./kinds.ts";

/** Whatever the server words its close with: the inbox shows its words as they come. */
const REASON = "The agent didn't respond";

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
	it("reads as the server's close: no agent in the header, the close's own line with no heading", async () => {
		show(closedBy(make(false), "expiry"));
		expect(await screen.findByText(REASON)).toBeVisible();
		expect(screen.getByText(/^Closed (at|on|yesterday|today)?/)).toBeVisible();
		expect(screen.queryByText(/Closed by/)).toBeNull();
		expect(screen.queryByText(/Why it closed/)).toBeNull();
		expect(screen.queryByRole("region", { name: /reason|why/i })).toBeNull();
		expect(screen.queryByRole("heading", { name: /reason|why/i })).toBeNull();
	});

	it("still reads as the agent's when the agent closed it", async () => {
		show(closedBy(make(false), "agent"));
		const reason = await screen.findByRole("region", { name: /'s reason$/ });
		expect(within(reason).getByRole("heading", { name: /'s reason$/ })).toBeVisible();
		expect(within(reason).getByText(REASON)).toBeVisible();
		expect(screen.getByText(/^Closed by /)).toBeVisible();
		expect(screen.queryByText(/Why it closed/)).toBeNull();
	});
});
