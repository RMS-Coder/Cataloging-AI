//const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3'; // ex.: 'llama3', 'mistral', 'phi3', etc.

// scan.js
const fg = require('fast-glob');
const fs = require('fs-extra');
const cheerio = require('cheerio');
const path = require('path');

// Configuração robusta do fetch
let fetch;
if (typeof globalThis.fetch === 'function') {
  fetch = globalThis.fetch;
} else {
  try {
    fetch = require('node-fetch');
  } catch (err) {
    console.error('Erro: Nenhuma implementação de fetch disponível.');
    console.error('Instale com: npm install node-fetch');
    process.exit(1);
  }
}

// ===== Configurações =====
const ROOT_DIR = process.argv[2] || process.env.ROOT_DIR || './aulas';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434/api';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'phi3';
const USE_OLLAMA = (process.env.USE_OLLAMA || 'true').toLowerCase() !== 'false';
const TEMPERATURE = Number(process.env.TEMPERATURE || '0.2');

// Limites para evitar contextos gigantes
const MAX_FILES_PER_FOLDER = Number(process.env.MAX_FILES_PER_FOLDER || '40');
const MAX_CONTEXT_CHARS = Number(process.env.MAX_CONTEXT_CHARS || '12000');
const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || '90000');

// ===== Utilitários de extração de texto =====
function extractTextFromHtml(html) {
  const $ = cheerio.load(html);
  let bits = [];
  const title = $('title').first().text().trim();
  const metaDesc = $('meta[name="description"]').attr('content');
  if (title) bits.push(`Título: ${title}`);
  if (metaDesc) bits.push(`Descrição: ${metaDesc}`);
  const major = $('h1,h2,h3,h4,h5,h6,p,li,figcaption,caption').map((_, el) => $(el).text()).get();
  const majorClean = major
    .map(t => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 800);
  if (majorClean.length) bits.push(majorClean.join('\n'));
  return bits.join('\n').slice(0, 4000);
}

