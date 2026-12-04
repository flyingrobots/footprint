/** Domain producers use immutable values and declare the named members of an open wire record. */
export type WireFields<T> = T extends readonly (infer Item)[]
  ? readonly WireFields<Item>[]
  : T extends object
    ? { readonly [K in keyof T as string extends K ? never : K]: WireFields<T[K]> }
    : T;
