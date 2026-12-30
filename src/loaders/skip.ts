/** Thrown by a parser to skip one file without failing the whole ingest. */
export class SkipFileError extends Error {
  override name = "SkipFileError";
}
