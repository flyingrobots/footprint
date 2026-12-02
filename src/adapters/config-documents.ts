import type { ConfigDocumentsPort } from "../ports/config.ts";
import type { FilesPort } from "../ports/files.ts";

export function configDocuments(_files: Pick<FilesPort, "readText">): ConfigDocumentsPort {
  return {
    async read() {
      return { kind: "unparsed", code: "config.not_implemented", reason: "The config decoder is pending." };
    },
  };
}
