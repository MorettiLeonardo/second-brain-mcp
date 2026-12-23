import { z } from "zod";

/** Notes can be exported as files, so a path has to be a safe relative file name. */
function isNotePath(path: string) {
  const parts = path.split("/");
  return (
    path.endsWith(".md") &&
    new TextEncoder().encode(path).length <= 255 &&
    !/[\\\p{Cc}\p{Cf}\p{Cs}]/u.test(path) && // backslashes, control characters and invisible characters
    parts.every((part) => part !== "" && !part.startsWith(".")) && // also covers "." and ".."
    parts.slice(0, -1).every((folder) => !folder.toLowerCase().endsWith(".md")) // a.md can't be a file and a folder
  );
}

export const notePath = z
  .string()
  .normalize("NFC")
  .trim()
  .refine(isNotePath, "Use a relative path that ends in .md, such as ideas/garden.md. No part may start with a dot.")
  .describe("Path of the note, such as ideas/garden.md");
