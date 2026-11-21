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
	node.type === "text"
		? node.value
		: node.type === "element"
			? node.tagName === "br"
				? "\n"
				: node.children.map(wordsOf).join("")
			: "";

/** The node react-markdown hands a component, as the tree it draws from has it. */
export const elementOf = (node: unknown): HastElement | undefined => {
	const element = node as Partial<HastElement> | undefined;
	return element?.type === "element" && Array.isArray(element.children)
		? (element as HastElement)
		: undefined;
};

/** Whether a node is an element with this tag. */
export const isTag = (node: HastNode, tagName: string): node is HastElement =>
	node.type === "element" && node.tagName === tagName;

/** The class names an element was given, as markdown's plugins give them. */
export const classesOf = (element: HastElement): ReadonlyArray<string> => {
	const names = element.properties["className"];
	return Array.isArray(names)
		? names.filter((name): name is string => typeof name === "string")
		: [];
};
