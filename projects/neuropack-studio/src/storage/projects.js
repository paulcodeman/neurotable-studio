// SPDX-License-Identifier: GPL-3.0-or-later
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('neuropack-studio', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', {keyPath: 'id'});
      req.result.createObjectStore('blocks', {keyPath: ['id', 'index']});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transact(stores, mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode), get = store => tx.objectStore(store), result = action(get);
      tx.oncomplete = () => resolve(result());
      tx.onabort = tx.onerror = () => reject(tx.error ?? Error('Ошибка IndexedDB'));
    });
  } finally { db.close(); }
}
const range = id => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export const putProject = (id, meta, entries, active) => transact(['projects', 'blocks'], 'readwrite', get => {
  get('projects').put({id, ...meta, active, updated: Date.now()});
  for (const entry of entries ?? []) get('blocks').put({id, ...entry});
  return () => undefined;
});
export const listProjects = () => transact(['projects'], 'readonly', get => {
  const req = get('projects').openCursor(), list = [];
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) {
      const {id, name, size, verified, updated, active} = cursor.value;
      list.push({id, name, size, verified, updated, active: !!active}); cursor.continue();
    }
  };
  return () => list.sort((a, b) => b.updated - a.updated);
});
export const loadProject = id => transact(['projects', 'blocks'], 'readonly', get => {
  const meta = get('projects').get(id), blocks = get('blocks').getAll(range(id));
  return () => meta.result ? {meta: {...meta.result, failures: blocks.result.filter(b => b.failure).map(b => ({index: b.index, message: b.failure}))},
    blocks: blocks.result.filter(b => !b.failure), active: meta.result.active} : null;
});
export const removeProject = id => transact(['projects', 'blocks'], 'readwrite', get => {
  get('blocks').delete(range(id)); get('projects').delete(id); return () => undefined;
});
