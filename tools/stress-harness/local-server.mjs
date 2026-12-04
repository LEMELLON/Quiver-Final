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
      name: 'Software Security & Engineering',
      user_id: 'mock-user-1',
      created_at: '2026-11-26T00:00:00Z',
    },
  ];

  return { quiz, sources, sourcePages, sections, questions, answerKeys, subjects };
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
                sendJson(res, 200, wantsSingle ? fixture.quiz : [fixture.quiz]);
                return;
              }
              if (table === 'sources' || table === 'quiz_sources') {
                sendJson(res, 200, wantsSingle ? fixture.sources[0] : fixture.sources);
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
              if (table === 'standalone_highlights') {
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

          if (reqPath === '/__mock_ai__/v1/chat/completions' && req.method === 'POST') {
            await readRequestBody(req);
            await new Promise((r) => setTimeout(r, 1200));
            sendJson(res, 200, {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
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
                    }),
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
