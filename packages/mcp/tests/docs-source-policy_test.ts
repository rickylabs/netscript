import { assert, assertEquals } from '@std/assert';
import {
  docsSlugFromPath,
  FilesystemDocsCorpus,
  isIndexableDocsRoot,
  isPublicDocsSource,
} from '../src/infrastructure/filesystem-docs-corpus.ts';

Deno.test('filesystem source policy admits Markdown plus only root llms.txt', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/nested`, { recursive: true });
    await Deno.writeTextFile(`${root}/guide.md`, '# Guide\n\nPublic Markdown.');
    await Deno.writeTextFile(`${root}/llms.txt`, '# Task router\n\nRoute unfamiliar work.');
    await Deno.writeTextFile(`${root}/llms-full.txt`, '# Private full corpus\n\nMust not index.');
    await Deno.writeTextFile(`${root}/nested/config.txt`, '# Config\n\nMust not index.');
    await Deno.writeTextFile(`${root}/nested/notes.txt`, '# Notes\n\nMust not index.');

    assertEquals(isPublicDocsSource('guide.md'), true);
    assertEquals(isPublicDocsSource('nested/guide.md'), true);
    assertEquals(isPublicDocsSource('llms.txt'), true);
    assertEquals(isPublicDocsSource('llms-full.txt'), false);
    assertEquals(isPublicDocsSource('nested/llms.txt'), false);
    assertEquals(isPublicDocsSource('nested/config.txt'), false);
    assertEquals(docsSlugFromPath('llms.txt'), 'llms');
    assertEquals(docsSlugFromPath('nested/guide.md'), 'nested/guide');
    assertEquals(isIndexableDocsRoot(root), true);

    const corpus = new FilesystemDocsCorpus({ root });
    const summaries = await corpus.list();
    assertEquals(summaries.map(({ slug }) => slug), ['guide', 'llms']);
    assertEquals((await corpus.get('llms.txt'))?.slug, 'llms');
    assertEquals(await corpus.get('llms-full'), undefined);
    assertEquals((await corpus.search('private full corpus')).length, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('a root containing only llms.txt is synchronously indexable', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${root}/llms.txt`, '# Task router\n\nUse the public task router.');
    assert(isIndexableDocsRoot(root));
    assertEquals((await new FilesystemDocsCorpus({ root }).list())[0]?.slug, 'llms');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('filesystem corpus skips every folder whose name starts with underscore', async () => {
  const root = await Deno.makeTempDir();
  try {
    for (const dir of ['_facts', '_groups', '_example', '_data', '_plan', 'guides/_private']) {
      await Deno.mkdir(`${root}/${dir}`, { recursive: true });
      await Deno.writeTextFile(`${root}/${dir}/hidden.md`, `# Hidden in ${dir}\n\nSecret note.`);
    }
    await Deno.mkdir(`${root}/guides/jobs`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/guides/jobs/run-a-job.md`,
      '# Run a job\n\nPublic guide body.',
    );

    assertEquals(isIndexableDocsRoot(root), true);
    const corpus = new FilesystemDocsCorpus({ root });
    const summaries = await corpus.list();
    assertEquals(summaries.map(({ slug }) => slug), ['guides/jobs/run-a-job']);
    assertEquals((await corpus.search('Secret note')).length, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('filesystem corpus disables only routeHints ordering while keeping concept activation identical', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${root}/guide.md`,
      '# Guide\n\n' +
        '## Server form binding\n\n' +
        'Build a validated form page with authoring and generated binding for the form.\n\n' +
        '## Define the form\n\n' +
        'Short route-hinted form section.\n',
    );
    const withHints = await new FilesystemDocsCorpus({ root, useRouteHints: true }).findGuidance(
      'validated form',
    );
    const withoutHints = await new FilesystemDocsCorpus({ root, useRouteHints: false })
      .findGuidance('validated form');
    // Route hints promote "Define the form" to rank 1; turning them off lets the higher-scoring
    // concept-expanded section ("Server form binding") win while still excluding level-1 headings.
    assertEquals(withHints.recommendations[0]?.heading, 'Define the form');
    assertEquals(withoutHints.recommendations[0]?.heading, 'Server form binding');
    assertEquals(withoutHints.recommendations.some((r) => r.heading === 'Guide'), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
