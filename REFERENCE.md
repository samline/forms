# Website reference

[package-landing-docs](https://github.com/samline/package-landing-docs) owns the shared design, components and behavior. Follow its [adaptation guide](https://github.com/samline/package-landing-docs/blob/main/ADAPTATION.md). Use this package for API behavior, examples, integration details and branding.

Run `bun run site:check:design` from the package root. The local `design-reference.json` records the template baseline and reviewed fingerprints. Compare changes with the current template and verify Home, Examples and Docs before updating any fingerprint. Keep common fixes in the template first.

## Forms integration

Keep the field, validation and serialization previews connected to the Forms runtime. Check the compact header at 1024px and the wide layout at 1440px. Keep the mobile docs navigation scrollable with the active link and close control reachable. The gallery column count follows the recipe count.
