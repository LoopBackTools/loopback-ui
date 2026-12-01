import {
	Archive,
	Bell,
	Browser,
	Cloud,
	Code,
	Database,
	Globe,
	Queue,
	Square,
	User,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import type { Box } from "../model.ts";

/**
 * The tile a box shows at its left: a Phosphor glyph in a 32px square, tinted for what the box is
 * (spec §7.9). The flowchart family reads it from the box's words; architecture from its own icon; c4
 * from its element's kind. Class, state and er boxes have none.
 */
export type Tile =
	| "code"
	| "cylinder"
	| "queue"
	| "bucket"
	| "globe"
	| "bell"
	| "user"
	| "browser"
	| "square"
	| "cloud";

export interface TileOf {
	readonly tile: Tile;
	/** The glyph's colour; the tile is filled with it at 14% (`tileFill`). */
	readonly tint: string;
}

const AMBER = "#F2B65A";
const BLUE = "#7CC4FF";
const PURPLE = "#C4A7FF";
const GREEN = "#5FD49A";
const RED = "#FF6B5E";
const GREY = "#C4C4C8";

/** Each tile's glyph. The bucket is Phosphor's archive box: Phosphor draws no bucket. */
export const GLYPHS: Readonly<Record<Tile, Icon>> = {
	code: Code,
	cylinder: Database,
	queue: Queue,
	bucket: Archive,
	globe: Globe,
	bell: Bell,
	user: User,
	browser: Browser,
	square: Square,
	cloud: Cloud,
};

const TINTS: Readonly<Record<Tile, string>> = {
	code: AMBER,
	cylinder: BLUE,
	queue: PURPLE,
	bucket: GREEN,
	globe: GREY,
	bell: RED,
	user: GREY,
	browser: GREY,
	square: GREY,
	cloud: GREY,
};

/** The words that give a box its tile, a row of spec §7.9's table each, in the table's order. */
const WORDS: ReadonlyArray<readonly [Tile, ReadonlyArray<string>]> = [
	[
		"code",
		["worker", "service", "server", "api", "function", "lambda", "container", "backend", "app"],
	],
	["cylinder", ["database", "db", "d1", "sql", "sqlite", "postgres", "mysql", "kv", "table"]],
	["queue", ["queue", "kafka", "sqs", "stream", "topic"]],
	["bucket", ["bucket", "r2", "s3", "storage", "blob", "files"]],
	["globe", ["outside", "external", "third-party"]],
	["bell", ["alert", "slack", "email", "pager", "pagerduty", "sms", "on-call", "notify"]],
	["user", ["person", "user", "customer", "team"]],
	["browser", ["browser", "client", "phone", "mobile"]],
];

/** Each row's words as one pattern: whole words, case-blind, a hyphen ending a word as a space does. */
const PATTERNS = WORDS.map(
	([tile, words]) =>
		[tile, new RegExp(`(?<![a-z0-9])(?:${words.join("|")})(?![a-z0-9])`, "i")] as const,
);

/** The first row of the table any of `text`'s words is in. */
const tileIn = (text: string | undefined): Tile | undefined =>
	text === undefined ? undefined : PATTERNS.find(([, pattern]) => pattern.test(text))?.[0];

const tinted = (tile: Tile): TileOf => ({ tile, tint: TINTS[tile] });

/** A box's tile by its words: its second line's first, then its label's, else the plain square. */
const byWords = (box: Box): TileOf => tinted(tileIn(box.second) ?? tileIn(box.name) ?? "square");

/** Architecture's own icons, on the same tiles. */
const ARCHITECTURE: ReadonlyMap<string, Tile> = new Map([
	["server", "code"],
	["database", "cylinder"],
	["disk", "bucket"],
	["internet", "globe"],
	["cloud", "cloud"],
]);

/** An architecture service's tile: its own icon's, else by its words. */
const architectureTile = (box: Box): TileOf => {
	const own = box.icon === undefined ? undefined : ARCHITECTURE.get(box.icon);

	return own === undefined ? byWords(box) : tinted(own);
};

/**
 * A c4 element's tile by its kind: a person's is the user, the rest are software, a store's the
 * cylinder and a queue's the queue (Mermaid's element names them, `container_db`, `system_queue`).
 * An external element's is grey.
 */
const c4Tile = (box: Box): TileOf => {
	const tile: Tile =
		box.kind === "person"
			? "user"
			: box.shape.endsWith("_db")
				? "cylinder"
				: box.shape.endsWith("_queue")
					? "queue"
					: "code";

	return box.external === true ? { tile, tint: GREY } : tinted(tile);
};

/** The tile a box of a diagram of `type` shows, or none for a type whose boxes have no tile. */
export const tileOf = (type: string, box: Box): TileOf | undefined => {
	switch (type) {
		case "flowchart-v2":
		case "flowchart-elk":
		case "swimlane":
			return byWords(box);
		case "architecture":
			return architectureTile(box);
		case "c4":
			return c4Tile(box);
		default:
			return undefined;
	}
};

/** A tile's fill: its tint at 14% (`24` of `FF`). */
export const tileFill = (tint: string): string => `${tint}24`;
