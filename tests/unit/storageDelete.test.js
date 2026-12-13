import { describe, it, expect, vi, beforeEach } from 'vitest';
import Config from '../../src/config.js';

const base = 'https://me.example/c/';

const resources = {
  [base]: `@prefix ldp: <http://www.w3.org/ns/ldp#>.
<${base}> ldp:contains <${base}a>, <${base}sub/>.`,
  [`${base}sub/`]: `@prefix ldp: <http://www.w3.org/ns/ldp#>.
<${base}sub/> ldp:contains <${base}sub/b>.`
};

vi.mock('../../src/graph.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getResourceGraph: vi.fn(async url => ({
      graph: await actual.getGraphFromData(resources[url.split('#')[0]], { subjectURI: url.split('#')[0], contentType: 'text/turtle' })
    }))
  };
});

vi.mock('../../workspace/storages.js', () => ({
  isForge: () => false,
  accountOf: () => undefined,
  disconnectStorage: vi.fn(),
  getRoots: () => [],
  openedURL: h => h,
  storageLabel: u => u,
  storageURL: u => u
}));

vi.mock('../../src/ui/resourceBrowser.js', () => ({
  createContainer: vi.fn(),
  errorKeyFor: status => String(status)
}));

const reject = status => { const error = new Error('fail'); error.status = status; throw error; };
const order = () => Config.Storage.delete.mock.calls.map(call => call[0]);

let deleteResource;

describe('deleteResource (recursive delete)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    ({ deleteResource } = await import('../../workspace/storage.js'));
  });

  it('deletes a tree depth-first, children before their container', async () => {
    Config.Storage = { delete: vi.fn(async () => {}) };

    const failures = await deleteResource(base);

    expect(failures).toEqual([]);
    expect(order()).toHaveLength(4);
    expect(order().indexOf(`${base}sub/b`)).toBeLessThan(order().indexOf(`${base}sub/`));
    expect(order().indexOf(`${base}sub/`)).toBeLessThan(order().indexOf(base));
    expect(order().indexOf(`${base}a`)).toBeLessThan(order().indexOf(base));
    expect(order().at(-1)).toBe(base);
  });

  it('is best effort: deletes siblings, reports the cause, and lists surviving folders without attempting them', async () => {
    Config.Storage = { delete: vi.fn(async url => { if (url === `${base}sub/b`) reject(403); }) };

    const failures = await deleteResource(base);

    expect(failures).toEqual([
      { url: `${base}sub/b`, status: 403 },
      { url: `${base}sub/`, status: 'contains' },
      { url: base, status: 'contains' }
    ]);
    expect(order()).toContain(`${base}a`);
    expect(order()).toContain(`${base}sub/b`);
    expect(order()).not.toContain(`${base}sub/`);
    expect(order()).not.toContain(base);
  });

  it('treats 404 as already deleted, not a failure', async () => {
    Config.Storage = { delete: vi.fn(async url => { if (url === `${base}a`) reject(404); }) };

    const failures = await deleteResource(base);

    expect(failures).toEqual([]);
    expect(order()).toContain(base);
  });
});
