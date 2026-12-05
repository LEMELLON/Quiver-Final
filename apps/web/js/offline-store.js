export const OFFLINE_USER_ID = '00000000-0000-4000-8000-000000000001';
export const OFFLINE_USER = {
  id: OFFLINE_USER_ID,
  email: 'offline@users.quiver.local',
  user_metadata: {
    username: 'offline',
    full_name: 'Offline Studio',
  },
};

const IDB_NAME = 'quiver-offline-v1';
const IDB_VERSION = 1;
const STORE_TABLES = 'tables';
const STORE_BLOBS = 'blobs';

const TABLE_NAMES = [
  'subjects',
  'subject_members',
  'topics',
  'sources',
  'source_pages',
  'source_chunks',
  'standalone_highlights',
  'quizzes',
  'quiz_sections',
  'questions',
  'question_variants',
  'variant_answer_keys',
  'quiz_sessions',
  'question_attempts',
  'user_question_mastery',
  'study_schedule_items',
  'aqg_runs',
  'question_nlp_variables',
];

function newUuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function nowIso() {
  return new Date().toISOString();
}

function clone(val) {
  return val == null ? val : JSON.parse(JSON.stringify(val));
}

function createIdbBackend() {
  let dbPromise = null;
  const openDb = () => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_TABLES)) db.createObjectStore(STORE_TABLES);
          if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('Failed to open offline IndexedDB'));
      });
    }
    return dbPromise;
  };

  return {
    async loadTables() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_TABLES, 'readonly');
        const store = tx.objectStore(STORE_TABLES);
        const out = {};
        for (const t of TABLE_NAMES) out[t] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            out[cursor.key] = Array.isArray(cursor.value) ? cursor.value : [];
            cursor.continue();
          } else {
            resolve(out);
          }
        };
        req.onerror = () => reject(req.error);
      });
    },
    async saveTables(tables) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_TABLES, 'readwrite');
        const store = tx.objectStore(STORE_TABLES);
        for (const [k, v] of Object.entries(tables)) {
          store.put(v, k);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async putBlob(key, blob) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readwrite');
        tx.objectStore(STORE_BLOBS).put(blob, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async getBlob(key) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readonly');
        const req = tx.objectStore(STORE_BLOBS).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },
    async deleteBlobs(keys) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readwrite');
        const store = tx.objectStore(STORE_BLOBS);
        for (const k of keys) store.delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
  };
}

export function createMemoryBackend() {
  let stored = {};
  for (const t of TABLE_NAMES) stored[t] = [];
  const blobs = new Map();
  return {
    async loadTables() {
      const out = {};
      for (const t of TABLE_NAMES) out[t] = clone(stored[t] || []);
      return out;
    },
    async saveTables(tables) {
      for (const [k, v] of Object.entries(tables)) {
        stored[k] = clone(v);
      }
    },
    async putBlob(key, blob) {
      blobs.set(key, blob);
    },
    async getBlob(key) {
      return blobs.get(key) || null;
    },
    async deleteBlobs(keys) {
      for (const k of keys) blobs.delete(k);
    },
  };
}

