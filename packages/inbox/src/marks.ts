/*
 * What marks parts of the page, for whatever reads it: what covers the ask, what keeps the focus, what is
 * still to come. Each is an attribute, so that it can be read off the page as it stands.
 */

/**
 * Marks what the inbox drew around an ask that isn't what the agent sent: who asked and when, the
 * person's own words, their comments. None of it counts as lying on a word of a drawing (`hasCovered`).
 */
export const OURS = "data-ours";

/** Marks the dock with what it covers of the ask under it: a phone's fade counts as covered. */
export const DOCK = "data-dock";

/** Marks what comes into view as one with what has the focus in it, as the source's panel does. */
export const TOGETHER = "data-together";

/** Marks what stands where something of the agent's is still to come. */
export const LOADING = "data-loading";

/**
 * Marks the dock's line on why nothing was sent, while it stands by itself at the foot of the screen,
 * its dock out of sight (`Said`).
 */
export const SAID = "data-said";

/** Marks a diagram's drawing on its stage. */
export const STAGED = "data-staged";
