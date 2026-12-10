import { useCallback, useState, type SetStateAction } from "react";

/** Transient navigation state stays in this window, separate from learning evidence. */
export function useSessionState<T>(
  key: string,
  initial: T,
  accepts: (value: unknown) => value is T,
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
      return accepts(saved) ? saved : initial;
    } catch {
      return initial;
    }
  });
  const update = useCallback(
    (next: SetStateAction<T>) => {
      setValue((previous) => {
        const resolved =
          typeof next === "function"
            ? (next as (value: T) => T)(previous)
            : next;
        try {
          sessionStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          /* Storage restrictions must not block input. */
        }
        return resolved;
      });
    },
    [key],
  );
  return [value, update] as const;
}

export const isString = (value: unknown): value is string =>
  typeof value === "string";
export const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";
export const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || isString(value);
export const isStringRecord = (
  value: unknown,
): value is Record<string, string> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(isString);
