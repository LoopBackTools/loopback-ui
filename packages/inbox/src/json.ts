/** A value as JSON holds it: what `JSON.parse` gives. */
export type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;

/** A JSON object: its fields, by name. */
export interface JsonObject {
	readonly [name: string]: Json;
}
