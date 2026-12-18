// Re-exports the app's own PouchDB build for the sync smoke test — it
// needs a second, throwaway local database to stand in for "the remote"
// (see sync.test.mjs for why that's preferable to a mocked/fake HTTP
// CouchDB server). Served by Vite's dev server like any other source file
// under the project root, the same way the other smoke tests reach into
// src/lib/db/queries.ts directly.
import PouchDB from 'pouchdb-browser';
import PouchDBFind from 'pouchdb-find';

PouchDB.plugin(PouchDBFind);

export { PouchDB };
