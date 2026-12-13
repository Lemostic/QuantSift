import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * `cn` — clsx + tailwind-merge.
 *
 * tailwind-merge ships with Tailwind's default font-size scale only, so the
 * Apple type scale (`text-caption` / `text-footnote` / `text-body` /
 * `text-title3` …, defined in `index.css`) would be classified as a *text
 * colour* and silently dropped whenever a real colour class follows it
 * (`cn("text-caption text-foreground-muted")` → `"text-foreground-muted"`).
 * Registering the named steps in the `font-size` group keeps size and
 * colour independent, exactly like `text-xs` / `text-sm` do.
 */
const APPLE_TYPE_SCALE = [
  "caption",
  "footnote",
  "body",
  "title3",
  "title2",
  "title1",
  "titleLarge",
];

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: APPLE_TYPE_SCALE }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
