import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { make } from "@loopbacktools/client";
import { Effect, Option, Stream } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vitest";
import { fileAtom, whoamiAtom } from "../src/state.ts";

/** The engine's own collector, which tests otherwise can't call. */
setFlagsFromString("--expose_gc");

const collect: () => void = runInNewContext("gc");

/** Lets the engine collect what nothing holds: a weak reference lasts until its job has ended. */
const collected = async () => {
	for (let round = 0; round < 3; round += 1) {
		await new Promise((done) => {
			setTimeout(done, 0);
		});
		collect();
	}
};

it("keeps an upload's atom for as long as its client, so a render after a collection doesn't load it again", async () => {
	const client = make({ baseUrl: "http://loopback.test", token: "token" });
	const first = fileAtom(client)("u-pricing", { id: "r1", owner: "ada" });
	await collected();
	expect(fileAtom(client)("u-pricing", { id: "r1", owner: "ada" })).toBe(first);
});

it("stops downloading a file once nothing shows it", async () => {
	// Each download's signal, as the client hands it to `fetch`; none of them ever lands.
	const downloads: Array<AbortSignal | null | undefined> = [];

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async (_url, init) => {
			downloads.push(init?.signal);

			return await new Promise<Response>(() => {});
		},
	});

	const registry = AtomRegistry.make();
	const unmount = registry.mount(fileAtom(client)("u-video", { id: "r1", owner: "ada" }));
	await vi.waitFor(() => expect(downloads).toHaveLength(1));
	expect(downloads[0]?.aborted).toBe(false);
	unmount();
	await vi.waitFor(() => expect(downloads[0]?.aborted).toBe(true));
});

/** Who `whoami` says is signed in, in these tests. */
const ADA = { space: "acme", actor: { id: "ada", name: "Ada Lovelace" }, credential: "person" };

it("retries a whoami that met the network, and knows who is signed in once it answers", async () => {
	let asked = 0;

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async () => {
			asked += 1;

			if (asked === 1) {
				throw new TypeError("Failed to fetch");
			}

			return Response.json(ADA);
		},
	});

	const registry = AtomRegistry.make();
	const unmount = registry.mount(whoamiAtom(client));
	// The first retry comes after half a second, give or take its jitter.
	await vi.waitFor(
		() => expect(AsyncResult.isSuccess(registry.get(whoamiAtom(client)))).toBe(true),
		{
			timeout: 2000,
		},
	);
	expect(AsyncResult.getOrElse(registry.get(whoamiAtom(client)), () => undefined)).toEqual(ADA);
	expect(asked).toBe(2);
	unmount();
});

it("keeps asking while Loopback says its core is on its way, past the network's retries, until it answers", async () => {
	vi.useFakeTimers();
	let asked = 0;

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async () => {
			asked += 1;

			// More refusals than a whoami that met the network is asked again for: five.
			return asked <= 8
				? Response.json(
						{ code: "core.retry_later", message: "Loopback is starting. Try again shortly." },
						{ status: 503, headers: { "Retry-After": "5" } },
					)
				: Response.json(ADA);
		},
	});

	const registry = AtomRegistry.make();
	const unmount = registry.mount(whoamiAtom(client));

	// Never failing meanwhile, so the page never says it couldn't say who is signed in.
	for (let second = 0; second < 120; second += 1) {
		await vi.advanceTimersByTimeAsync(1000);
		expect(AsyncResult.isFailure(registry.get(whoamiAtom(client)))).toBe(false);
	}

	expect(AsyncResult.getOrElse(registry.get(whoamiAtom(client)), () => undefined)).toEqual(ADA);
	expect(asked).toBe(9);
	unmount();
	vi.useRealTimers();
});

/**
 * A client whose whoami Loopback refuses `refusals` times as its core is on its way, with `retryAfter`
 * as the `Retry-After` it sends, if any, then answers; with the time, in ms, it was asked each time.
 */
const comingUp = (refusals: number, retryAfter?: string) => {
	const asked: Array<number> = [];
	const headers = new Headers();

	if (retryAfter !== undefined) {
		headers.set("Retry-After", retryAfter);
	}

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async () => {
			asked.push(Date.now());

			return asked.length <= refusals
				? Response.json(
						{ code: "core.retry_later", message: "Loopback is starting. Try again shortly." },
						{ status: 503, headers },
					)
				: Response.json(ADA);
		},
	});

	return { client, asked };
};

