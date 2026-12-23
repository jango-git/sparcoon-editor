export function downloadFile(fileName: string, contents: BlobPart, type = ""): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Revoke on a later tick: some browsers cancel the in-flight download if the object URL is
  // released synchronously, before the save has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A safe download name from the project name: keep word characters, fall back when nothing remains. */
export function projectFileName(name: string, extension: string): string {
  const stem = name
    .trim()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${stem === "" ? "sparcoon-project" : stem}.${extension}`;
}
