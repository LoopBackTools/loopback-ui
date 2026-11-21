import { Schema } from "effect";
import type { Json, JsonObject } from "./json.ts";

/*
 * What a value the inbox doesn't type itself turns out to be: JSON a page kept or a hook passed, a
 * hast property the agent's markdown set, a value a component hands back untyped. Each guard is
 * Effect's schema of the type it names, and takes exactly what `typeof` would.
 */

/** Whether a value is a string. */
export const isString: (value: unknown) => value is string = Schema.is(Schema.String);

/** Whether a value is a number: `NaN` and the infinities too. */
export const isNumber: (value: unknown) => value is number = Schema.is(Schema.Number);

/** Whether a value is a finite number. */
export const isFiniteNumber: (value: unknown) => value is number = Schema.is(Schema.Finite);

/** Whether a value is `true` or `false`. */
export const isBoolean: (value: unknown) => value is boolean = Schema.is(Schema.Boolean);

/** Whether a value is an object of fields by name: neither `null` nor an array. */
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

/**
 * Whether a JSON value is an object: neither `null` nor an array. Its fields are JSON as they are,
 * so none is checked: an infinite number, as `JSON.parse` reads one past a double's range, included.
 */
export const isJsonObject = (value: Json | undefined): value is JsonObject => isRecord(value);
