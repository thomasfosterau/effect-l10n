import { withEffectL10n } from "@thomasfosterau/effect-l10n-unplugin/Next";

export default withEffectL10n({
  // Each bundler's build in its own directory, so that the tests see both.
  distDir: process.env["NEXT_DIST_DIR"] ?? ".next",
  // The workspace's root, where its packages are installed.
  turbopack: { root: `${import.meta.dirname}/../..` },
});
