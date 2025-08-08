// scan.js (com IA opcional via Ollama)
// Use: node scan.js [ROOT_DIR] [--ai]

const fg = require('fast-glob');
const fs = require('fs-extra');
const path = require('path');
const cheerio = require('cheerio');
const http = require('http');

const args = process.argv.slice(2);
const useAI = args.includes('--ai');
const rootArg = args.find(a => !a.startsWith('--'));
const ROOT_DIR = path.resolve(rootArg || path.join(__dirname, '..'));
const OUTPUT = path.join(ROOT_DIR, 'lessons.json');

const PATTERNS = ['**/*.html'];
const IGNORE = ['**/node_modules/**', '**/vendor/**', '**/.git/**', '**/dist/**', '**/build/**', '**/assets/**'];

function extractText($, selector) {
  const el = $(selector).first();
  if (!el || el.length === 0) return '';
  return (el.text() || '').replace(/\s+/g, ' ').trim();
}

function extractMeta($, name) {
  const el = $(`meta[name="${name}"]`).attr('content') || $(`meta[property="${name}"]`).attr('content');
  return (el || '').replace(/\s+/g, ' ').trim();
}

function truncate(str, n) {
  if (!str) return '';
  const s = str.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function cleanHtmlToText($) {
  // Remove scripts/styles/nav/footers que só poluem
  $('script, style, nav, footer, noscript').remove();
  const text = $('body').text() || '';
  return text.replace(/\s+/g, ' ').trim();
}

// Chamada simples ao Ollama (http://localhost:11434/api/generate)
async function summarizeWithLLM(ptText, model = 'llama3') {
  const prompt = `Resuma em 1 frase clara e objetiva, em português do Brasil, o conteúdo a seguir, focando no assunto principal e no que o aluno aprenderá. Sem emojis, sem marcas. Texto:\n\n${ptText}\n\nResumo:`;
  const payload = JSON.stringify({
    model,
    prompt,
    stream: false,
    options: { temperature: 0.2 }
  });

  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: 'localhost',
        port: 11434,
        path: '/api/generate',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            const out = (parsed.response || '').replace(/\s+/g, ' ').trim();
            resolve(truncate(out, 240) || null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('error', () => resolve(null));
    req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('Varredura em:', ROOT_DIR, '| IA:', useAI ? 'ativada' : 'desativada');

  const files = await fg(PATTERNS, { cwd: ROOT_DIR, ignore: IGNORE, dot: false, onlyFiles: true });
  const items = [];

  for (const rel of files) {
    const abs = path.join(ROOT_DIR, rel);
    let html = '';
    try {
      html = await fs.readFile(abs, 'utf8');
    } catch (e) {
      console.warn('Falha ao ler:', rel, e.message);
      continue;
    }

    const $ = cheerio.load(html);

    const title =
      extractText($, 'title') ||
      extractText($, 'h1') ||
      path.basename(rel).replace(/\.html?$/i, '');

    const metaDesc = extractMeta($, 'description');
    const firstP = extractText($, 'p');
    const firstH2 = extractText($, 'h2');
    let description = truncate(metaDesc || firstP || firstH2 || 'Sem descrição disponível.', 240);

    if (useAI) {
      const bodyText = cleanHtmlToText($);
      if (bodyText && bodyText.length > 60) {
        const aiDesc = await summarizeWithLLM(bodyText);
        if (aiDesc) description = aiDesc;
      }
    }

    const link = rel.split(path.sep).join('/');

    items.push({ title, description, link });
  }

  items.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));

  await fs.writeJson(OUTPUT, items, { spaces: 2, EOL: '\n' });

  console.log(`Catálogo gerado: ${OUTPUT}`);
  console.log(`Total de aulas catalogadas: ${items.length}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
