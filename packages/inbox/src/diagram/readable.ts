/** How small a drawing may be and still be read: what its first view opens at goes by this. */

/**
 * The least zoom a drawing opens at (design §9): a box's 15px name is read at it, and the smallest
 * words we draw, at 14px.
 */
export const READABLE = 0.7;

/** A transform's linear part: what it scales, skews and turns by. */
export type Linear = Pick<DOMMatrixReadOnly, "a" | "b" | "c" | "d">;

/**
 * How much smaller or larger `inner` draws than `outer`, on the axis it draws smaller on: `inner`
 * taken into `outer`'s space (`outer`⁻¹ × `inner`), so whatever both are drawn through cancels out.
 */
export const scaleWithin = (outer: Linear, inner: Linear): number => {
	const det = outer.a * outer.d - outer.b * outer.c;
	const a = (outer.d * inner.a - outer.c * inner.b) / det;
	const b = (outer.a * inner.b - outer.b * inner.a) / det;
	const c = (outer.d * inner.c - outer.c * inner.d) / det;
	const d = (outer.a * inner.d - outer.b * inner.c) / det;

	return Math.min(Math.hypot(a, b), Math.hypot(c, d));
};
