import type { LoopbackApi } from "@loopbacktools/client";
import { Atom } from "effect/reactivity";

/** A workspace's groups, read once for as long as a page holds them. */
export const groupsAtom = Atom.family((client: LoopbackApi) => Atom.make(client.groups));

/** The people a workspace's groups can hold; empty where the deployment lists none. */
export const peopleAtom = Atom.family((client: LoopbackApi) => Atom.make(client.people));
