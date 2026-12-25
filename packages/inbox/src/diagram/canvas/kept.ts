import type { Viewport } from "@xyflow/react";
import type { Laid } from "./view.tsx";

/**
 * What each kept diagram (`keep`) last drew, the person's unsent edits in it: drawn again at once,
 * while what it draws now is placed. By its reader's own key, and let go with their edits as they
 * sign out (`forgetWorkings`).
 */
export const keptLaid = new Map<string, Laid>();

/**
 * The view the person left each kept diagram at (`keep`): where they panned and zoomed it, or where
 * Fit or the zoom buttons put it. Kept and let go as what it last drew is.
 */
export const keptViews = new Map<string, Viewport>();
