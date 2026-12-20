import { FileTree, type FileTreeEntry } from '@registry/components/ui/file-tree.tsx';
import { Icon, IconProvider, type IconSet } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';
import type { OWNERS, Tree, TreeEntry } from '../content/parts.ts';
import { Inline, Markdown } from './markdown.tsx';

const OWNERSHIP: Readonly<Record<typeof OWNERS[number], FileTreeEntry['ownership']>> = {
  'Yours': 'owned',
  'Entry added': 'none',
  'Generated': 'generated',
};

/** `FileTree` draws every file as a text. The theme has that icon for documents only. */
const TREE_ICONS: IconSet = {
  ...NETSCRIPT_ICONS,
  glyphs: { ...NETSCRIPT_ICONS.glyphs, 'file-text': NETSCRIPT_ICONS.glyphs.file },
};

/** The files of a project with their owners: a tree, or on a phone a list for each folder. */
export function ProjectFiles({ tree }: { tree: Tree }): VNode {
  return (
    <>
      <IconProvider iconSet={TREE_ICONS}>
        <FileTree items={tree.entries.map((entry) => treeEntry(entry, ''))} />
      </IconProvider>
      <div class='docs-folders'>
        {foldersOf(tree.entries).map(({ path, entries }) => (
          <section key={path}>
            <h3>{path}</h3>
            <ul>
              {entries.map((entry) => (
                <li key={entry.name} data-ownership={entry.owner && OWNERSHIP[entry.owner]}>
                  <Icon name={entry.folder ? 'folder' : 'file'} size={18} />
                  <span>
                    {entry.name} <Inline nodes={entry.comment} />
                  </span>
                  <span data-part='tag'>{entry.owner}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div class='docs-caption'>
        <Markdown nodes={tree.caption} />
      </div>
    </>
  );
}

function treeEntry(entry: TreeEntry, parent: string): FileTreeEntry {
  const id = `${parent}/${entry.name}`;
  const base = {
    id,
    name: entry.name,
    comment: entry.comment.length > 0 ? <Inline nodes={entry.comment} /> : undefined,
    ownership: entry.owner && OWNERSHIP[entry.owner],
    tag: entry.owner,
  };
  return entry.folder
    ? { ...base, type: 'folder', children: entry.children.map((child) => treeEntry(child, id)) }
    : { ...base, type: 'file' };
}

interface Folder {
  readonly path: string;
  readonly entries: readonly TreeEntry[];
}

/**
 * The folders that hold a file, each with its path in the project, so that a phone needs no indents.
 * The folder of the project comes last, because its files get an entry and the others are new.
 */
function foldersOf(entries: readonly TreeEntry[], parent?: string): readonly Folder[] {
  return entries.flatMap((entry) => {
    const path = (parent ?? '') + entry.name;
    const files = entry.children.filter(({ children }) => children.length === 0);
    return [
      ...foldersOf(entry.children, parent === undefined ? '' : `${path}/`),
      ...(files.length > 0 ? [{ path, entries: files }] : []),
    ];
  });
}
