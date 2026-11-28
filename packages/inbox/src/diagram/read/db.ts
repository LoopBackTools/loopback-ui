import { Predicate, Schema } from "effect";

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
 * What one of a db's methods answers, decoded by its schema. A db without the method, or one that
 * answers something else, fails the read: Mermaid is pinned, so either means it changed, and a
 * reader never guesses at what it holds.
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

	return Schema.decodeUnknownSync(schema)(found.call(db));
};

/** Text Mermaid keeps as `{ text }`, as c4 keeps every label. */
export const Text = Schema.Struct({ text: Schema.String });

/** A field Mermaid leaves out, or sets to `null` or `undefined` where it has none. */
export const Maybe = <S extends Schema.Constraint>(schema: S) =>
	Schema.optional(Schema.NullOr(schema));
