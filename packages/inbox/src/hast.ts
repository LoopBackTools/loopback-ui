import { Match } from "effect";
import { isString } from "./guards.ts";

/** A property's value on an element of the HTML tree, as hast holds one. */
export type PropertyValue =
	| boolean
	| number
	| string
	| null
	| undefined
	| ReadonlyArray<number | string>;

/** A node of the HTML tree react-markdown draws markdown from, as far as the inbox reads it. */
export interface HastElement {
	readonly type: "element";
	tagName: string;
	properties: Record<string, PropertyValue>;
	children: Array<HastNode>;
}

/** The root of the HTML tree react-markdown draws markdown from, as far as the inbox reads it. */
export interface HastRoot {
	children: Array<HastNode>;
}

export type HastNode =
	| HastElement
	| { readonly type: "text"; value: string }
	| { readonly type: "raw"; readonly value: string }
	| { readonly type: "comment" | "doctype" };

/**
 * The property of an element drawn in place of a character, naming the character it stands for: a
 * mark of a character that draws nothing (`markingUnseen`), which shows its code point instead.
 * The page has it as the attribute `STANDS_FOR_ATTRIBUTE`.
 */
export const STANDS_FOR = "dataStandsFor";

/** `STANDS_FOR` as the page's attribute, which a quote taken from the page reads back. */
export const STANDS_FOR_ATTRIBUTE = "data-stands-for";

/**
 * The words of a node, as they are written: a line break as a new line, and an element drawn in
 * place of a character (`STANDS_FOR`) as that character, so what copies them copies them as they
 * came. Built once, as it recurses.
 */
export const wordsOf: (node: HastNode) => string = Match.type<HastNode>().pipe(
	Match.when({ type: "text" }, (text) => text.value),
	Match.when({ type: "element" }, (element) => {
		const stands = element.properties[STANDS_FOR];

		if (isString(stands)) {
			return stands;
		}

		return element.tagName === "br" ? "\n" : element.children.map(wordsOf).join("");
	}),
	Match.orElse(() => ""),
);

/** The node react-markdown hands a component, as the tree it draws from has it. */
export const elementOf = (node: HastElement | undefined): HastElement | undefined =>
	node?.type === "element" && Array.isArray(node.children) ? node : undefined;

/** Whether a node is an element with this tag. */
export const isTag = (node: HastNode, tagName: string): node is HastElement =>
	node.type === "element" && node.tagName === tagName;

/** The class names an element was given, as markdown's plugins give them. */
export const classesOf = (element: HastElement): ReadonlyArray<string> => {
	const names = element.properties["className"];

	return Array.isArray(names) ? names.filter(isString) : [];
};
