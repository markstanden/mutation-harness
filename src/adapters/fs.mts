// adapters/fs.mts — the filesystem capability and its node:fs adapter.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

/** The filesystem capability the engine depends on. */
export interface FileSystemPort {
  /** True when a path exists. */
  exists(path: string): boolean;
  /** Read a file as UTF-8. */
  readFile(path: string): string;
  /** Write a file as UTF-8. */
  writeFile(path: string, content: string): void;
  /** Create a directory, including parents. */
  mkdir(path: string): void;
  /** Copy one file. */
  copyFile(from: string, to: string): void;
}

/**
 * Report whether a path exists.
 *
 * @param path The path to check.
 * @returns True when the path exists.
 */
function fsExists(path: string): boolean {
  return existsSync(path);
}

/**
 * Read a file as UTF-8.
 *
 * @param path The file to read.
 * @returns The file content.
 */
function fsReadFile(path: string): string {
  return readFileSync(path, "utf8");
}

/**
 * Write a file as UTF-8.
 *
 * @param path The file to write.
 * @param content The content to write.
 */
function fsWriteFile(path: string, content: string): void {
  writeFileSync(path, content, "utf8");
}

/**
 * Create a directory and any missing parents.
 *
 * @param path The directory to create.
 */
function fsMkdir(path: string): void {
  mkdirSync(path, { recursive: true });
}

/**
 * Copy one file.
 *
 * @param from The source path.
 * @param to The destination path.
 */
function fsCopyFile(from: string, to: string): void {
  copyFileSync(from, to);
}

/** The node:fs-backed filesystem adapter. */
export const nodeFs: FileSystemPort = {
  exists: fsExists,
  readFile: fsReadFile,
  writeFile: fsWriteFile,
  mkdir: fsMkdir,
  copyFile: fsCopyFile,
};
