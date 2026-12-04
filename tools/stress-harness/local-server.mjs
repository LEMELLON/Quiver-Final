/* global URL, setTimeout */
import http from 'http';
import fs from 'fs';
import path from 'path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function buildFixtureData() {
  const quiz = {
    id: 'fixture-quiz-1',
    subject_id: 'fixture-subject-1',
    user_id: 'mock-user-1',
    title: 'Database Security & SDLC Fixture Quiz',
    created_at: '2026-11-26T00:00:00Z',
  };

  const sources = [
    {
      id: 'src-dbsec',
      subject_id: 'fixture-subject-1',
      filename: '1Database Security.pdf',
      file_type: 'pdf',
      storage_path: 'mock/1Database Security.pdf',
      page_count: 14,
      created_at: '2026-11-26T00:00:01Z',
    },
    {
      id: 'src-sdlc',
      subject_id: 'fixture-subject-1',
      filename: 'SDLC_Methodologies.pdf',
      file_type: 'pdf',
      storage_path: 'mock/SDLC_Methodologies.pdf',
      page_count: 12,
      created_at: '2026-11-26T00:00:02Z',
    },
    {
      id: 'src-pptx',
      subject_id: 'fixture-subject-1',
      filename: 'PPTx (1).pptx',
      file_type: 'pptx',
      storage_path: 'mock/PPTx (1).pptx',
      page_count: 14,
      created_at: '2026-11-26T00:00:03Z',
    },
  ];

  const sourcePages = [];
  const addPages = (sourceId, count, topic) => {
    for (let p = 1; p <= count; p++) {
      sourcePages.push({
        id: `${sourceId}-p${p}`,
        source_id: sourceId,
        page_no: p,
        extracted_text: `${topic} — Page ${p}. Discretionary Access Control enforces access rules in a DBMS. Role-based policies separate duties and audit logs record access events.`,
        formatted_html: null,
      });
    }
  };
  addPages('src-dbsec', 14, '1Database Security');
  addPages('src-sdlc', 12, 'SDLC Methodologies');
  addPages('src-pptx', 14, 'PPTx (1) Slides');

  const sections = [
    {
      id: 'sec-1',
      quiz_id: 'fixture-quiz-1',
      title: 'Core Concepts',
      sort_order: 0,
    },
  ];

  const questions = [
    {
      id: 'q-1',
      quiz_id: 'fixture-quiz-1',
      section_id: 'sec-1',
      source_id: 'src-dbsec',
      source_page: 1,
      target_term: 'Database Security',
      source_snippet: 'Discretionary Access Control enforces access rules.',
      question_snippet: 'Discretionary Access Control enforces access rules.',
      answer_snippet: 'Discretionary Access Control',
      answer_scope: 'inside',
      answer_page: null,
      tier: 1,
      definition_type: 'new',
      sort_order: 0,
      question_variants: [
        {
          id: 'qv-1',
          question_id: 'q-1',
          variant_type: 'mcq',
          stem_style: 'blank',
          question_text: 'Which mechanism enforces access control in a DBMS?',
          choices: ['Discretionary Access Control', 'Buffer Overflow', 'SQL Injection', 'Plaintext Logging'],
          is_default: true,
        },
      ],
    },
  ];

  const answerKeys = [
    {
      variant_id: 'qv-1',
      correct_answer_index: 0,
      correct_answer_indices: null,
      expected_text_answers: null,
    },
  ];

  const subjects = [
    {
      id: 'fixture-subject-1',
      title: 'Software Security & Engineering',
      name: 'Software Security & Engineering',
      description: 'Database security, access control models, and SDLC.',
      owner_id: 'mock-user-1',
      user_id: 'mock-user-1',
      created_at: '2026-11-26T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      subject_members: [{ role: 'owner', user_id: 'mock-user-1' }],
    },
    {
      id: 'fixture-subject-2',
      title: 'Distributed Systems',
      name: 'Distributed Systems',
      description: 'Replication, consensus, and fault tolerance.',
      owner_id: 'mock-user-1',
      user_id: 'mock-user-1',
      created_at: '2026-11-27T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
      subject_members: [{ role: 'owner', user_id: 'mock-user-1' }],
    },
  ];

  const topics = [
    { id: 'topic-1', subject_id: 'fixture-subject-1', title: 'Access Control', sort_order: 0, created_at: '2026-11-26T00:00:00Z' },
    { id: 'topic-2', subject_id: 'fixture-subject-1', title: 'SDLC Models', sort_order: 1, created_at: '2026-11-26T00:00:01Z' },
  ];

  const extraQuestions = [
    {
      id: 'q-2',
      quiz_id: 'fixture-quiz-1',
      section_id: 'sec-1',
      source_id: 'src-dbsec',
      source_page: 2,
      target_term: 'Role-Based Access Control',
      source_snippet: 'Role-Based Access Control assigns permissions to roles rather than individual users.',
      question_snippet: 'Role-Based Access Control assigns permissions to roles rather than individual users.',
      answer_snippet: 'Role-Based Access Control',
      answer_scope: 'inside',
      answer_page: null,
      tier: 1,
      definition_type: 'new',
      sort_order: 1,
      question_variants: [
        {
          id: 'qv-2',
          question_id: 'q-2',
          variant_type: 'true_false',
          stem_style: 'blank',
          question_text: 'Role-Based Access Control assigns permissions to roles rather than individual users.',
          choices: ['True', 'False'],
          is_default: true,
        },
      ],
    },
    {
      id: 'q-3',
      quiz_id: 'fixture-quiz-1',
      section_id: 'sec-1',
      source_id: 'src-sdlc',
      source_page: 1,
      target_term: 'SDLC Phases',
      source_snippet: 'SDLC involves planning, design, and testing.',
      question_snippet: 'SDLC involves planning, design, and testing.',
      answer_snippet: 'Planning and Testing',
      answer_scope: 'inside',
      answer_page: null,
      tier: 2,
      definition_type: 'new',
      sort_order: 2,
      question_variants: [
        {
          id: 'qv-3',
          question_id: 'q-3',
          variant_type: 'checkbox',
          stem_style: 'blank',
          question_text: 'Select the phases included in the SDLC.',
          choices: ['Planning', 'Testing', 'Guessing', 'Skipping'],
          is_default: true,
        },
      ],
    },
  ];
  questions.push(...extraQuestions);
  answerKeys.push(
    { variant_id: 'qv-2', correct_answer_index: 0, correct_answer_indices: null, expected_text_answers: null },
    { variant_id: 'qv-3', correct_answer_index: null, correct_answer_indices: [0, 1], expected_text_answers: null }
  );

  return { quiz, sources, sourcePages, sections, questions, answerKeys, subjects, topics };
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(data));
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : null);
      } catch {
        resolve(raw);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export function startLocalServer({ rootDir, port = 4173, fixtureMode = false }) {
  const fixture = fixtureMode ? buildFixtureData() : null;

  return new Promise((resolve, reject) => {
    let actualPort = port;
    const server = http.createServer(async (req, res) => {
      try {
        const parsedUrl = new URL(req.url, `http://127.0.0.1:${actualPort}`);
        let reqPath = decodeURI(parsedUrl.pathname);

        if (fixtureMode) {
          if (req.method === 'OPTIONS') {
            res.writeHead(204, {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Headers': '*',
              'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
            });
            res.end();
            return;
          }

          if (reqPath === '/api/config' && req.method === 'GET') {
            const mockSupabaseUrl = `http://127.0.0.1:${actualPort}/__mock_supabase__`;
            sendJson(res, 200, {
              url: mockSupabaseUrl,
              anonKey: 'mock-anon-key',
              supabaseUrl: mockSupabaseUrl,
              supabaseAnonKey: 'mock-anon-key',
            });
            return;
          }

          if (reqPath.startsWith('/__mock_supabase__/auth/v1/')) {
            const exp = Math.floor(Date.now() / 1000) + 3600;
            sendJson(res, 200, {
              user: { id: 'mock-user-1', email: 'qa@quiver.local', user_metadata: { full_name: 'QA User' } },
              access_token: 'mock-token',
              token_type: 'bearer',
              expires_in: 3600,
              expires_at: exp,
              refresh_token: 'mock-refresh',
            });
            return;
          }

          if (reqPath.startsWith('/__mock_supabase__/storage/v1/')) {
            sendJson(res, 200, { signedURL: '' });
            return;
          }

          if (reqPath.startsWith('/__mock_supabase__/rest/v1/')) {
            const table = reqPath.replace('/__mock_supabase__/rest/v1/', '').replace(/^rpc\//, '');
            const wantsSingle = String(req.headers.accept || '').includes('application/vnd.pgrst.object+json');
            const body = req.method === 'GET' ? null : await readRequestBody(req);

            if (req.method === 'GET') {
              if (table === 'quizzes') {
                const sidParam = parsedUrl.searchParams.get('subject_id');
                if (sidParam === 'eq.fixture-subject-2') {
                  sendJson(res, 200, wantsSingle ? null : []);
                } else {
                  sendJson(res, 200, wantsSingle ? fixture.quiz : [fixture.quiz]);
                }
                return;
              }
              if (table === 'sources' || table === 'quiz_sources') {
                const sidParam = parsedUrl.searchParams.get('subject_id');
                const list = sidParam === 'eq.fixture-subject-2' ? [] : fixture.sources;
                sendJson(res, 200, wantsSingle ? (list[0] || null) : list);
                return;
              }
              if (table === 'topics') {
                const sidParam = parsedUrl.searchParams.get('subject_id');
                const list = sidParam === 'eq.fixture-subject-2' ? [] : fixture.topics;
                sendJson(res, 200, wantsSingle ? (list[0] || null) : list);
                return;
              }
              if (table === 'source_pages' || table === 'quiz_source_pages') {
                const srcParam = parsedUrl.searchParams.get('source_id');
                const pageParam = parsedUrl.searchParams.get('page_no');
                let pages = fixture.sourcePages;
                if (srcParam && srcParam.startsWith('eq.')) {
                  const sid = srcParam.slice(3);
                  pages = pages.filter((p) => p.source_id === sid);
                }
                if (pageParam && pageParam.startsWith('eq.')) {
                  const pno = Number(pageParam.slice(3));
                  pages = pages.filter((p) => p.page_no === pno);
                }
                sendJson(res, 200, wantsSingle ? (pages[0] || null) : pages);
                return;
              }
              if (table === 'quiz_sections' || table === 'sections') {
                sendJson(res, 200, wantsSingle ? fixture.sections[0] : fixture.sections);
                return;
              }
              if (table === 'questions') {
                sendJson(res, 200, wantsSingle ? fixture.questions[0] : fixture.questions);
                return;
              }
              if (table === 'subjects') {
                sendJson(res, 200, wantsSingle ? fixture.subjects[0] : fixture.subjects);
                return;
              }
              if (table === 'standalone_highlights' || table === 'user_question_mastery' || table === 'study_schedule_items') {
                sendJson(res, 200, wantsSingle ? null : []);
                return;
              }
              sendJson(res, 200, wantsSingle ? {} : []);
              return;
            }

            if (table === 'get_quiz_answer_keys') {
              sendJson(res, 200, fixture.answerKeys);
              return;
            }

            if (table === 'get_taker_quiz') {
              const takerQuestions = fixture.questions.map((q) => ({
                id: q.id,
                section_id: q.section_id,
                tier: q.tier,
                source_page: q.source_page,
                variant: q.question_variants[0],
              }));
              sendJson(res, 200, {
                quiz: fixture.quiz,
                sections: fixture.sections,
                questions: takerQuestions,
              });
              return;
            }

            if (table === 'suggest_exam_level') {
              sendJson(res, 200, { level: 1, reason: 'Mock baseline' });
              return;
            }

            if (table === 'get_question_stats') {
              sendJson(res, 200, []);
              return;
            }

            if (table === 'start_quiz_session') {
              await new Promise((r) => setTimeout(r, 350));
              sendJson(res, 200, `mock-session-${Date.now()}`);
              return;
            }

            if (table === 'grade_attempt') {
              await new Promise((r) => setTimeout(r, 400));
              sendJson(res, 200, {
                is_correct: true,
                correct_index: 0,
                correct_indices: [0, 1],
                answer_snippet: 'Discretionary Access Control enforces access rules.',
                source_page: 1,
                next_review_at: '2026-12-06T00:00:00Z',
                suggest_retire: false,
              });
              return;
            }

            if (table === 'reveal_answer') {
              await new Promise((r) => setTimeout(r, 400));
              sendJson(res, 200, {
                answer_text: 'Discretionary Access Control',
                answer_snippet: 'Discretionary Access Control enforces access rules.',
                source_page: 1,
              });
              return;
            }

            if (table === 'finish_session' || table === 'save_question' || table === 'reorder_quiz' || table === 'log_feature_event') {
              sendJson(res, 200, { ok: true });
              return;
            }

            if (req.method === 'DELETE') {
              sendJson(res, 200, []);
              return;
            }

            if (req.method === 'POST' || req.method === 'PATCH') {
              const rows = Array.isArray(body)
                ? body.map((item, idx) => ({ id: item.id || `mock-${Date.now()}-${idx}`, ...item }))
                : [{ id: body?.id || `mock-${Date.now()}`, ...(body && typeof body === 'object' ? body : {}) }];
              sendJson(res, 200, wantsSingle ? rows[0] : rows);
              return;
            }

            sendJson(res, 200, []);
            return;
          }

          if (reqPath === '/__mock_ai__/v1/models' && req.method === 'GET') {
            sendJson(res, 200, { data: [{ id: 'qwen3:4b' }] });
            return;
          }

          if (reqPath === '/__mock_ai__/v1/chat/completions' && req.method === 'POST') {
            const reqBody = await readRequestBody(req);
            const promptTxt = JSON.stringify(reqBody || {});
            await new Promise((r) => setTimeout(r, 900));
            let contentObj;
            if (promptTxt.includes('repaired_stem')) {
              contentObj = {
                items: [
                  { id: 0, keep: true, repaired_stem: '' },
                  { id: 1, keep: true, repaired_stem: '' },
                ],
              };
            } else if (promptTxt.includes('distractors') && promptTxt.includes('"items"')) {
              contentObj = {
                items: [
                  { id: 0, distractors: ['Buffer Overflow', 'SQL Injection', 'Plaintext Logging'] },
                  { id: 1, distractors: ['Data Corruption', 'Replay Attack', 'Spoofing'] },
                ],
              };
            } else if (promptTxt.includes('distractors') && !promptTxt.includes('"questions"')) {
              contentObj = {
                distractors: ['Buffer Overflow', 'SQL Injection', 'Plaintext Logging'],
              };
            } else if (promptTxt.includes('rewritten_stem') || promptTxt.includes('stem_rewrite')) {
              contentObj = {
                rewritten_stem: 'Which access control mechanism enforces rules in a DBMS?',
                question: 'Which access control mechanism enforces rules in a DBMS?',
              };
            } else {
              contentObj = {
                questions: [
                  {
                    type: 'mcq',
                    target_term: 'Database Security',
                    question: 'Which mechanism enforces access control in a DBMS?',
                    choices: [
                      'Discretionary Access Control',
                      'Buffer Overflow',
                      'SQL Injection',
                      'Plaintext Logging',
                    ],
                    correctAnswerIndex: 0,
                    answerSnippet: 'Discretionary Access Control',
                    containerSnippet: 'Discretionary Access Control enforces access rules.',
                    page: 1,
                  },
                ],
              };
            }
            sendJson(res, 200, {
              choices: [
                {
                  message: {
                    content: JSON.stringify(contentObj),
                  },
                },
              ],
            });
            return;
          }
        }

        if (reqPath === '/') {
          reqPath = '/repo.html';
        }

        const resolvedRoot = path.resolve(rootDir);
        const safeRelPath = reqPath.replace(/^\/+/, '');
        let filePath = path.resolve(resolvedRoot, safeRelPath);

        // Guard against '..' path traversal outside rootDir
        if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }

        const isApiPath = reqPath === '/api' || reqPath.startsWith('/api/');
        const hasExtension = path.posix.extname(reqPath) !== '';

        // Clean URL fallback checks (only for non-API extensionless routes)
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          if (isApiPath || hasExtension) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          const withHtml = filePath + '.html';
          if (fs.existsSync(withHtml) && !fs.statSync(withHtml).isDirectory()) {
            filePath = withHtml;
          } else {
            const indexHtml = path.join(filePath, 'index.html');
            const repoHtml = path.join(filePath, 'repo.html');
            const makerHtml = path.join(filePath, 'maker.html');
            if (fs.existsSync(indexHtml)) {
              filePath = indexHtml;
            } else if (fs.existsSync(repoHtml)) {
              filePath = repoHtml;
            } else if (fs.existsSync(makerHtml)) {
              filePath = makerHtml;
            } else {
              const rootRepo = path.join(rootDir, 'repo.html');
              const rootIndex = path.join(rootDir, 'index.html');
              filePath = fs.existsSync(rootRepo) ? rootRepo : (fs.existsSync(rootIndex) ? rootIndex : filePath);
            }
          }
        }

        if (fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
          const ext = path.extname(filePath).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': contentType });
          fs.createReadStream(filePath).pipe(res);
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        }
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error: ' + err.message);
      }
    });

    server.on('error', (err) => {
      reject(err);
    });

    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      actualPort = typeof address === 'object' && address ? address.port : port;
      const url = `http://127.0.0.1:${actualPort}`;
      resolve({
        server,
        url,
        port: actualPort,
        close: () => new Promise((resClose) => server.close(() => resClose()))
      });
    });
  });
}