function deterministicScore(seed) {
  let h = 2166136261;
  const s = String(seed || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function arraysEqualSorted(a, b) {
  const sa = [...(a || [])].map(Number).sort((x, y) => x - y);
  const sb = [...(b || [])].map(Number).sort((x, y) => x - y);
  if (sa.length !== sb.length || sb.length === 0) return false;
  return sa.every((v, i) => v === sb[i]);
}

function getNestedValue(row, path) {
  const parts = String(path).split('.');
  let cur = row;
  for (const p of parts) {
    if (cur == null) return undefined;
    if (Array.isArray(cur)) {
      return cur.map((item) => item?.[p]);
    }
    cur = cur[p];
  }
  return cur;
}

export function createOfflineSupabaseClient(backend = createIdbBackend()) {
  let cachePromise = null;
  const objectUrlCache = new Map();

  async function getTables() {
    if (!cachePromise) {
      cachePromise = backend.loadTables();
    }
    return cachePromise;
  }

  async function flush(tables, keys = TABLE_NAMES) {
    const sub = {};
    for (const k of keys) sub[k] = tables[k] || [];
    await backend.saveTables(sub);
  }

  function hydrateRow(tables, tableName, row, selectSpec) {
    const copy = clone(row);
    if (!selectSpec || selectSpec === '*') return copy;
    if (tableName === 'subjects' && selectSpec.includes('subject_members')) {
      copy.subject_members = clone(
        (tables.subject_members || []).filter((m) => m.subject_id === row.id)
      );
    }
    if (tableName === 'questions' && selectSpec.includes('question_variants')) {
      copy.question_variants = clone(
        (tables.question_variants || [])
          .filter((v) => v.question_id === row.id)
          .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      );
    }
    if (tableName === 'user_question_mastery' && selectSpec.includes('questions')) {
      const q = (tables.questions || []).find((x) => x.id === row.question_id) || null;
      if (q) {
        const quiz = (tables.quizzes || []).find((qz) => qz.id === q.quiz_id) || null;
        copy.questions = {
          id: q.id,
          quiz_id: q.quiz_id,
          target_term: q.target_term,
          tier: q.tier,
          quizzes: quiz ? { id: quiz.id, title: quiz.title, subject_id: quiz.subject_id } : null,
        };
      } else {
        copy.questions = null;
      }
    }
    return copy;
  }

  function cascadeDelete(tables, tableName, deletedIds) {
    const idSet = new Set(deletedIds);
    if (!idSet.size) return [];
    const touched = new Set([tableName]);

    if (tableName === 'subjects') {
      const srcIds = (tables.sources || []).filter((s) => idSet.has(s.subject_id)).map((s) => s.id);
      const qzIds = (tables.quizzes || []).filter((q) => idSet.has(q.subject_id)).map((q) => q.id);
      tables.subject_members = (tables.subject_members || []).filter((m) => !idSet.has(m.subject_id));
      tables.topics = (tables.topics || []).filter((t) => !idSet.has(t.subject_id));
      tables.study_schedule_items = (tables.study_schedule_items || []).filter((s) => !idSet.has(s.subject_id));
      tables.standalone_highlights = (tables.standalone_highlights || []).filter((h) => !idSet.has(h.subject_id));
      tables.sources = (tables.sources || []).filter((s) => !idSet.has(s.subject_id));
      tables.quizzes = (tables.quizzes || []).filter((q) => !idSet.has(q.subject_id));
      touched.add('subject_members');
      touched.add('topics');
      touched.add('study_schedule_items');
      touched.add('standalone_highlights');
      touched.add('sources');
      touched.add('quizzes');
      cascadeDelete(tables, 'sources', srcIds).forEach((t) => touched.add(t));
      cascadeDelete(tables, 'quizzes', qzIds).forEach((t) => touched.add(t));
    } else if (tableName === 'sources') {
      tables.source_pages = (tables.source_pages || []).filter((p) => !idSet.has(p.source_id));
      tables.source_chunks = (tables.source_chunks || []).filter((c) => !idSet.has(c.source_id));
      tables.standalone_highlights = (tables.standalone_highlights || []).filter((h) => !idSet.has(h.source_id));
      touched.add('source_pages');
      touched.add('source_chunks');
      touched.add('standalone_highlights');
    } else if (tableName === 'quizzes') {
      const qIds = (tables.questions || []).filter((q) => idSet.has(q.quiz_id)).map((q) => q.id);
      const sessIds = new Set((tables.quiz_sessions || []).filter((s) => idSet.has(s.quiz_id)).map((s) => s.id));
      tables.quiz_sections = (tables.quiz_sections || []).filter((s) => !idSet.has(s.quiz_id));
      tables.questions = (tables.questions || []).filter((q) => !idSet.has(q.quiz_id));
      tables.quiz_sessions = (tables.quiz_sessions || []).filter((s) => !idSet.has(s.quiz_id));
      tables.question_attempts = (tables.question_attempts || []).filter((a) => !sessIds.has(a.session_id));
      touched.add('quiz_sections');
      touched.add('questions');
      touched.add('quiz_sessions');
      touched.add('question_attempts');
      cascadeDelete(tables, 'questions', qIds).forEach((t) => touched.add(t));
    } else if (tableName === 'questions') {
      const vIds = new Set((tables.question_variants || []).filter((v) => idSet.has(v.question_id)).map((v) => v.id));
      tables.question_variants = (tables.question_variants || []).filter((v) => !idSet.has(v.question_id));
      tables.variant_answer_keys = (tables.variant_answer_keys || []).filter((k) => !vIds.has(k.variant_id));
      tables.question_attempts = (tables.question_attempts || []).filter((a) => !idSet.has(a.question_id));
      tables.user_question_mastery = (tables.user_question_mastery || []).filter((m) => !idSet.has(m.question_id));
      tables.question_nlp_variables = (tables.question_nlp_variables || []).filter((n) => !idSet.has(n.question_id));
      touched.add('question_variants');
      touched.add('variant_answer_keys');
      touched.add('question_attempts');
      touched.add('user_question_mastery');
      touched.add('question_nlp_variables');
    }

    return Array.from(touched);
  }

  function makeQueryBuilder(tableName) {
    const q = {
      op: 'select',
      selectSpec: '*',
      payload: null,
      upsertOpts: null,
      filters: [],
      orders: [],
      limitCount: null,
      singleMode: null, // 'single' | 'maybeSingle'
      returnRows: false,
    };

    const builder = {
      select(spec = '*') {
        if (q.op === 'select') {
          q.selectSpec = spec;
        } else {
          q.returnRows = true;
          q.selectSpec = spec;
        }
        return builder;
      },
      insert(rows) {
        q.op = 'insert';
        q.payload = rows;
        return builder;
      },
      update(patch) {
        q.op = 'update';
        q.payload = patch;
        return builder;
      },
      upsert(rows, opts = {}) {
        q.op = 'upsert';
        q.payload = rows;
        q.upsertOpts = opts;
        return builder;
      },
      delete() {
        q.op = 'delete';
        return builder;
      },
      eq(col, val) {
        q.filters.push({ type: 'eq', col, val });
        return builder;
      },
      neq(col, val) {
        q.filters.push({ type: 'neq', col, val });
        return builder;
      },
      in(col, vals) {
        q.filters.push({ type: 'in', col, val: Array.isArray(vals) ? vals : [] });
        return builder;
      },
      is(col, val) {
        q.filters.push({ type: 'is', col, val });
        return builder;
      },
      order(col, opts = {}) {
        q.orders.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      limit(n) {
        q.limitCount = Number(n);
        return builder;
      },
      single() {
        q.singleMode = 'single';
        return builder;
      },
      maybeSingle() {
        q.singleMode = 'maybeSingle';
        return builder;
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };

    function matchesFilters(hydratedRow) {
      return q.filters.every((f) => {
        const v = getNestedValue(hydratedRow, f.col);
        if (f.type === 'eq') {
          if (Array.isArray(v)) return v.includes(f.val);
          return v === f.val;
        }
        if (f.type === 'neq') return v !== f.val;
        if (f.type === 'in') return f.val.includes(v);
        if (f.type === 'is') return (v ?? null) === f.val;
        return true;
      });
    }

    function applySortAndLimit(rows) {
      let out = [...rows];
      if (q.orders.length) {
        out.sort((a, b) => {
          for (const ord of q.orders) {
            const av = a[ord.col];
            const bv = b[ord.col];
            if (av === bv) continue;
            if (av == null) return ord.ascending ? -1 : 1;
            if (bv == null) return ord.ascending ? 1 : -1;
            const cmp = av < bv ? -1 : 1;
            return ord.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (q.limitCount != null && Number.isFinite(q.limitCount)) {
        out = out.slice(0, q.limitCount);
      }
      return out;
    }

    function finalizeRows(rows) {
      if (q.singleMode === 'single') {
        if (!rows.length) return { data: null, error: { message: 'Row not found' } };
        return { data: rows[0], error: null };
      }
      if (q.singleMode === 'maybeSingle') {
        return { data: rows[0] || null, error: null };
      }
      return { data: rows, error: null };
    }

    async function execute() {
      const tables = await getTables();
      if (!tables[tableName]) tables[tableName] = [];
      const ts = nowIso();

      if (q.op === 'select') {
        const hydrated = tables[tableName].map((r) => hydrateRow(tables, tableName, r, q.selectSpec));
        const filtered = hydrated.filter(matchesFilters);
        return finalizeRows(applySortAndLimit(filtered));
      }

      if (q.op === 'insert') {
        const inputRows = Array.isArray(q.payload) ? q.payload : [q.payload];
        const inserted = [];
        const touched = new Set([tableName]);
        for (const raw of inputRows) {
          const row = {
            id: raw.id || newUuid(),
            ...clone(raw),
          };
          if (row.created_at === undefined) row.created_at = ts;
          if (row.updated_at === undefined && ['subjects', 'quizzes', 'questions', 'question_variants'].includes(tableName)) {
            row.updated_at = ts;
          }
          tables[tableName].push(row);
          inserted.push(row);

          if (tableName === 'subjects') {
            tables.subject_members = tables.subject_members || [];
            tables.subject_members.push({
              id: newUuid(),
              subject_id: row.id,
              user_id: row.owner_id || OFFLINE_USER_ID,
              role: 'owner',
              created_at: ts,
            });
            touched.add('subject_members');
          }
        }
        await flush(tables, Array.from(touched));
        if (!q.returnRows && !q.singleMode) return { data: null, error: null };
        const hydrated = inserted.map((r) => hydrateRow(tables, tableName, r, q.selectSpec));
        return finalizeRows(hydrated);
      }

      if (q.op === 'update') {
        const updated = [];
        for (let i = 0; i < tables[tableName].length; i++) {
          const row = tables[tableName][i];
          const hyd = hydrateRow(tables, tableName, row, q.selectSpec);
          if (matchesFilters(hyd)) {
            const next = { ...row, ...clone(q.payload), updated_at: ts };
            tables[tableName][i] = next;
            updated.push(next);
          }
        }
        await flush(tables, [tableName]);
        if (!q.returnRows && !q.singleMode) return { data: null, error: null };
        return finalizeRows(updated.map((r) => hydrateRow(tables, tableName, r, q.selectSpec)));
      }

      if (q.op === 'upsert') {
        const inputRows = Array.isArray(q.payload) ? q.payload : [q.payload];
        const conflictCols = String(q.upsertOpts?.onConflict || 'id')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const out = [];
        for (const raw of inputRows) {
          const idx = tables[tableName].findIndex((existing) =>
            conflictCols.every((c) => existing[c] === raw[c])
          );
          if (idx >= 0) {
            const next = { ...tables[tableName][idx], ...clone(raw), updated_at: ts };
            tables[tableName][idx] = next;
            out.push(next);
          } else {
            const row = { id: raw.id || newUuid(), created_at: ts, ...clone(raw) };
            tables[tableName].push(row);
            out.push(row);
          }
        }
        await flush(tables, [tableName]);
        if (!q.returnRows && !q.singleMode) return { data: null, error: null };
        return finalizeRows(out.map((r) => hydrateRow(tables, tableName, r, q.selectSpec)));
      }

      if (q.op === 'delete') {
        const kept = [];
        const deletedIds = [];
        for (const row of tables[tableName]) {
          const hyd = hydrateRow(tables, tableName, row, q.selectSpec);
          if (matchesFilters(hyd)) deletedIds.push(row.id);
          else kept.push(row);
        }
        tables[tableName] = kept;
        const touched = cascadeDelete(tables, tableName, deletedIds);
        await flush(tables, touched);
        return { data: null, error: null };
      }

      return { data: null, error: null };
    }

    return builder;
  }

  function defaultVariantFor(tables, questionId) {
    const vars = (tables.question_variants || [])
      .filter((v) => v.question_id === questionId)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    return vars.find((v) => v.is_default) || vars[0] || null;
  }

  function findAnswerKey(tables, variantId) {
    return (tables.variant_answer_keys || []).find((k) => k.variant_id === variantId) || null;
  }

  function upsertAnswerKeyInTables(tables, variantId, { index = null, indices = null, texts = null, rubric = null }) {
    tables.variant_answer_keys = tables.variant_answer_keys || [];
    const idx = tables.variant_answer_keys.findIndex((k) => k.variant_id === variantId);
    const next = {
      variant_id: variantId,
      correct_answer_index: index ?? null,
      correct_answer_indices: Array.isArray(indices) ? indices : null,
      expected_text_answers: Array.isArray(texts) ? texts : null,
      grading_rubric: rubric ?? null,
    };
    if (idx >= 0) tables.variant_answer_keys[idx] = next;
    else tables.variant_answer_keys.push(next);
  }

  async function rpc(name, params = {}) {
    const tables = await getTables();
    const ts = nowIso();

    if (name === 'get_quiz_answer_keys') {
      const qIds = new Set((tables.questions || []).filter((q) => q.quiz_id === params.p_quiz_id).map((q) => q.id));
      const vIds = new Set((tables.question_variants || []).filter((v) => qIds.has(v.question_id)).map((v) => v.id));
      const rows = (tables.variant_answer_keys || []).filter((k) => vIds.has(k.variant_id));
      return { data: clone(rows), error: null };
    }

    if (name === 'upsert_variant_answer_key') {
      upsertAnswerKeyInTables(tables, params.p_variant_id, {
        index: params.p_correct_answer_index ?? null,
        indices: params.p_correct_answer_indices ?? null,
        texts: params.p_expected_text_answers ?? null,
        rubric: params.p_grading_rubric ?? null,
      });
      await flush(tables, ['variant_answer_keys']);
      return { data: null, error: null };
    }

    if (name === 'save_question') {
      const qIdx = (tables.questions || []).findIndex((q) => q.id === params.p_question_id);
      if (qIdx < 0) return { data: null, error: { message: 'question not found' } };
      const qPatch = params.p_question || {};
      const curQ = tables.questions[qIdx];
      tables.questions[qIdx] = {
        ...curQ,
        ...(Object.hasOwn(qPatch, 'section_id') ? { section_id: qPatch.section_id } : {}),
        ...(Object.hasOwn(qPatch, 'source_page') ? { source_page: qPatch.source_page } : {}),
        ...(Object.hasOwn(qPatch, 'target_term') ? { target_term: qPatch.target_term } : {}),
        ...(Object.hasOwn(qPatch, 'source_snippet') ? { source_snippet: qPatch.source_snippet } : {}),
        ...(Object.hasOwn(qPatch, 'question_snippet') ? { question_snippet: qPatch.question_snippet } : {}),
        ...(Object.hasOwn(qPatch, 'answer_snippet') ? { answer_snippet: qPatch.answer_snippet } : {}),
        ...(Object.hasOwn(qPatch, 'tier') ? { tier: qPatch.tier } : {}),
        ...(Object.hasOwn(qPatch, 'verification_status') ? { verification_status: qPatch.verification_status } : {}),
        updated_at: ts,
        revision: (curQ.revision || 0) + 1,
      };

      const vIdx = (tables.question_variants || []).findIndex(
        (v) => v.id === params.p_variant_id && v.question_id === params.p_question_id
      );
      if (vIdx < 0) return { data: null, error: { message: 'variant not found' } };
      const vPatch = params.p_variant || {};
      const curV = tables.question_variants[vIdx];
      tables.question_variants[vIdx] = {
        ...curV,
        ...(Object.hasOwn(vPatch, 'variant_type') ? { variant_type: vPatch.variant_type } : {}),
        ...(Object.hasOwn(vPatch, 'stem_style') ? { stem_style: vPatch.stem_style } : {}),
        ...(Object.hasOwn(vPatch, 'question_text') ? { question_text: vPatch.question_text } : {}),
        ...(Object.hasOwn(vPatch, 'choices') ? { choices: clone(vPatch.choices) } : {}),
        updated_at: ts,
      };

      upsertAnswerKeyInTables(tables, params.p_variant_id, {
        index: params.p_correct_answer_index ?? null,
        indices: params.p_correct_answer_indices ?? null,
        texts: params.p_expected_text_answers ?? null,
      });

      await flush(tables, ['questions', 'question_variants', 'variant_answer_keys']);
      return { data: null, error: null };
    }

    if (name === 'reorder_quiz') {
      const qMap = new Map((params.p_questions || []).map((r) => [r.id, r]));
      tables.questions = (tables.questions || []).map((q) => {
        const hit = qMap.get(q.id);
        if (!hit || q.quiz_id !== params.p_quiz_id) return q;
        return { ...q, section_id: hit.section_id ?? null, sort_order: hit.sort_order, updated_at: ts };
      });
      await flush(tables, ['questions']);
      return { data: null, error: null };
    }

    if (name === 'import_quiz') {
      const payload = params.p_payload || {};
      const quizId = newUuid();
      tables.quizzes.push({
        id: quizId,
        subject_id: params.p_subject_id,
        user_id: OFFLINE_USER_ID,
        title: String(payload.title || 'Imported Quiz').trim(),
        description: String(payload.description || ''),
        format_version: 2,
        created_at: ts,
        updated_at: ts,
      });

      const secRefToId = new Map();
      (payload.sections || []).forEach((s, idx) => {
        const sid = newUuid();
        if (s.ref) secRefToId.set(s.ref, sid);
        tables.quiz_sections.push({
          id: sid,
          quiz_id: quizId,
          title: s.title || `Section ${idx + 1}`,
          description: s.description || '',
          sort_order: idx,
          created_at: ts,
        });
      });

      (payload.questions || []).forEach((qItem, qIdx) => {
        const qId = newUuid();
        tables.questions.push({
          id: qId,
          quiz_id: quizId,
          section_id: qItem.sectionRef ? secRefToId.get(qItem.sectionRef) || null : null,
          source_id: null,
          source_page: qItem.sourcePage ?? 1,
          sort_order: qIdx,
          target_term: qItem.targetTerm || '',
          source_snippet: qItem.sourceSnippet || '',
          question_snippet: qItem.questionSnippet || qItem.sourceSnippet || '',
          answer_snippet: qItem.answerSnippet || '',
          tier: Number(qItem.tier) || 1,
          verification_status: 'unclassified',
          created_at: ts,
          updated_at: ts,
        });

        (qItem.variants || []).forEach((vItem, vIdx) => {
          const vId = newUuid();
          tables.question_variants.push({
            id: vId,
            question_id: qId,
            variant_type: vItem.type || 'mcq',
            stem_style: vItem.stemStyle || 'blank',
            question_text: vItem.text || '',
            choices: clone(vItem.choices || []),
            is_default: vIdx === 0 ? true : Boolean(vItem.isDefault),
            sort_order: vIdx,
            created_at: ts,
            updated_at: ts,
          });
          const ans = vItem.answer || {};
          upsertAnswerKeyInTables(tables, vId, {
            index: ans.index ?? null,
            indices: Array.isArray(ans.indices) && ans.indices.length ? ans.indices : null,
            texts: Array.isArray(ans.texts) && ans.texts.length ? ans.texts : null,
          });
        });
      });

      await flush(tables, ['quizzes', 'quiz_sections', 'questions', 'question_variants', 'variant_answer_keys']);
      return { data: quizId, error: null };
    }

    if (name === 'list_subject_members') {
      const members = (tables.subject_members || [])
        .filter((m) => m.subject_id === params.p_subject_id)
        .map((m) => ({
          user_id: m.user_id,
          role: m.role,
          username: 'offline',
          display_name: 'Offline Studio (Local)',
        }));
      return { data: members, error: null };
    }

    if (name === 'upsert_subject_member') {
      return { data: null, error: { message: 'Subject sharing requires Online Mode.' } };
    }

    if (name === 'start_quiz_session') {
      const sessionId = newUuid();
      tables.quiz_sessions.push({
        id: sessionId,
        quiz_id: params.p_quiz_id,
        user_id: OFFLINE_USER_ID,
        mode: params.p_mode || 'normal',
        exam_level: params.p_exam_level ?? null,
        section_ids: params.p_section_ids ?? null,
        started_at: ts,
        finished_at: null,
      });
      await flush(tables, ['quiz_sessions']);
      return { data: sessionId, error: null };
    }

    if (name === 'get_taker_quiz') {
      const quiz = (tables.quizzes || []).find((q) => q.id === params.p_quiz_id);
      if (!quiz) return { data: null, error: { message: 'Quiz not found' } };
      const sess = params.p_session_id
        ? (tables.quiz_sessions || []).find((s) => s.id === params.p_session_id)
        : null;
      const level = sess?.exam_level ?? null;

      const sections = (tables.quiz_sections || [])
        .filter((s) => s.quiz_id === quiz.id)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

      let qs = (tables.questions || [])
        .filter((q) => q.quiz_id === quiz.id)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

      if (level != null && level >= 3 && params.p_session_id) {
        qs = [...qs].sort((a, b) =>
          deterministicScore(`${params.p_session_id}:${a.id}`) - deterministicScore(`${params.p_session_id}:${b.id}`)
        );
      }

      const outQuestions = qs
        .map((qu, pos) => {
          const dv = defaultVariantFor(tables, qu.id);
          if (!dv) return null;
          let chosenV = dv;
          if (level === 4 && params.p_session_id) {
            const alts = (tables.question_variants || []).filter(
              (r) => r.question_id === qu.id && r.id !== dv.id && r.variant_type === dv.variant_type
            );
            if (alts.length) {
              alts.sort((a, b) =>
                deterministicScore(`${params.p_session_id}:${a.id}`) - deterministicScore(`${params.p_session_id}:${b.id}`)
              );
              chosenV = alts[0];
            }
          }
          const key = findAnswerKey(tables, chosenV.id);
          const choices = Array.isArray(chosenV.choices) ? chosenV.choices : [];
          let ord = choices.map((_, i) => i);
          if (ord.length > 0 && level != null) {
            ord.sort((ia, ib) => {
              if (level === 1) {
                const aCorrect = chosenV.variant_type === 'checkbox'
                  ? (key?.correct_answer_indices || []).includes(ia)
                  : key?.correct_answer_index === ia;
                const bCorrect = chosenV.variant_type === 'checkbox'
                  ? (key?.correct_answer_indices || []).includes(ib)
                  : key?.correct_answer_index === ib;
                if (aCorrect !== bCorrect) return aCorrect ? -1 : 1;
              }
              if (level >= 2 && params.p_session_id) {
                return deterministicScore(`${params.p_session_id}:${chosenV.id}:${ia}`) -
                  deterministicScore(`${params.p_session_id}:${chosenV.id}:${ib}`);
              }
              return ia - ib;
            });
          }
          const orderedChoices = ord.map((idx) => choices[idx]);
          return {
            id: qu.id,
            section_id: qu.section_id || null,
            position: pos,
            tier: qu.tier || 1,
            source_page: qu.source_page || 1,
            variant: {
              id: chosenV.id,
              variant_type: chosenV.variant_type,
              stem_style: chosenV.stem_style,
              question_text: chosenV.question_text,
              choices: orderedChoices,
              choice_order: ord,
            },
          };
        })
        .filter(Boolean);

      return {
        data: {
          quiz: {
            id: quiz.id,
            title: quiz.title,
            description: quiz.description || '',
            subject_id: quiz.subject_id,
          },
          sections,
          questions: outQuestions,
        },
        error: null,
      };
    }

    if (name === 'suggest_exam_level') {
      const qIds = new Set((tables.questions || []).filter((q) => q.quiz_id === params.p_quiz_id).map((q) => q.id));
      const attempts = (tables.question_attempts || []).filter(
        (a) => qIds.has(a.question_id) && a.exam_level !== 1 && !a.is_skipped && a.mode !== 'flashcard'
      );
      if (!attempts.length) return { data: 1, error: null };
      const acc = attempts.filter((a) => a.is_correct).length / attempts.length;
      const lvl = acc < 0.5 ? 1 : acc < 0.7 ? 2 : acc < 0.85 ? 3 : 4;
      return { data: lvl, error: null };
    }

    if (name === 'get_question_stats') {
      const qs = (tables.questions || [])
        .filter((q) => q.quiz_id === params.p_quiz_id)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      const rows = qs.map((qu) => {
        const atts = (tables.question_attempts || [])
          .filter((a) => a.question_id === qu.id)
          .sort((a, b) => String(b.attempted_at).localeCompare(String(a.attempted_at)));
        const seen = atts.length;
        const correct = atts.filter((a) => a.is_correct).length;
        const wrong = atts.filter((a) => !a.is_correct && !a.is_skipped).length;
        const skipped = atts.filter((a) => a.is_skipped).length;
        const totalTime = atts.reduce((s, a) => s + (Number(a.time_ms) || 0), 0);
        const last = atts[0];
        return {
          question_id: qu.id,
          seen,
          correct,
          wrong,
          skipped,
          total_time_ms: totalTime,
          avg_time_ms: seen ? Math.round(totalTime / seen) : null,
          last_result: !last ? null : last.is_skipped ? 'skipped' : last.is_correct ? 'correct' : 'wrong',
          last_attempt_at: last?.attempted_at || null,
        };
      });
      return { data: rows, error: null };
    }

    if (name === 'grade_attempt') {
      const sess = (tables.quiz_sessions || []).find((s) => s.id === params.p_session_id);
      if (!sess) return { data: null, error: { message: 'session not found' } };
      const qu = (tables.questions || []).find((q) => q.id === params.p_question_id && q.quiz_id === sess.quiz_id);
      if (!qu) return { data: null, error: { message: 'invalid question' } };
      const v = (tables.question_variants || []).find((x) => x.id === params.p_variant_id && x.question_id === qu.id);
      if (!v) return { data: null, error: { message: 'invalid variant' } };
      const key = findAnswerKey(tables, v.id) || {};
      const isSkipped = Boolean(params.p_is_skipped);
      const timeMs = Math.min(Math.max(Number(params.p_time_ms) || 0, 0), 3600000);

      let isCorrect = false;
      if (!isSkipped) {
        if (sess.mode === 'flashcard') {
          isCorrect = Boolean(params.p_self_correct);
        } else if (['mcq', 'true_false', 'situational'].includes(v.variant_type)) {
          isCorrect = params.p_selected_index != null && Number(params.p_selected_index) === Number(key.correct_answer_index);
        } else if (v.variant_type === 'checkbox') {
          isCorrect = arraysEqualSorted(params.p_selected_indices, key.correct_answer_indices);
        } else if (v.variant_type === 'sentence') {
          const submitted = String(params.p_text_answer || '').trim().toLowerCase();
          isCorrect = (key.expected_text_answers || []).some(
            (exp) => String(exp || '').trim().toLowerCase() === submitted
          );
        }
      }

      tables.question_attempts.push({
        id: newUuid(),
        session_id: sess.id,
        user_id: OFFLINE_USER_ID,
        question_id: qu.id,
        variant_id: v.id,
        mode: sess.mode,
        exam_level: sess.exam_level,
        tier: qu.tier || 1,
        is_correct: isCorrect,
        is_skipped: isSkipped,
        time_ms: timeMs,
        attempted_at: ts,
      });

      if (sess.exam_level === 1) {
        await flush(tables, ['question_attempts']);
        return {
          data: {
            is_correct: isCorrect,
            question_snippet: qu.question_snippet || '',
            answer_snippet: qu.answer_snippet || '',
            source_page: qu.source_page || 1,
            next_review_at: null,
            suggest_retire: false,
            correct_answer_index: key.correct_answer_index ?? null,
            correct_answer_indices: key.correct_answer_indices ?? null,
            expected_text_answers: key.expected_text_answers ?? null,
          },
          error: null,
        };
      }

      const mIdx = (tables.user_question_mastery || []).findIndex((m) => m.question_id === qu.id);
      const prev = mIdx >= 0 ? tables.user_question_mastery[mIdx] : null;
      const prevStability = Number(prev?.fsrs_stability ?? 1.0);
      const newReps = (prev?.fsrs_reps || 0) + (isCorrect ? 1 : 0);
      const newStability = isCorrect
        ? Math.min(365.0, prevStability * 2.1)
        : Math.max(0.5, prevStability * 0.5);
      const days = Math.max(1, Math.round(newStability));
      const nextReviewAt = new Date(Date.now() + days * 86400 * 1000).toISOString();
      const suggestRetire = newReps >= 3 && newStability >= 21.0;

      const masteryRow = {
        id: prev?.id || newUuid(),
        user_id: OFFLINE_USER_ID,
        question_id: qu.id,
        times_seen: (prev?.times_seen || 0) + 1,
        times_correct: (prev?.times_correct || 0) + (isCorrect ? 1 : 0),
        times_wrong: (prev?.times_wrong || 0) + (!isCorrect && !isSkipped ? 1 : 0),
        times_skipped: (prev?.times_skipped || 0) + (isSkipped ? 1 : 0),
        total_time_ms: (prev?.total_time_ms || 0) + timeMs,
        fsrs_stability: Number(newStability.toFixed(3)),
        fsrs_difficulty: Number(prev?.fsrs_difficulty ?? 5.0),
        fsrs_reps: newReps,
        fsrs_lapses: (prev?.fsrs_lapses || 0) + (!isCorrect && !isSkipped ? 1 : 0),
        next_review_at: nextReviewAt,
        suggest_retire: suggestRetire,
        retired_by_user: Boolean(prev?.retired_by_user),
        last_attempt_at: ts,
      };
      if (mIdx >= 0) tables.user_question_mastery[mIdx] = masteryRow;
      else tables.user_question_mastery.push(masteryRow);

      await flush(tables, ['question_attempts', 'user_question_mastery']);
      return {
        data: {
          is_correct: isCorrect,
          question_snippet: qu.question_snippet || '',
          answer_snippet: qu.answer_snippet || '',
          source_page: qu.source_page || 1,
          next_review_at: nextReviewAt,
          suggest_retire: suggestRetire,
          correct_answer_index: key.correct_answer_index ?? null,
          correct_answer_indices: key.correct_answer_indices ?? null,
          expected_text_answers: key.expected_text_answers ?? null,
        },
        error: null,
      };
    }

    if (name === 'reveal_answer') {
      const qu = (tables.questions || []).find((q) => q.id === params.p_question_id);
      if (!qu) return { data: null, error: { message: 'invalid question' } };
      const v = defaultVariantFor(tables, qu.id);
      const key = v ? findAnswerKey(tables, v.id) : null;
      let answerText = '';
      if (v && key) {
        if (['mcq', 'true_false', 'situational'].includes(v.variant_type)) {
          answerText = (v.choices || [])[key.correct_answer_index] || '';
        } else if (v.variant_type === 'checkbox') {
          answerText = (key.correct_answer_indices || [])
            .map((i) => (v.choices || [])[i])
            .filter(Boolean)
            .join(', ');
        } else if (v.variant_type === 'sentence') {
          answerText = (key.expected_text_answers || [])[0] || '';
        }
      }
      return {
        data: {
          answer_text: answerText,
          answer_snippet: qu.answer_snippet || '',
          source_page: qu.source_page || 1,
        },
        error: null,
      };
    }

    if (name === 'finish_session') {
      const idx = (tables.quiz_sessions || []).findIndex((s) => s.id === params.p_session_id);
      if (idx >= 0) {
        tables.quiz_sessions[idx].finished_at = ts;
        await flush(tables, ['quiz_sessions']);
      }
      return { data: null, error: null };
    }

    return { data: null, error: { message: `Unsupported offline RPC: ${name}` } };
  }

  return {
    isOffline: true,
    auth: {
      async getSession() {
        return {
          data: {
            session: {
              user: OFFLINE_USER,
              access_token: 'offline-local-token',
            },
          },
          error: null,
        };
      },
      async signOut() {
        return { error: null };
      },
    },
    from(tableName) {
      return makeQueryBuilder(tableName);
    },
    rpc,
    functions: {
      async invoke() {
        return { data: { remaining: false }, error: null };
      },
    },
    storage: {
      from(bucket) {
        return {
          async upload(filePath, fileOrBlob) {
            const key = `${bucket}/${filePath}`;
            await backend.putBlob(key, fileOrBlob);
            return { data: { path: filePath }, error: null };
          },
          async createSignedUrl(filePath) {
            const key = `${bucket}/${filePath}`;
            if (objectUrlCache.has(key)) {
              return { data: { signedUrl: objectUrlCache.get(key) }, error: null };
            }
            const blob = await backend.getBlob(key);
            if (!blob) return { data: null, error: { message: 'Offline file blob not found' } };
            const url = URL.createObjectURL(blob);
            objectUrlCache.set(key, url);
            return { data: { signedUrl: url }, error: null };
          },
          async remove(paths) {
            const keys = (paths || []).map((p) => `${bucket}/${p}`);
            for (const k of keys) {
              if (objectUrlCache.has(k)) {
                try { URL.revokeObjectURL(objectUrlCache.get(k)); } catch { /* ignore */ }
                objectUrlCache.delete(k);
              }
            }
            await backend.deleteBlobs(keys);
            return { data: null, error: null };
          },
        };
      },
    },
  };
}

let sharedOfflineClient = null;
export function getOfflineSupabase() {
  if (!sharedOfflineClient) {
    sharedOfflineClient = createOfflineSupabaseClient();
  }
  return sharedOfflineClient;
}
