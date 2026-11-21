import { Match } from "effect";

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

/** The words of a node, as they are written: a line break as a new line. */
export const wordsOf = (node: HastNode): string =>
	Match.value(node).pipe(
		Match.when({ type: "text" }, (text) => text.value),
		Match.when({ type: "element" }, (element) =>
			element.tagName === "br" ? "\n" : element.children.map(wordsOf).join(""),
		),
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

	return Array.isArray(names)
		? // oxlint-disable-next-line anti-slop/no-runtime-typeof -- a hast property may hold any of hast's values, and its type is the only way to tell which
			names.filter((name): name is string => typeof name === "string")
		: [];
};