function extractCommentsFromJs(js) {
  const comments = js.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) || [];
  const fnNames = js.match(/\bfunction\s+([a-zA-Z0-9_]+)\s*\(|\bconst\s+([a-zA-Z0-9_]+)\s*=\s*\(/g) || [];
  return [...comments, ...fnNames].join('\n').replace(/\s+/g, ' ').trim().slice(0, 2000);
}

function extractHintsFromCss(css) {
  const comments = css.match(/\/\*[\s\S]*?\*\//g) || [];
  const classes = css.match(/\.[a-zA-Z0-9_-]{3,}/g) || [];
  const ids = css.match(/#[a-zA-Z0-9_-]{3,}/g) || [];
  return [
    comments.join('\n'),
    'Classes: ' + [...new Set(classes)].slice(0, 50).join(', '),
    'IDs: ' + [...new Set(ids)].slice(0, 50).join(', ')
  ].join('\n').replace(/\s+/g, ' ').trim().slice(0, 2000);
}

async function readFileSafe(file) {
  try {
    return await fs.readFile(file, 'utf-8');
  } catch {
    return '';
  }
}

function sortAndLimitFiles(files, baseDir) {
  return files
    .map(f => ({
      f,
      score: (/^index\.(html?|md|txt)$/i.test(path.basename(f)) ? 100 : 0) +
        (f.replace(baseDir, '').split(path.sep).length <= 3 ? 10 : 0) +
        ({'.html':5, '.js':3, '.css':2}[path.extname(f).toLowerCase()] || 0)
    }))
    .sort((a,b) => b.score - a.score)
    .slice(0, MAX_FILES_PER_FOLDER)
    .map(s => s.f);
}

async function collectFolderContext(folder) {
  const patterns = [
    `${folder}/**/*.{html,htm,js,css}`,
    `${folder}/{README*,*.md,*.txt}`
  ];
  const files = await fg(patterns, { dot: false, onlyFiles: true });
  const selected = sortAndLimitFiles(files, folder);

  const contents = await Promise.all(selected.map(async file => {
    const ext = path.extname(file).toLowerCase();
    const raw = await readFileSafe(file);
    if (!raw) return null;

    const chunk = 
      ext === '.html' || ext === '.htm' ? extractTextFromHtml(raw) :
      ext === '.js' ? extractCommentsFromJs(raw) :
      ext === '.css' ? extractHintsFromCss(raw) :
      raw.replace(/\s+/g, ' ').trim().slice(0, 2000);

    return chunk ? `Arquivo: ${path.relative(folder, file)}\n${chunk}` : null;
  }));

  const context = [
    `Arquivos considerados (${selected.length}): ${selected.map(f => path.relative(folder, f)).slice(0, 80).join(', ')}`,
    '---',
    ...contents.filter(Boolean)
  ].join('\n');

  return context.slice(0, MAX_CONTEXT_CHARS);
}

// ===== Chamada ao Ollama =====
async function askOllamaForMetadata(context, relPath) {
  const prompt = `Gere um JSON com título e descrição para estes arquivos de aula:
{
  "titulo": "string até 80 chars sobre o conteúdo principal",
  "descricao": "string até 280 chars resumindo os tópicos"
}

Arquivos em ${relPath}:
${context.slice(0, 15000)}`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const response = await fetch(`${OLLAMA_URL}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        options: { temperature: TEMPERATURE }
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`API retornou ${response.status}`);
    }

    const data = await response.json();
    return data.response;
  } catch (err) {
    console.error(`Erro na chamada da API: ${err.message}`);
    throw err;
  }
}

function parseOllamaResponse(text) {
  try {
    const json = JSON.parse(text);
    if (json.titulo && json.descricao) {
      return {
        titulo: String(json.titulo).trim().slice(0, 120),
        descricao: String(json.descricao).trim().slice(0, 600)
      };
    }
  } catch (e) {
    const jsonMatch = text.match(/\{[\s\S]*?\}/);
    if (jsonMatch) try {
      const json = JSON.parse(jsonMatch[0]);
      if (json.titulo && json.descricao) {
        return {
          titulo: String(json.titulo).trim().slice(0, 120),
          descricao: String(json.descricao).trim().slice(0, 600)
        };
      }
    } catch (_) {}
  }
  return null;
}

function heuristicFromContext(context, relPath) {
  const lines = context.split('\n').filter(l => !l.startsWith('Arquivo:'));
  const title = lines.find(l => /título|h1/i.test(l))?.replace(/.*título[:\-]\s*/i, '') || 
               path.basename(relPath);
  const desc = lines.join(' ').match(/(.+?[.!?]\s*){1,3}/)?.[0] || 
              `Materiais da aula "${title.slice(0, 60)}"`;

  return {
    titulo: title.slice(0, 80),
    descricao: desc.slice(0, 280)
  };
}

// ===== Pipeline principal =====
async function analyzeFolder(folder) {
  const relPath = path.relative(ROOT_DIR, folder) || path.basename(folder);
  const context = await collectFolderContext(folder);

  if (USE_OLLAMA) {
    try {
      const response = await askOllamaForMetadata(context, relPath);
      const parsed = parseOllamaResponse(response);
      if (parsed) return { ...parsed, caminho: relPath };
    } catch (err) {
      console.warn(`Usando fallback para ${relPath}: ${err.message}`);
    }
  }

  return { ...heuristicFromContext(context, relPath), caminho: relPath };
}

async function main() {
  if (!(await fs.pathExists(ROOT_DIR))) {
    console.error(`Diretório não encontrado: ${ROOT_DIR}`);
    process.exit(1);
  }

  const folders = await fg([`${ROOT_DIR}/*`], { onlyDirectories: true });
  if (!folders.length) {
    console.warn(`Nenhuma subpasta em ${ROOT_DIR}`);
    await fs.writeJson('lessons.json', [], { spaces: 2 });
    return;
  }

  const results = await Promise.all(
    folders.map(folder => 
      analyzeFolder(folder).catch(err => {
        console.error(`Erro em ${folder}:`, err);
        return null;
      })
  ));

  await fs.writeJson('lessons.json', results.filter(Boolean), { spaces: 2 });
  console.log(`✅ ${results.filter(Boolean).length} aulas processadas`);
}

main().catch(err => {
  console.error('Falha crítica:', err);
  process.exit(1);
});