/** Has the page hold whoami for `ms` on fake timers, and says whether it ever failed meanwhile. */
const held = async (client: ReturnType<typeof make>, ms: number) => {
	const registry = AtomRegistry.make();
	const unmount = registry.mount(whoamiAtom(client));
	let failed = false;

	for (let at = 0; at < ms; at += 100) {
		await vi.advanceTimersByTimeAsync(100);
		failed ||= AsyncResult.isFailure(registry.get(whoamiAtom(client)));
	}

	const answered = AsyncResult.getOrElse(registry.get(whoamiAtom(client)), () => undefined);
	unmount();

	return { failed, answered };
};

it("waits as long as Loopback's Retry-After asks before asking whoami again", async () => {
	vi.useFakeTimers();
	const { client, asked } = comingUp(1, "30");
	const registry = AtomRegistry.make();
	const unmount = registry.mount(whoamiAtom(client));
	await vi.advanceTimersByTimeAsync(29_900);
	expect(asked).toHaveLength(1);
	await vi.advanceTimersByTimeAsync(200);
	expect(asked).toHaveLength(2);
	expect(AsyncResult.getOrElse(registry.get(whoamiAtom(client)), () => undefined)).toEqual(ADA);
	unmount();
	vi.useRealTimers();
});

it("asks whoami again as soon as Retry-After says, however long it has waited", async () => {
	vi.useFakeTimers();
	// Backing off as before, eight refusals would take about 45 seconds; two apart, they take 16.
	const { client, asked } = comingUp(8, "2");
	const { failed, answered } = await held(client, 17_000);
	expect(failed).toBe(false);
	expect(answered).toEqual(ADA);
	expect(asked.slice(1).map((at, index) => at - (asked[index] ?? 0))).toEqual(Array(8).fill(2000));
	vi.useRealTimers();
});

it("waits at least half a second where Retry-After asks for none", async () => {
	vi.useFakeTimers();
	const { client, asked } = comingUp(1_000_000, "0");
	const { failed } = await held(client, 5000);
	expect(failed).toBe(false);
	expect(asked.length).toBeGreaterThan(1);
	expect(asked.length).toBeLessThanOrEqual(11);
	vi.useRealTimers();
});

it("backs off as before, at most ten seconds apart, where Loopback sends no Retry-After", async () => {
	vi.useFakeTimers();
	// Doubling from half a second, give or take a fifth, eight waits come to 45 seconds at most 56.
	const { client, asked } = comingUp(8);
	const { failed, answered } = await held(client, 60_000);
	expect(failed).toBe(false);
	expect(answered).toEqual(ADA);
	expect(asked).toHaveLength(9);
	const waits = asked.slice(1).map((at, index) => at - (asked[index] ?? 0));
	expect(Math.max(...waits)).toBeLessThanOrEqual(10_000);
	expect(waits[0]).toBeLessThan(1000);
	vi.useRealTimers();
});

it("keeps a whoami refused for another reason as a failure, never as no one", async () => {
	let asked = 0;

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async () => {
			asked += 1;

			return Response.json({ code: "ask.denied", message: "Not yours." }, { status: 403 });
		},
	});

	const registry = AtomRegistry.make();
	const unmount = registry.mount(whoamiAtom(client));
	await vi.waitFor(() =>
		expect(AsyncResult.isFailure(registry.get(whoamiAtom(client)))).toBe(true),
	);
	expect(asked).toBe(1);
	unmount();
});

/**
 * What the client says of the code that answered whoami, once it has, for a response naming the
 * revision after the one the client's own request names, as `written` writes it.
 */
const updateAfter = async (written: (later: number) => string) => {
	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async (_input, init) => {
			const own = Number(new Headers(init?.headers).get("Loopback-Revision"));
			expect(own).toBeGreaterThan(0);

			return Response.json(ADA, { headers: { "Loopback-Revision": written(own + 1) } });
		},
	});

	await Effect.runPromise(client.whoami);

	return await Effect.runPromise(Stream.runHead(client.update));
};

it("requires an update once a response names a later revision as the server writes it", async () => {
	expect(await updateAfter(String)).toEqual(Option.some("required"));
});

it.each<[string, (later: number) => string]>([
	["with a leading zero", (later) => `0${later}`],
	["with a decimal point", (later) => `${later}.0`],
	["in hexadecimal", (later) => `0x${later.toString(16)}`],
	["with an exponent", (later) => `${later}e0`],
	["with a sign", (later) => `+${later}`],
])(
	"takes a revision written %s for no later revision, as no server writes it so",
	async (_, written) => {
		expect(await updateAfter(written)).toEqual(Option.some("none"));
	},
);
