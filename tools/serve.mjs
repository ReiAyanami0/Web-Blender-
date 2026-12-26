#!/usr/bin/env node
// Serveur local pour tester le site : envoie les en-têtes d'isolation cross-origin
// (COOP/COEP) dont Blender a besoin pour ses threads.
//
//   node tools/serve.mjs [dossier=site] [port=8080] [--no-isolation] [--base /chemin/]
//
//   --no-isolation  n'envoie pas COOP/COEP, comme GitHub Pages : c'est alors le
//                   service worker coi-sw.js qui doit prendre le relais.
//   --base          sert le site sous un sous-chemin, comme https://<user>.github.io/<dépôt>/
import { createServer } from 'node:http';
import { open, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.zst': 'application/zstd',
};

/**
 * @param {{ root: string, isolation?: boolean, base?: string }} options
 * @returns {import('node:http').Server}
 */
export function createSiteServer({ root, isolation = true, base = '/' }) {
  const rootDir = resolve(root);
  const trimmed = base.replace(/^\/+|\/+$/g, '');
  const prefix = trimmed ? `/${trimmed}/` : '/';

  return createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { 'Content-Type': 'text/plain' }).end(body);
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname + '/' === prefix) return res.writeHead(301, { Location: prefix }).end();
      if (!pathname.startsWith(prefix)) return send(404, 'not found');
      let rel;
      try {
        rel = decodeURIComponent(pathname.slice(prefix.length));
      } catch {
        return send(400, 'bad request');
      }
      let file = resolve(rootDir, '.' + sep + rel);
      if (file !== rootDir && !file.startsWith(rootDir + sep)) return send(403, 'forbidden');
      let info = await stat(file).catch(() => null);
      if (info && info.isDirectory()) {
        file = join(file, 'index.html');
        info = await stat(file).catch(() => null);
      }
      if (!info || !info.isFile()) return send(404, 'not found');

      const headers = {
        'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-cache',
      };
      if (isolation) {
        headers['Cross-Origin-Opener-Policy'] = 'same-origin';
        headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
        headers['Cross-Origin-Resource-Policy'] = 'cross-origin';
      }
      if (req.method === 'HEAD') return res.writeHead(200, headers).end();
      const handle = await open(file);
      res.writeHead(200, headers);
      // pipeline() ferme le fichier même si le navigateur abandonne le téléchargement.
      await pipeline(handle.createReadStream(), res);
    } catch (err) {
      // Réponse déjà commencée (téléchargement abandonné, lecture impossible) : on la coupe.
      if (res.headersSent) res.destroy();
      else send(500, String(err));
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const isolation = !args.includes('--no-isolation');
  const baseAt = args.indexOf('--base');
  const base = baseAt >= 0 ? args[baseAt + 1] : '/';
  const positional = args.filter((a, i) => !a.startsWith('--') && (baseAt < 0 || i !== baseAt + 1));
  const [root = 'site', port = '8080'] = positional;
  createSiteServer({ root, isolation, base }).listen(Number(port), () => {
    const url = `http://localhost:${port}${'/' + base.replace(/^\/+/, '')}`;
    console.log(`Blender : ${url}  (dossier ${root}, isolation ${isolation ? 'par le serveur' : 'par le service worker'})`);
  });
}
