import { Data, Predicate, Schema } from "effect";
import { decodeString } from "micromark-util-decode-string";

/**
 * A diagram type's db, as Mermaid's parse leaves it: each type has a class of its own and Mermaid
 * exports no type for any, so a reader reaches it only through the methods it names, and decodes
 * every answer (`ask`).
 */
export interface Db {
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type, quality/no-unsafe-dictionary-type -- Mermaid gives each diagram type's db its own class and no shared type; every answer read from one is decoded by a schema
	readonly [method: string]: unknown;
}

export const isDb = (value: unknown): value is Db => Predicate.isObject(value);

/**
 * One of a db's methods failed after Mermaid's parse, as a gantt's `getTasks` does when it works out
 * a date it can't read. Whether that is Mermaid refusing the diagram depends on whether Mermaid's own
 * drawing calls the method (`DRAWN`).
 */
export class Refused extends Data.TaggedError("Refused")<{
	readonly message: string;
	readonly method: string;
	readonly cause: unknown;
}> {}

export const isRefused = (value: unknown): value is Refused => Predicate.isTagged(value, "Refused");

/**
 * The db methods the readers call that Mermaid 12.3.0's own drawing of each type calls too, read
 * from each type's renderer (a test pins every one against Mermaid's code). Where one fails, the
 * drawing fails with it, so Mermaid has refused the source. A method only a reader calls (er's
 * `getEntities`, a gantt's `getSections`, a sankey's `getLinks`) failing is the reader's own failure:
 * a source Mermaid draws is never refused for it.
 */
export const DRAWN: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["flowchart-v2", new Set(["getData", "getDirection"])],
	["flowchart-elk", new Set(["getData", "getDirection"])],
	["swimlane", new Set(["getData", "getDirection"])],
	["classDiagram", new Set(["getClasses", "getData"])],
	["stateDiagram", new Set(["getData"])],
	["er", new Set(["getData", "getDirection"])],
	["architecture", new Set(["getServices", "getJunctions", "getGroups", "getEdges"])],
	["c4", new Set(["getC4ShapeArray", "getBoundaries", "getRels"])],
	["sequence", new Set(["getActors", "getActorKeys", "getMessages", "getBoxes"])],
	["gantt", new Set(["getAxisFormat", "getDateFormat", "getTasks", "getExcludes"])],
	["pie", new Set(["getSections"])],
	["xychart", new Set(["getXYChartData"])],
	["quadrantChart", new Set(["getQuadrantData"])],
	["sankey", new Set<string>()],
	["radar", new Set(["getAxes", "getCurves"])],
	["treemap", new Set(["getRoot"])],
	["packet", new Set(["getConfig", "getPacket"])],
	["journey", new Set(["getTasks"])],
	["venn", new Set(["getSubsetData"])],
	["wardley", new Set(["getWardleyData"])],
]);

/**
 * What one of a db's methods answers, decoded by its schema. A method that fails throws `Refused`,
 * naming it. A db without the method, or one that answers something else, fails the read: Mermaid
 * is pinned, so either means it changed, and a reader never guesses at what it holds.
 */
export const ask = <S extends Schema.Decoder<unknown>>(
	db: Db,
	method: string,
	schema: S,
): S["Type"] => {
	const found = db[method];

	if (!Predicate.isFunction(found)) {
		throw new Error(`Mermaid's db has no ${method}.`);
	}

	let answer: unknown;

	try {
		answer = found.call(db);
	} catch (error) {
		throw new Refused({
			message: Predicate.isError(error) ? error.message : `Mermaid's ${method} failed.`,
			method,
			cause: error,
		});
	}

	return Schema.decodeUnknownSync(schema)(answer);
};

/** Text Mermaid keeps as `{ text }`, as c4 keeps every label. */
export const Text = Schema.Struct({ text: Schema.String });

/** A field Mermaid leaves out, or sets to `null` or `undefined` where it has none. */
export const Maybe = <S extends Schema.Constraint>(schema: S) =>
	Schema.optional(Schema.NullOr(schema));

/**
 * Mermaid's placeholder for an entity the source writes: it reads `#quot;` as `ﬂ°quot¶ß` and `#35;`
 * as `ﬂ°°35¶ß`, keeps that in its db, and turns it into the HTML reference (`&quot;`, `&#35;`) only
 * as it draws.
 */
const PLACEHOLDER = /ﬂ°(°?)(\w+)¶ß/g;

/** An entity as the source writes it, before Mermaid reads it (`#quot;`, `#35;`). */
const ENTITY = /#(\w+);/g;

/**
 * What an entity shows as in the drawing: the character its HTML reference names, by name or by
 * number, or where it names none, the reference as written (`&nosuchname;`).
 */
const characterOf = (reference: string): string => decodeString(`&${reference};`);

/**
 * Text from Mermaid's db as the person sees it: every entity placeholder in it as its character.
 * The model holds text so, and the writers compare with it as it is.
 */
export const decoded = (text: string): string =>
	text.replaceAll(PLACEHOLDER, (_placeholder, numbered: string, reference: string) =>
		characterOf(`${numbered === "" ? "" : "#"}${reference}`),
	);

/** Text from the source itself as the person sees it, its entities read as Mermaid reads them. */
export const decodedSource = (text: string): string =>
	text.replaceAll(ENTITY, (_entity, reference: string) =>
		characterOf(/^\d+$/.test(reference) ? `#${reference}` : reference),
	);
