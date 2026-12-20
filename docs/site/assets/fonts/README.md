# Documentation fonts

Host Grotesk (variable weights 400–700) and Fragment Mono (normal and italic) are self-hosted Latin WOFF2 subsets from Google Fonts. The SIL Open Font License for each family is included. The original Google Fonts CSS endpoint selects both families with display=swap; fonts are served locally so docs render without a third-party request.

`themes/` holds the Latin subsets for the theme builder preview: one stylesheet per theme with the families and weights that a generated app imports, the WOFF2 files and their license. `catalog/` holds one stylesheet per catalog font with weights 400, 500, 600 and 700 where available, reusing `themes/` and root WOFF2 files where equal, plus licenses for catalog-only files. `tools/docs-site/fresh-ui/theme-fonts.ts` writes both folders.
