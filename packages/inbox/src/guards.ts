import { Predicate } from "effect";
import type { Json, JsonObject } from "./json.ts";

/*
 * What a value the inbox doesn't type itself turns out to be: JSON a page kept or a hook passed, a
 * hast property the agent's markdown set, a value a component hands back untyped. Each guard is
 * Effect's `Predicate` check of the type it names, which is the `typeof` test itself.
 */

/** Whether a value is a string. */
export const isString: (value: unknown) => value is string = Predicate.isString;

/** Whether a value is a number: `NaN` and the infinities too. */
export const isNumber: (value: unknown) => value is number = Predicate.isNumber;

/** Whether a value is a finite number. */
export const isFiniteNumber = (value: unknown): value is number =>
	Predicate.isNumber(value) && Number.isFinite(value);

/** Whether a value is `true` or `false`. */
export const isBoolean: (value: unknown) => value is boolean = Predicate.isBoolean;

/**
 * Whether a node of a page is an element, told by its type: a parsed SVG document has no window, so
 * no `Element` to compare by.
 */
export const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/**
 * Whether a JSON value is an object: neither `null` nor an array. Its fields are JSON as they are,
 * so none is checked: an infinite number, as `JSON.parse` reads one past a double's range, included.
 */
export const isJsonObject = (value: Json | undefined): value is JsonObject =>
	Predicate.isObject(value);
