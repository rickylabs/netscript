# Documentation fonts

Host Grotesk (variable weights 400–700) and Fragment Mono (normal and italic) are self-hosted Latin WOFF2 subsets from Google Fonts. The SIL Open Font License for each family is included. The original Google Fonts CSS endpoint selects both families with display=swap; fonts are served locally so docs render without a third-party request.

`themes/` holds the Latin subsets for the theme builder preview: one stylesheet per theme with the families and weights that a generated app imports, the WOFF2 files and their license. `tools/docs-site/fresh-ui/theme-fonts.ts` writes the folder.
