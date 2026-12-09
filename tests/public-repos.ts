// The owner's public repos, the one list the demo shows (web/fixtures/public-repos.txt; tests/public-repos.test.ts pins it).
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const PUBLIC_REPOS_FILE = join(__dirname, "..", "web", "fixtures", "public-repos.txt");

/** A demo generator's source reads the list, and refuses a repo off it (the read and the refusal themselves, not a
 *  comment naming the file). */
export const READS_LIST = /"public-repos\.txt"\)\.read_text\(/;
export const REFUSES_OFF_LIST = /assert [^\n]*<= PUBLIC/;

/** The list's lines that aren't blank or a comment. */
export const publicRepos = (): string[] =>
  readFileSync(PUBLIC_REPOS_FILE, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
