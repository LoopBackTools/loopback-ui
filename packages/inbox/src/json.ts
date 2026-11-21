/** A value as JSON holds it: what `JSON.parse` gives. */
export type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;

/** A JSON object: its fields, by name. */
export interface JsonObject {
	readonly [name: string]: Json;
}

/** A text's JSON, as `JSON.parse` reads it, throwing as it does on text that isn't JSON. */
export const parseJson = (text: string): Json => {
	// SAFETY: what `JSON.parse` gives is JSON: null, a boolean, a number (an infinite one for a number
	// past a double's range), a string, or arrays and objects of them.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a check that it is JSON would refuse the infinite number JSON.parse reads past a double's range, which this keeps
	return JSON.parse(text) as Json;
};
