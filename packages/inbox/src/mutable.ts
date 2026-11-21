/** `T` with its fields writable: an object of it built a field at a time, then handed on as a `T`. */
export type Mutable<T> = { -readonly [K in keyof T]: T[K] };
