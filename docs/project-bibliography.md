# The project bibliography

DraftMatter keeps the project's references in `references.json` (CSL JSON) at the root of the project. A manuscript in a subfolder uses a relative path such as `../references.json`. Several manuscripts can cite entries from that same library. Each citation points to an entry by its key, for example `[@sample]`.

## Convert an existing project

1. Open the project in DraftMatter desktop with the original library files in place. Select **Convert bibliography…** in the manuscript or **Bibliography** in the project menu.
2. Check the source files and number of references. DraftMatter includes uncited works, an existing root library and any additional references already present in the connected paper. For a linked project, choose whether to share the converted library with everyone who has access to that paper.
3. Choose **Convert bibliography**. The desktop app updates the open manuscript's bibliography field and project settings. Repeat for any other manuscript that explicitly names an old library.

The original import files stay on disk. Existing online copies are retained. Changes made to those originals after conversion will require a new import. If a file is missing, a record cannot be converted, or different records use the same key, resolve the issue in the source files and reopen the preview. For BibTeX entries that depend on macros or inherited fields, export a self-contained library from your reference manager first.

## Import and export

Use **Bibliography** to import a whole library. Review renamed keys before confirming. Reimporting an unchanged record with the same key skips it. Use **Cite** when you want to insert individual references into the text.

The same menu exports the whole library, including works that are not cited in the manuscript.

| Format | File |
| --- | --- |
| CSL JSON | `.json` |
| BibTeX or BibLaTeX | `.bib` |
| RIS | `.ris` |
| EndNote tagged text | `.enw` |

CSL JSON preserves structured names, dates and custom CSL fields. The public export omits private DraftMatter acquisition details. Other formats map common bibliographic fields and may omit extensions. Keep the project files for a full backup.

## Working across devices

Choose `references.json` in **Sync online** or follow it in **Files**. The whole library can be shared, including uncited works. A reference added in the web editor can then reach the desktop project on its next synchronization. If a new paper has no local library yet, DraftMatter can receive its first one from the web unless synchronization was explicitly disabled for that file.

DraftMatter combines compatible additions by citation key. When the copies cannot be reconciled safely, check both versions in **Files**. A local citation cache can display previously cited works when the library is unavailable. It never supplies the source for conversion.
