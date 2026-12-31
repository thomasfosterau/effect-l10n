import * as Xml from "@thomasfosterau/effect-xml/Xml";

export const coreUri = "urn:oasis:names:tc:xliff:document:2.0";
export const metadataUri = "urn:oasis:names:tc:xliff:metadata:2.0";

export const xlf = /* @__PURE__ */ Xml.Ns.make(coreUri);
export const mda = /* @__PURE__ */ Xml.Ns.make(metadataUri);

/** The metadata that holds what a tool has no other place for, by its type. */
export const metaCategory = "effect-l10n";
export const metaTypes = { source: "source", structure: "structure", stale: "stale" } as const;
