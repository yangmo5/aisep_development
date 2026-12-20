const databaseName = 'aisep-production-conversation-drafts';
const storeName = 'drafts';
const schema = 'aisep-conversation-draft/1';
const fail = cause => Object.assign(new Error('The conversation draft could not be saved or restored.',{cause}),{code:'CONVERSATION_DRAFT_STORAGE_FAILED'});

export function createConversationDraftStore({indexedDB = globalThis.indexedDB, localStorage = globalThis.localStorage} = {}) {
  // Transactions on the same IndexedDB store already serialize conflicting
  // requests in creation order. Waiting for the previous oncomplete in JS can
  // discard the next answer if the document navigates before the callback.
  let databasePromise;
  const key = projectId => {if (typeof projectId !== 'string' || !projectId) throw new TypeError('A draft project key is required.'); return projectId;};
  const localKey = projectId => 'aisep.production.conversation-draft.1:' + encodeURIComponent(projectId);
  function open() {
    if (!indexedDB?.open) return Promise.resolve(null);
    if (!databasePromise) databasePromise = new Promise((resolve,reject) => {
      let request;
      try {request = indexedDB.open(databaseName,1);} catch {resolve(null);return;}
      request.onupgradeneeded = () => {if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName);};
      request.onerror = () => reject(fail(request.error));
      request.onblocked = () => reject(fail(new Error('Draft database is blocked.')));
      request.onsuccess = () => {const db=request.result;db.onversionchange=()=>{db.close();databasePromise=undefined;};resolve(db);};
    });
    return databasePromise;
  }
  function transaction(db,mode,operation) {
    return new Promise((resolve,reject) => {
      try {const tx=db.transaction(storeName,mode),request=operation(tx.objectStore(storeName));let value;
        request.onsuccess=()=>{value=request.result;};tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(fail(tx.error));tx.onerror=()=>{};
        if(mode==='readwrite')tx.commit?.();
      } catch(error){reject(fail(error));}
    });
  }
  return {
    async load(projectId) {
      projectId=key(projectId);
      const db=await open();let record;
      try {record=db ? await transaction(db,'readonly',store=>store.get(projectId)) : JSON.parse(localStorage?.getItem(localKey(projectId)) ?? 'null');}
      catch(error){throw fail(error);}
      if (record == null) return null;
      if (record.schema!==schema || record.projectId!==projectId || !record.value || typeof record.value!=='object') throw fail(new Error('Draft identity is invalid.'));
      return structuredClone(record.value);
    },
    async save(projectId,value) {
      projectId=key(projectId);const record={schema,projectId,value:structuredClone(value)};
      const db=await open();
      if (db) await transaction(db,'readwrite',store=>store.put(record,projectId));
      else {try {if (!localStorage) throw new Error('Draft storage is unavailable.');localStorage.setItem(localKey(projectId),JSON.stringify(record));} catch(error){throw fail(error);}}
      return true;
    },
  };
}
let productionStore;
const store = () => productionStore ??= createConversationDraftStore();
export const loadConversationDraft = projectId => store().load(projectId);
export const saveConversationDraft = (projectId,value) => store().save(projectId,value);
