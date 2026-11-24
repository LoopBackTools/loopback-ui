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

/** What the client says of the code that answered whoami, once it has, for a response naming `revision`. */
const updateAfter = async (revision: string) => {
	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async () => Response.json(ADA, { headers: { "Loopback-Revision": revision } }),
	});

	await Effect.runPromise(client.whoami);

	return await Effect.runPromise(Stream.runHead(client.update));
};

it("requires an update once a response names a later revision as the server writes it", async () => {
	expect(await updateAfter("5")).toEqual(Option.some("required"));
});

it.each(["05", "5.0", "0x5", "5e0", "+5"])(
	"takes a revision written as %j for no later revision, as no server writes it so",
	async (revision) => {
		expect(await updateAfter(revision)).toEqual(Option.some("none"));
	},
);
